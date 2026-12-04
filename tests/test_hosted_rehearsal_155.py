"""Synthetic operator workflow and public readback on disposable PostgreSQL."""

import json
from contextlib import contextmanager

import pytest
from alembic import command
from alembic.config import Config
from test_postgres_spike import pg_engine as pg_engine
from test_stop_review_67 import clock as clock


@contextmanager
def read_only_runtime(engine):
    from uuid import uuid4

    schema = engine.url.query["options"].split("search_path=")[1].split()[0]
    role = "rehearsal_reader_" + uuid4().hex
    with engine.begin() as conn:
        conn.exec_driver_sql(
            f"CREATE ROLE {role} LOGIN PASSWORD 'synthetic-only' "
            "NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS"
        )
        conn.exec_driver_sql(f"GRANT USAGE ON SCHEMA {schema} TO {role}")
        conn.exec_driver_sql(f"GRANT SELECT ON ALL TABLES IN SCHEMA {schema} TO {role}")
    try:
        yield engine.url.set(username=role, password="synthetic-only")
    finally:
        with engine.begin() as conn:
            conn.exec_driver_sql(f"DROP OWNED BY {role}")
            conn.exec_driver_sql(f"DROP ROLE {role}")


def sqlite_source(tmp_path, revision="head"):
    path = tmp_path / "source.db"
    cfg = Config("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{path}")
    command.upgrade(cfg, revision)
    timer = tmp_path / "active_timer.json"
    timer.write_text(
        json.dumps(
            {"version": 2, "revision": 0, "timers": {}, "pending_operation": None, "idle_detection_enabled": False}
        )
    )
    return path, timer


def test_snapshot_requires_explicit_stopped_synthetic_source_and_is_read_only(tmp_path):
    from timetrace.db.hosted_rehearsal import snapshot_sqlite

    source, timer = sqlite_source(tmp_path)
    original = source.read_bytes(), timer.read_bytes()
    with pytest.raises(RuntimeError, match="stopped synthetic"):
        snapshot_sqlite(source, timer, tmp_path / "refused", stopped_synthetic=False)
    snapshot = snapshot_sqlite(source, timer, tmp_path / "archive", stopped_synthetic=True)
    assert (source.read_bytes(), timer.read_bytes()) == original
    assert (snapshot / "source.db").is_file()
    assert (snapshot / "active_timer.json").read_bytes() == original[1]
    assert json.loads((snapshot / "manifest.json").read_text())["source_revision"] == "0035_dashboard_starters"


