"""Synthetic operator workflow and public readback on disposable PostgreSQL."""

import json

import pytest
from alembic import command
from alembic.config import Config
from test_postgres_spike import pg_engine as pg_engine
from test_stop_review_67 import clock as clock


def sqlite_source(tmp_path):
    path = tmp_path / "source.db"
    cfg = Config("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{path}")
    command.upgrade(cfg, "head")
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
    assert json.loads((snapshot / "manifest.json").read_text())["source_revision"] == "0034_local_all_day_events"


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
    from uuid import uuid4

    from sqlmodel import create_engine

    schema = "spike_" + uuid4().hex
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"CREATE SCHEMA {schema}")
    engine = create_engine(
        pg_engine.url.update_query_dict({"options": f"-c search_path={schema} -c statement_timeout=5000"})
    )
    try:
        yield engine
    finally:
        engine.dispose()
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"DROP SCHEMA {schema} CASCADE")


def test_encrypted_restore_accounts_for_new_accepted_work_without_sqlite_fork(pg_engine, replacement, tmp_path, clock):
    from cryptography.fernet import Fernet, InvalidToken
    from fastapi.testclient import TestClient

    from timetrace.db.hosted_migrate import migrate_hosted
    from timetrace.db.hosted_rehearsal import backup_postgres, restore_postgres, rollback_accounting
    from timetrace.hosted import create_hosted_app

    key = tmp_path / "backup.key"
    key.write_bytes(Fernet.generate_key())
    key.chmod(0o600)
    migrate_hosted(pg_engine.url)
    migrate_hosted(replacement.url)
    baseline, latest = tmp_path / "baseline.enc", tmp_path / "latest.enc"
    backup_postgres(pg_engine.url, baseline, key, stopped_synthetic=True)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        task = app.post("/api/tasks", json={"title": "Accepted since switch"}).json()
        started = app.post("/timers", json={"operation_id": "post-switch-start", "task_id": task["id"]})
        assert started.status_code == 200, started.text
        timer_before = app.get("/timers").json()
        receipt_before = app.get("/operations/post-switch-start").json()
    backup_postgres(pg_engine.url, latest, key, stopped_synthetic=True)
    assert b"Accepted since switch" not in latest.read_bytes()
    accounting = rollback_accounting(baseline, latest, key)
    assert accounting["task"]["added"] == [task["id"]]
    assert accounting["mutation_operation"]["added"] == ["post-switch-start"]
    broken = tmp_path / "broken.enc"
    broken.write_bytes(latest.read_bytes()[:-10] + b"corruption")
    with pytest.raises(InvalidToken):
        restore_postgres(broken, replacement.url, key, stopped_synthetic=True)
    restore_postgres(latest, replacement.url, key, stopped_synthetic=True)
    with TestClient(create_hosted_app(replacement.url, workspace_ui=True)) as restored:
        assert restored.get("/api/tasks/" + task["id"]).json()["title"] == "Accepted since switch"
        assert restored.get("/timers").json() == timer_before
        assert restored.get("/operations/post-switch-start").json() == receipt_before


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