def test_import_preserves_workspace_timer_and_receipt_readback(pg_engine, tmp_path):
    from datetime import datetime

    from fastapi.testclient import TestClient
    from sqlmodel import Session, create_engine
    from test_hosted_workspace_reads import add_workspace_fixture
    from uuid_utils import uuid7

    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import import_snapshot, snapshot_sqlite
    from timetrace.hosted import create_hosted_app

    source, timer = sqlite_source(tmp_path)
    values = {name: str(uuid7()) for name in ("task", "child", "plan", "work", "review", "definition", "rating")}
    values.update(start=datetime(2090, 5, 4, 9, 0, 0, 123456), past=datetime(2025, 1, 2, 9, 0, 0, 654321))
    engine = create_engine(f"sqlite:///{source}")
    with Session(engine) as db:
        add_workspace_fixture(db, values)
    engine.dispose()
    snapshot = snapshot_sqlite(source, timer, tmp_path / "archive", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    preferences = {
        "appearance": "dark",
        "lightTheme": "stone",
        "theme": "nord",
        "defaultView": "timeGridWeek",
        "firstDayOfWeek": 0,
        "slotDuration": 30,
        "calendarDensity": 72,
        "autoScrollNow": False,
        "reportingTimezone": "America/New_York",
    }
    report = import_snapshot(snapshot, pg_engine.url, preferences=preferences, stopped_synthetic=True)
    assert report["imported"]["task"]["count"] == 2
    assert "aisettings" in report["archived"]
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        task = app.get("/api/tasks/" + values["task"]).json()
        assert task["id"] == values["task"]
        assert task["created_at"] == "2025-01-02T09:00:00.654321Z"
        plan = app.get("/scheduled-sessions/" + values["plan"]).json()
        assert plan["original_start"] == "2090-05-04T09:00:00.123456Z"
        assert app.get("/api/workspace/preferences").json()["preferences"] == preferences
    with pytest.raises(RuntimeError, match="empty"):
        import_snapshot(snapshot, pg_engine.url, preferences=preferences, stopped_synthetic=True)


@pytest.fixture
def replacement(pg_engine):
    import os
    from uuid import uuid4

    from sqlalchemy.engine import make_url
    from sqlmodel import create_engine

    raw = os.getenv("TIMETRACE_REHEARSAL_RESTORE_URL")
    if not raw:
        pytest.skip("set TIMETRACE_REHEARSAL_RESTORE_URL to the second disposable loopback PostgreSQL")
    url = make_url(raw)
    if (
        (url.drivername, url.host, url.database, url.username)
        != ("postgresql+psycopg", "127.0.0.1", "tt_spike", "tt_test")
        or not url.port
        or url.port == pg_engine.url.port
        or url.query
    ):
        pytest.fail("restore requires a second dedicated loopback PostgreSQL server")
    admin = create_engine(url)
    schema = "spike_" + uuid4().hex
    with admin.begin() as conn:
        conn.exec_driver_sql(f"CREATE SCHEMA {schema}")
    engine = create_engine(url.update_query_dict({"options": f"-c search_path={schema} -c statement_timeout=5000"}))
    try:
        yield engine
    finally:
        engine.dispose()
        with admin.begin() as conn:
            conn.exec_driver_sql(f"DROP SCHEMA {schema} CASCADE")
        admin.dispose()


def test_encrypted_restore_accounts_for_new_accepted_work_without_sqlite_fork(
    pg_engine, replacement, tmp_path, clock, monkeypatch
):
    from datetime import timedelta

    from cryptography.fernet import Fernet, InvalidToken
    from fastapi.testclient import TestClient
    from test_hosted_manual_recording import reviewed

    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import (
        backup_postgres,
        protect_file,
        recover_file,
        restore_postgres,
        rollback_accounting,
    )
    from timetrace.hosted import create_hosted_app

    key = tmp_path / "backup.key"
    key.write_bytes(Fernet.generate_key())
    key.chmod(0o600)
    migrate_hosted(pg_engine.url)
    migrate_hosted(replacement.url)
    baseline, latest = tmp_path / "baseline.enc", tmp_path / "latest.enc"
    secret = tmp_path / "hosted-signing.key"
    secret.write_bytes(b"synthetic-only-stable-hosted-signing-secret-155")
    secret.chmod(0o600)
    protected_secret = tmp_path / "hosted-signing.enc"
    protect_file(secret, protected_secret, key)
    monkeypatch.setenv("TIMETRACE_HOSTED_CORRECTION_SECRET", secret.read_text())
    clock.instant += timedelta(days=3)
    backup_postgres(pg_engine.url, baseline, key, stopped_synthetic=True)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        task = app.post("/api/tasks", json={"title": "Accepted since switch"}).json()
        started = app.post("/timers", json={"operation_id": "post-switch-start", "task_id": task["id"]})
        assert started.status_code == 200, started.text
        draft = {
            "task_id": task["id"],
            "start_time": "2025-01-02T09:00:00.123456Z",
            "end_time": "2025-01-02T10:00:00.654321Z",
        }
        accepted = reviewed(app, draft)
        saved = app.post("/recorded-work", json=accepted)
        assert saved.status_code == 201, saved.text
        work = app.get("/recorded-work/" + saved.json()["id"]).json()
        work_receipt_path = "/operations/recorded-work:" + accepted["operation_id"]
        work_receipt = app.get(work_receipt_path).json()
        enabled = app.post("/timers/correction-initialize", json={"operation_id": "enable-corrections"})
        assert enabled.status_code == 200, enabled.text
        preview = app.post(
            "/recorded-work/" + work["id"] + "/correction-preview",
            json={
                "target": {"kind": "saved", "work_id": work["id"], "expected_revision": work["revision"]},
                "change": {"kind": "step_start", "credited_delta_seconds": -300},
            },
        )
        assert preview.status_code == 200, preview.text
        timer_before = app.get("/timers").json()
        receipt_before = app.get("/operations/post-switch-start").json()
    backup_postgres(pg_engine.url, latest, key, stopped_synthetic=True)
    assert b"Accepted since switch" not in latest.read_bytes()
    accounting = rollback_accounting(baseline, latest, key)
    assert accounting["task"]["added"] == [task["id"]]
    assert accounting["session"]["added"] == [work["id"]]
    assert accounting["mutation_operation"]["added"] == sorted(
        ["post-switch-start", "enable-corrections", "recorded-work:" + accepted["operation_id"]]
    )
    broken = tmp_path / "broken.enc"
    broken.write_bytes(latest.read_bytes()[:-10] + b"corruption")
    with pytest.raises(InvalidToken):
        restore_postgres(broken, replacement.url, key, stopped_synthetic=True)
    restore_postgres(latest, replacement.url, key, stopped_synthetic=True)
    recovered_secret = tmp_path / "recovered-hosted-signing.key"
    recover_file(protected_secret, recovered_secret, key)
    monkeypatch.setenv("TIMETRACE_HOSTED_CORRECTION_SECRET", recovered_secret.read_text())
    with TestClient(create_hosted_app(replacement.url, workspace_ui=True)) as restored:
        assert restored.get("/api/tasks/" + task["id"]).json()["title"] == "Accepted since switch"
        assert restored.get("/timers").json() == timer_before
        assert restored.get("/operations/post-switch-start").json() == receipt_before
        assert restored.get("/recorded-work/" + work["id"]).json() == work
        assert restored.get(work_receipt_path).json() == work_receipt
        corrected = restored.post(
            "/recorded-work/" + work["id"] + "/correction",
            json={"operation_id": "after-restore-correction", "preview": preview.json()},
        )
        assert corrected.status_code == 200, corrected.text
        monkeypatch.setenv("TIMETRACE_HOSTED_CORRECTION_SECRET", "different-synthetic-signing-key-155-only")
        assert restored.get(work_receipt_path).json() == work_receipt


@pytest.mark.parametrize("source_revision", ["0034_local_all_day_events", "head"])
def test_empty_dashboards_stay_empty_through_import_and_encrypted_restore(
    pg_engine, replacement, tmp_path, source_revision
):
    from cryptography.fernet import Fernet
    from fastapi.testclient import TestClient
    from test_dashboard_starters import ADD_HEADER, daemon_client

    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import backup_postgres, import_snapshot, restore_postgres, snapshot_sqlite
    from timetrace.hosted import create_hosted_app

    source, timer = sqlite_source(tmp_path, source_revision)
    if source_revision == "head":
        from sqlmodel import create_engine

        engine = create_engine(f"sqlite:///{source}")
        try:
            with daemon_client(engine) as app:
                for board in app.get("/api/dashboards").json():
                    assert app.delete(f"/api/dashboards/{board['id']}").status_code == 204
        finally:
            engine.dispose()
    snapshot = snapshot_sqlite(source, timer, tmp_path / "archive", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    migrate_hosted(replacement.url)
    prefs = {
        "appearance": "light", "lightTheme": "refined", "theme": "nord",
        "defaultView": "timeGridWeek", "firstDayOfWeek": 1, "slotDuration": 30,
        "calendarDensity": 88, "autoScrollNow": False, "reportingTimezone": "UTC",
    }
    import_snapshot(snapshot, pg_engine.url, preferences=prefs, stopped_synthetic=True)
    key, backup = tmp_path / "backup.key", tmp_path / "backup.enc"
    key.write_bytes(Fernet.generate_key())
    key.chmod(0o600)
    backup_postgres(pg_engine.url, backup, key, stopped_synthetic=True)
    restore_postgres(backup, replacement.url, key, stopped_synthetic=True)
    expected_flag = "false" if source_revision == "head" else "true"
    for engine in (pg_engine, replacement):
        with TestClient(create_hosted_app(engine.url, workspace_ui=True)) as app:
            saved = app.get("/api/dashboards")
            assert saved.json() == []
            assert saved.headers[ADD_HEADER] == expected_flag


@pytest.mark.parametrize("fault", ["pending", "unfinished", "idle"])
def test_source_recovery_gate_never_replays_or_discards(pg_engine, tmp_path, fault):
    import sqlite3

    from fastapi.testclient import TestClient

    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import import_snapshot, snapshot_sqlite
    from timetrace.hosted import create_hosted_app

    source, timer = sqlite_source(tmp_path)
    state = json.loads(timer.read_text())
    if fault == "pending":
        state["pending_operation"] = {"id": "unresolved"}
    elif fault == "idle":
        state["idle_detection_enabled"] = True
    else:
        with sqlite3.connect(source) as db:
            db.execute(
                "INSERT INTO mutation_operation VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                ("unresolved", "hash", 0, 1, "2025-01-01", "not replayable", "{}", False),
            )
    timer.write_text(json.dumps(state))
    snapshot = snapshot_sqlite(source, timer, tmp_path / "archive", stopped_synthetic=True)
    original = source.read_bytes(), timer.read_bytes()
    migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        preferences = app.get("/api/workspace/preferences").json()["preferences"]
        before = app.get("/timers").json()
    with pytest.raises(RuntimeError, match="Unresolved"):
        import_snapshot(snapshot, pg_engine.url, preferences=preferences, stopped_synthetic=True)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        assert app.get("/api/tasks").json() == []
        assert app.get("/timers").json()["revision"] == before["revision"] == 0
        assert app.get("/operations/unresolved").status_code == 404
    assert (source.read_bytes(), timer.read_bytes()) == original


def test_signing_material_is_protected_separately_and_restores_exactly(tmp_path):
    from cryptography.fernet import Fernet

    from timetrace.db.hosted_rehearsal import protect_file, recover_file

    key, secret = tmp_path / "backup.key", tmp_path / "signing.key"
    key.write_bytes(Fernet.generate_key())
    secret.write_bytes(b"synthetic-only-stable-hosted-signing-material-155")
    for path in (key, secret):
        path.chmod(0o600)
    protected, recovered = tmp_path / "signing.enc", tmp_path / "replacement-signing.key"
    protect_file(secret, protected, key)
    assert secret.read_bytes() not in protected.read_bytes()
    recover_file(protected, recovered, key)
    assert recovered.read_bytes() == secret.read_bytes()
    assert recovered.stat().st_mode & 0o777 == 0o600
    key.chmod(0o644)
    with pytest.raises(RuntimeError, match="0600"):
        recover_file(protected, tmp_path / "refused", key)


@pytest.fixture
def reporting_context(monkeypatch):
    import time

    from timetrace.core.timezones import _reset_caches

    with monkeypatch.context() as context:
        context.setenv("TZ", "America/New_York")
        time.tzset()
        _reset_caches()
        yield
    time.tzset()
    _reset_caches()


def test_exact_history_reports_live_timer_and_finalized_receipts_survive_import_restore(
    pg_engine, replacement, tmp_path, clock, reporting_context
):
    from datetime import datetime, timedelta

    from cryptography.fernet import Fernet
    from fastapi.testclient import TestClient
    from sqlmodel import Session, create_engine
    from test_hosted_workspace_reads import add_workspace_fixture
    from test_postgres_spike import app_client
    from uuid_utils import uuid7

    from timetrace.core.recurrence import format_occurrence_id
    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import (
        backup_postgres,
        import_snapshot,
        protect_file,
        recover_file,
        restore_postgres,
        snapshot_sqlite,
    )
    from timetrace.db.models import Dashboard, DashboardWidget, DayReview, Task, WorkCorrection
    from timetrace.db.models import Session as Work
    from timetrace.hosted import create_hosted_app

    source, timer = sqlite_source(tmp_path)
    values = {name: str(uuid7()) for name in ("task", "child", "plan", "work", "review", "definition", "rating")}
    values.update(start=datetime(2090, 5, 4, 9), past=datetime(2025, 1, 2, 9, 0, 0, 654321))
    engine = create_engine(f"sqlite:///{source}")
    query = {
        "source": "recorded_work",
        "measure": "recorded_task_time",
        "group_by": ["tag"],
        "date_range": {"preset": "custom", "start_date": "2025-01-02", "end_date": "2025-01-02"},
    }
    with Session(engine) as db:
        add_workspace_fixture(db, values)
        # Bounded history-size rehearsal; older rows must not leak into the January report.
        for index in range(128):
            task = Task(title=f"Synthetic archive task {index}", created_at=datetime(2024, 1, 1))
            db.add(task)
            db.flush()
            for hour in (8, 10):
                db.add(
                    Work(
                        task_id=task.id,
                        kind="recorded_work",
                        provenance="manual",
                        start_time=datetime(2024, 1, 2, hour, 0, 0, 123456),
                        end_time=datetime(2024, 1, 2, hour + 1, 0, 0, 654321),
                        duration_seconds=3600,
                    )
                )
        work = db.get(Work, values["work"])
        work.scheduled_session_id = values["plan"]
        db.add(work)
        day = DayReview(date_str="2025-01-02", notes="Exact day evidence", created_at=values["past"])
        board = Dashboard(
            name="Synthetic retained reports", slug="synthetic", created_at=values["past"], updated_at=values["past"]
        )
        db.add_all([day, board])
        db.flush()
        structured = DashboardWidget(
            dashboard_id=board.id,
            title="Saved work",
            spec_json=json.dumps({"mode": "structured", "query": query}),
            created_at=values["past"],
            updated_at=values["past"],
        )
        sql = DashboardWidget(
            dashboard_id=board.id,
            title="Archived SQL definition",
            spec_json=json.dumps({"mode": "sql", "sql": {"sql": "SELECT 'synthetic-only'"}}),
            created_at=values["past"],
            updated_at=values["past"],
        )
        db.add_all(
            [
                structured,
                sql,
                WorkCorrection(
                    operation_id="historical-correction",
                    source_identity=work.id,
                    source_work_id=work.id,
                    source_revision=1,
                    before_json='{"history":"retained"}',
                    results_json="[]",
                    cutoff="2025-01-02T10:00:00.123456Z",
                    action="set_start",
                ),
            ]
        )
        db.commit()
        board_id, sql_id, structured_id = board.id, sql.id, structured.id
    moved = format_occurrence_id(values["task"], values["start"])
    skipped = format_occurrence_id(values["task"], values["start"] + timedelta(days=1))
    projected = format_occurrence_id(values["task"], values["start"] + timedelta(days=2))
    paths = [
        "/api/tasks?status=all&sort=title",
        f"/api/tasks/{values['task']}/tree",
        f"/api/tasks/{values['task']}/stats",
        f"/api/task-reviews/{values['task']}",
        f"/recorded-work/{values['work']}",
        f"/scheduled-sessions/{values['plan']}",
        "/rating-definitions",
        "/revision/day-summary?date_str=2025-01-02",
        f"/agenda/occurrences/{moved}",
        f"/agenda/occurrences/{projected}",
    ]
    with app_client(engine) as app:
        started = app.post("/timers", json={"operation_id": "source-start"})
        assert started.status_code == 200, started.text
        live_timer = started.json()["timer"]["id"]
        clock.instant += timedelta(minutes=5)
        expected = {}
        for path in paths:
            response = app.get(path)
            assert response.status_code == 200, (path, response.text)
            expected[path] = response.json()
        timer_readback = app.get("/timers").json()
        receipt = app.get("/operations/source-start").json()
        report = app.post("/analytics/query", json={"timezone": "America/New_York", "query": query})
        assert report.status_code == 200, report.text
        assert report.json()["total"] == pytest.approx(1 / 3)
    engine.dispose()
    snapshot = snapshot_sqlite(source, timer, tmp_path / "archive", stopped_synthetic=True)
    source_bytes = source.read_bytes(), timer.read_bytes()
    migrate_hosted(pg_engine.url)
    migrate_hosted(replacement.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        preferences = app.get("/api/workspace/preferences").json()["preferences"]
    inventory = import_snapshot(snapshot, pg_engine.url, preferences=preferences, stopped_synthetic=True)
    assert inventory["imported"]["work_correction"]["count"] == 1
    assert inventory["imported"]["recurrenceexception"]["count"] == 2
    key, backup = tmp_path / "backup.key", tmp_path / "backup.enc"
    key.write_bytes(Fernet.generate_key())
    key.chmod(0o600)
    protected_source, recovered_source = tmp_path / "source.enc", tmp_path / "recovered-source.db"
    protect_file(snapshot / "source.db", protected_source, key)
    recover_file(protected_source, recovered_source, key)
    assert recovered_source.read_bytes() == (snapshot / "source.db").read_bytes()
    captured = backup_postgres(pg_engine.url, backup, key, stopped_synthetic=True)
    assert restore_postgres(backup, replacement.url, key, stopped_synthetic=True) == captured
    for target in (pg_engine, replacement):
        with read_only_runtime(target) as runtime, TestClient(create_hosted_app(runtime, workspace_ui=True)) as app:
            for path, saved in expected.items():
                assert app.get(path).json() == saved, path
            assert app.get("/timers").json() == timer_readback
            assert app.get("/operations/source-start").json() == receipt
            assert app.get(f"/agenda/occurrences/{skipped}").status_code == 404
            actual_report = app.post("/analytics/query", json={"timezone": "America/New_York", "query": query}).json()
            expected_report = report.json()
            # Execution diagnostics change on every request; all accounting/context fields must match.
            for result in (actual_report, expected_report):
                result["meta"].pop("measurement_at")
                result["meta"].pop("elapsed_ms")
            assert actual_report == expected_report
            board = app.get(f"/api/dashboards/{board_id}").json()
            widgets = {w["id"]: w for w in board["widgets"]}
            assert widgets[sql_id]["spec"]["sql"]["sql"] == "SELECT 'synthetic-only'"
            assert widgets[structured_id]["spec"]["query"]["measure"] == "recorded_task_time"
            data = app.post(f"/api/dashboards/{board_id}/data", json={"timezone": "America/New_York"})
            assert data.status_code == 200, data.text
            assert sql_id in data.json()["errors"]
            assert structured_id in data.json()["results"]
            assert app.get("/timers").json()["timers"][0]["id"] == live_timer
    assert (source.read_bytes(), timer.read_bytes()) == source_bytes


def test_import_failure_is_atomic_and_readonly_backup_needs_no_runtime_writes(pg_engine, tmp_path):
    from uuid import uuid4

    from cryptography.fernet import Fernet
    from fastapi.testclient import TestClient
    from sqlalchemy.exc import DBAPIError
    from sqlmodel import Session, create_engine

    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import backup_postgres, import_snapshot, snapshot_sqlite
    from timetrace.db.models import Task
    from timetrace.hosted import create_hosted_app

    source, timer = sqlite_source(tmp_path)
    local = create_engine(f"sqlite:///{source}")
    with Session(local) as db:
        db.add(Task(title="Must roll back"))
        db.commit()
    local.dispose()
    snapshot = snapshot_sqlite(source, timer, tmp_path / "archive", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    role = "rehearsal_" + uuid4().hex
    url = pg_engine.url.set(username=role, password="synthetic-only")
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(
            f"CREATE ROLE {role} LOGIN PASSWORD 'synthetic-only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"
        )
        conn.exec_driver_sql(f"GRANT USAGE ON SCHEMA {schema} TO {role}")
        conn.exec_driver_sql(f"GRANT SELECT ON ALL TABLES IN SCHEMA {schema} TO {role}")
    key = tmp_path / "backup.key"
    key.write_bytes(Fernet.generate_key())
    key.chmod(0o600)
    try:
        # A SELECT-only operator can capture but cannot install or change runtime data.
        before = backup_postgres(url, tmp_path / "before.enc", key, stopped_synthetic=True)
        with TestClient(create_hosted_app(url, workspace_ui=True)) as app:
            preferences = app.get("/api/workspace/preferences").json()["preferences"]
            assert app.post("/api/tasks", json={"title": "Denied"}).status_code >= 400
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"GRANT UPDATE, DELETE, INSERT ON ALL TABLES IN SCHEMA {schema} TO {role}")
            # Task rows have already been inserted when this last bootstrap table fails.
            conn.exec_driver_sql(f"REVOKE INSERT ON {schema}.workspace_preferences FROM {role}")
        with pytest.raises(DBAPIError):
            import_snapshot(snapshot, url, preferences=preferences, stopped_synthetic=True)
        after = backup_postgres(url, tmp_path / "after.enc", key, stopped_synthetic=True)
        assert before == after
        with TestClient(create_hosted_app(url, workspace_ui=True)) as app:
            assert app.get("/api/tasks").json() == []
            assert app.get("/api/workspace/preferences").json()["revision"] == 1
    finally:
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"DROP OWNED BY {role}")
            conn.exec_driver_sql(f"DROP ROLE {role}")


def test_import_refuses_a_target_with_modified_bootstrap_rows(pg_engine, tmp_path):
    from fastapi.testclient import TestClient

    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import import_snapshot, snapshot_sqlite
    from timetrace.hosted import create_hosted_app

    source, timer = sqlite_source(tmp_path)
    snapshot = snapshot_sqlite(source, timer, tmp_path / "archive", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    with pg_engine.begin() as conn:
        conn.exec_driver_sql("UPDATE taskstatus SET name = 'Accepted custom status' WHERE position = 0")
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        preferences = app.get("/api/workspace/preferences").json()["preferences"]
        statuses = app.get("/api/tasks/statuses").json()
    with pytest.raises(RuntimeError, match="bootstrap"):
        import_snapshot(snapshot, pg_engine.url, preferences=preferences, stopped_synthetic=True)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        assert app.get("/api/tasks/statuses").json() == statuses


def test_backup_refuses_unaccounted_target_tables(pg_engine, tmp_path):
    from cryptography.fernet import Fernet

    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import backup_postgres

    migrate_hosted(pg_engine.url)
    with pg_engine.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE unaccounted (id varchar PRIMARY KEY)")
    key = tmp_path / "backup.key"
    key.write_bytes(Fernet.generate_key())
    key.chmod(0o600)
    with pytest.raises(RuntimeError, match="inventory"):
        backup_postgres(pg_engine.url, tmp_path / "refused.enc", key, stopped_synthetic=True)
    assert not (tmp_path / "refused.enc").exists()


@pytest.mark.parametrize("fault", ["stale", "same_generation"])
@pytest.mark.parametrize("target_name", ["primary", "replacement"])
def test_finalized_stop_refuses_stale_or_contradictory_timer_file_without_target_writes(
    pg_engine, replacement, tmp_path, clock, fault, target_name
):
    from datetime import timedelta

    from cryptography.fernet import Fernet
    from fastapi.testclient import TestClient
    from sqlmodel import create_engine
    from test_postgres_spike import app_client

    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import backup_postgres, import_snapshot, snapshot_sqlite
    from timetrace.hosted import create_hosted_app

    source, timer = sqlite_source(tmp_path)
    local = create_engine(f"sqlite:///{source}")
    saved_timer = tmp_path / "saved-start-timer.json"
    with app_client(local) as app:
        started = app.post("/timers", json={"operation_id": "z-start"})
        assert started.status_code == 200, started.text
        saved_timer.write_bytes(timer.read_bytes())
        clock.instant += timedelta(minutes=10)
        stopped = app.post(f"/timers/{started.json()['timer']['id']}/stop", json={"operation_id": "a-stop"})
        assert stopped.status_code == 200, stopped.text
        assert len(stopped.json()["recorded_work_ids"]) == 1
        assert app.get("/operations/a-stop").json()["status"] == "finalized"
        if fault == "same_generation":
            contradictory = json.loads(saved_timer.read_text())
            contradictory["revision"] = stopped.json()["timer_store_revision"]
            saved_timer.write_text(json.dumps(contradictory))
    local.dispose()
    original = source.read_bytes(), timer.read_bytes(), saved_timer.read_bytes()
    archive = snapshot_sqlite(source, saved_timer, tmp_path / "archive", stopped_synthetic=True)
    target = pg_engine if target_name == "primary" else replacement
    migrate_hosted(target.url)
    key = tmp_path / "backup.key"
    key.write_bytes(Fernet.generate_key())
    key.chmod(0o600)
    before = backup_postgres(target.url, tmp_path / "before.enc", key, stopped_synthetic=True)
    with TestClient(create_hosted_app(target.url, workspace_ui=True)) as app:
        preferences = app.get("/api/workspace/preferences").json()["preferences"]
    with pytest.raises(RuntimeError, match="Timer snapshot.*receipt"):
        import_snapshot(archive, target.url, preferences=preferences, stopped_synthetic=True)
    assert backup_postgres(target.url, tmp_path / "after.enc", key, stopped_synthetic=True) == before
    assert (source.read_bytes(), timer.read_bytes(), saved_timer.read_bytes()) == original


def test_timer_receipt_cannot_be_disguised_as_database_only_evidence(pg_engine, tmp_path, clock):
    import sqlite3
    from datetime import timedelta

    from fastapi.testclient import TestClient
    from sqlmodel import create_engine
    from test_postgres_spike import app_client

    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import import_snapshot, snapshot_sqlite
    from timetrace.hosted import create_hosted_app

    source, timer = sqlite_source(tmp_path)
    local = create_engine(f"sqlite:///{source}")
    saved_timer = tmp_path / "saved-start-timer.json"
    with app_client(local) as app:
        start = app.post("/timers", json={"operation_id": "start"})
        assert start.status_code == 200, start.text
        saved_timer.write_bytes(timer.read_bytes())
        clock.instant += timedelta(minutes=10)
        stop = app.post(f"/timers/{start.json()['timer']['id']}/stop", json={"operation_id": "stop"})
        assert stop.status_code == 200, stop.text
    local.dispose()
    # Explicit malformed-storage fault: the result still identifies a timer-bearing receipt.
    with sqlite3.connect(source) as db:
        db.execute("UPDATE mutation_operation SET after_state_json = '{}' WHERE id = 'stop'")
    archive = snapshot_sqlite(source, saved_timer, tmp_path / "archive", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        preferences = app.get("/api/workspace/preferences").json()["preferences"]
    with pytest.raises(RuntimeError, match="Timer snapshot.*receipt"):
        import_snapshot(archive, pg_engine.url, preferences=preferences, stopped_synthetic=True)


@pytest.mark.parametrize("transition", ["active", "finalized", "later_file"])
def test_timer_generation_and_database_only_receipts_preserve_valid_import_restore(
    pg_engine, replacement, tmp_path, clock, transition
):
    from datetime import datetime, timedelta

    from cryptography.fernet import Fernet
    from fastapi.testclient import TestClient
    from sqlmodel import Session, create_engine
    from test_postgres_spike import app_client

    from timetrace.core.timer_store import TimerStore
    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import backup_postgres, import_snapshot, restore_postgres, snapshot_sqlite
    from timetrace.db.models import ScheduledSession
    from timetrace.hosted import create_hosted_app

    source, timer = sqlite_source(tmp_path)
    local = create_engine(f"sqlite:///{source}")
    with Session(local) as db:
        plan = ScheduledSession(
            original_start=datetime(2090, 1, 1, 10),
            original_end=datetime(2090, 1, 1, 11),
            start_time=datetime(2090, 1, 1, 10),
            end_time=datetime(2090, 1, 1, 11),
            revision=100,
        )
        db.add(plan)
        db.commit()
        plan_id = plan.id
    with app_client(local) as app:
        start = app.post("/timers", json={"operation_id": "z-start"})
        assert start.status_code == 200, start.text
        if transition == "finalized":
            clock.instant += timedelta(minutes=10)
            stop = app.post(f"/timers/{start.json()['timer']['id']}/stop", json={"operation_id": "a-stop"})
            assert stop.status_code == 200, stop.text
        # A real DB-only receipt has a resource revision larger than every timer generation.
        extended = app.post(
            f"/scheduled-sessions/{plan_id}/extend",
            json={"operation_id": "newer-database-only", "expected_revision": 100, "end_time": "2090-01-01T12:00:00Z"},
        )
        assert extended.status_code == 200, extended.text
        assert extended.json()["revision"] == 101
        if transition == "later_file":
            # Explicit historical file-only fixture, not a claim that today's HTTP funnel omits receipts.
            store = TimerStore(timer)
            state = store.inspect()
            state["revision"] += 1
            state["idle_threshold_seconds"] = 900
            store.write(state)
        expected_timer = app.get("/timers").json()
        expected_receipts = {
            operation: app.get("/operations/" + operation).json()
            for operation in ["z-start", "newer-database-only"] + (["a-stop"] if transition == "finalized" else [])
        }
    local.dispose()
    snapshot = snapshot_sqlite(source, timer, tmp_path / "archive", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    migrate_hosted(replacement.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        preferences = app.get("/api/workspace/preferences").json()["preferences"]
    import_snapshot(snapshot, pg_engine.url, preferences=preferences, stopped_synthetic=True)
    key, backup = tmp_path / "backup.key", tmp_path / "backup.enc"
    key.write_bytes(Fernet.generate_key())
    key.chmod(0o600)
    saved = backup_postgres(pg_engine.url, backup, key, stopped_synthetic=True)
    assert restore_postgres(backup, replacement.url, key, stopped_synthetic=True) == saved
    for target in (pg_engine, replacement):
        with read_only_runtime(target) as runtime, TestClient(create_hosted_app(runtime, workspace_ui=True)) as app:
            assert app.get("/timers").json() == expected_timer
            for operation, receipt in expected_receipts.items():
                assert app.get("/operations/" + operation).json() == receipt
            assert app.get(f"/scheduled-sessions/{plan_id}").json() == extended.json()


@pytest.mark.parametrize(
    "fault",
    [
        "malformed_json",
        "embedded_generation",
        "conflicting_generation",
        "duplicate_generation",
        "unknown_payload",
        "result_generation",
    ],
)
def test_ambiguous_timer_receipt_evidence_is_refused_without_target_writes(pg_engine, tmp_path, clock, fault):
    from cryptography.fernet import Fernet
    from fastapi.testclient import TestClient
    from sqlmodel import Session, create_engine
    from test_postgres_spike import app_client

    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import backup_postgres, import_snapshot, snapshot_sqlite
    from timetrace.db.models import MutationOperation
    from timetrace.hosted import create_hosted_app

    source, timer = sqlite_source(tmp_path)
    local = create_engine(f"sqlite:///{source}")
    with app_client(local) as app:
        start = app.post("/timers", json={"operation_id": "start"})
        assert start.status_code == 200, start.text
    with Session(local) as db:
        receipt = db.get(MutationOperation, "start")
        after = json.loads(receipt.after_state_json)
        if fault == "malformed_json":
            receipt.after_state_json = "not JSON"
        elif fault == "embedded_generation":
            after["revision"] += 1
            receipt.after_state_json = json.dumps(after)
        elif fault == "result_generation":
            result = json.loads(receipt.result_json)
            result["timer_store_revision"] += 1
            receipt.result_json = json.dumps(result)
        elif fault in {"conflicting_generation", "duplicate_generation"}:
            duplicate = MutationOperation(**{**receipt.model_dump(), "id": "duplicate-start"})
            if fault == "conflicting_generation":
                after["timers"][start.json()["timer"]["id"]]["notes"] = "Conflicting history"
            duplicate.after_state_json = json.dumps(after)
            db.add(duplicate)
        else:
            receipt.after_state_json = '{"unknown":"receipt shape"}'
        db.add(receipt)
        db.commit()
    local.dispose()
    source_before = source.read_bytes(), timer.read_bytes()
    snapshot = snapshot_sqlite(source, timer, tmp_path / "archive", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    key = tmp_path / "backup.key"
    key.write_bytes(Fernet.generate_key())
    key.chmod(0o600)
    before = backup_postgres(pg_engine.url, tmp_path / "before.enc", key, stopped_synthetic=True)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        preferences = app.get("/api/workspace/preferences").json()["preferences"]
    with pytest.raises(RuntimeError, match="Timer snapshot.*receipt"):
        import_snapshot(snapshot, pg_engine.url, preferences=preferences, stopped_synthetic=True)
    assert backup_postgres(pg_engine.url, tmp_path / "after.enc", key, stopped_synthetic=True) == before
    assert (source.read_bytes(), timer.read_bytes()) == source_before
