"""Opt-in PostgreSQL contract tests; use only the disposable loopback Docker database."""

import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url
from sqlmodel import Session, create_engine, text

from timetrace.core.timezones import _reset_caches as reset_timezone
from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import Session as RecordedSession
from timetrace.db.models import Task
from timetrace.db.session import get_session
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app


@pytest.fixture
def pg_engine():
    value = os.getenv("TIMETRACE_SPIKE_POSTGRES_URL")
    worker_ports = os.getenv("TIMETRACE_SPIKE_POSTGRES_WORKER_PORTS")
    if not value:
        if worker_ports is not None:
            pytest.fail("PostgreSQL worker ports require the dedicated loopback spike URL")
        pytest.skip("set TIMETRACE_SPIKE_POSTGRES_URL to the disposable Docker database")
    url = make_url(value)
    if (
        (url.drivername, url.host, url.database, url.username)
        != ("postgresql+psycopg", "127.0.0.1", "tt_spike", "tt_test")
        or not url.port
        or url.query
    ):
        pytest.fail("PostgreSQL spike requires the dedicated loopback Docker database")
    worker = os.getenv("PYTEST_XDIST_WORKER")
    if worker_ports is not None and worker is not None:
        # An advisory migration lock is database-wide, not search_path-specific.
        # Give each worker a dedicated cluster while keeping the guarded URL shape.
        try:
            ports = [int(port) for port in worker_ports.split(",")]
            index = int(worker.removeprefix("gw"))
            count = int(os.environ["PYTEST_XDIST_WORKER_COUNT"])
        except ValueError, KeyError:
            pytest.fail("Invalid PostgreSQL worker port list or xdist worker identity")
        if not (
            len(ports) == count == len(set(ports))
            and all(0 < port < 65536 for port in ports)
            and worker == f"gw{index}"
            and 0 <= index < count
        ):
            pytest.fail("Supply one distinct disposable PostgreSQL port per worker in gw order")
        url = url.set(port=ports[index])
    admin = create_engine(url)
    schema = f"spike_{uuid4().hex}"
    with admin.begin() as conn:
        conn.execute(text(f"CREATE SCHEMA {schema}"))
    engine = create_engine(url.update_query_dict({"options": f"-c search_path={schema} -c statement_timeout=5000"}))
    try:
        yield engine
    finally:
        engine.dispose()
        with admin.begin() as conn:
            conn.execute(text(f"DROP SCHEMA {schema} CASCADE"))
        admin.dispose()


@pytest.fixture
def pg(pg_engine):
    migrate_hosted(pg_engine.url)
    with Session(pg_engine) as db:
        task = Task(title="Synthetic timer task")
        db.add(task)
        db.flush()
        task_id = task.id
        db.commit()
    return pg_engine, task_id


def test_hosted_configuration_has_no_sqlite_fallback(monkeypatch):
    monkeypatch.delenv("TIMETRACE_HOSTED_DATABASE_URL", raising=False)
    with pytest.raises(RuntimeError, match="TIMETRACE_HOSTED_DATABASE_URL"):
        create_hosted_app()
    with pytest.raises(RuntimeError, match="explicit PostgreSQL"):
        create_hosted_app("sqlite://")
    monkeypatch.delenv("TIMETRACE_HOSTED_MIGRATION_URL", raising=False)
    monkeypatch.setenv("TIMETRACE_HOSTED_DATABASE_URL", "postgresql://runtime@127.0.0.1/unreachable")
    with pytest.raises(RuntimeError, match="TIMETRACE_HOSTED_MIGRATION_URL"):
        migrate_hosted()


def test_fresh_database_requires_explicit_migration_before_hosted_start(pg_engine, monkeypatch):
    url = pg_engine.url.render_as_string(hide_password=False)
    monkeypatch.setenv("TIMETRACE_HOSTED_DATABASE_URL", url)
    monkeypatch.setenv("TIMETRACE_HOSTED_MIGRATION_URL", url)
    with pytest.raises(RuntimeError, match="Apply the hosted PostgreSQL migrations"):
        with TestClient(create_hosted_app()):
            pytest.fail("Hosted app started before migration")

    for _ in range(2):
        run = subprocess.run(
            [sys.executable, "-P", "-m", "timetrace.db.hosted_migrate"],
            capture_output=True,
            text=True,
            timeout=30,
        )
        assert run.returncode == 0, run.stderr

    with TestClient(create_hosted_app()) as app:
        health = app.get("/health")
        assert health.json() == {"status": "ok"}
        assert health.headers["cache-control"] == "no-store"
        assert app.get("/timers").json()["timers"] == []
        assert app.get("/docs").status_code == 404
        assert app.get("/openapi.json").status_code == 404
        assert app.get("/api/tasks").json() == []
        assert app.post("/api/tasks", json={"title": "not written"}).status_code == 405
        assert app.post("/timers/example/pause", json={"operation_id": "pause"}).status_code == 400


def test_hosted_migration_rejects_nonempty_unversioned_schema(pg_engine):
    with pg_engine.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE unrelated (id integer PRIMARY KEY)")
    with pytest.raises(RuntimeError, match="nonempty unversioned PostgreSQL schema"):
        migrate_hosted(pg_engine.url)
    with pytest.raises(RuntimeError, match="Apply the hosted PostgreSQL migrations"):
        with TestClient(create_hosted_app(pg_engine.url)):
            pytest.fail("Hosted app started against an unrelated schema")


def test_hosted_startup_refuses_an_incompatible_revision(pg):
    engine, _ = pg
    with engine.begin() as conn:
        conn.exec_driver_sql("UPDATE timetrace_hosted_version SET version_num = 'unknown_revision'")
    with pytest.raises(RuntimeError, match="Apply the hosted PostgreSQL migrations"):
        with TestClient(create_hosted_app(engine.url)):
            pytest.fail("Hosted app started with an unknown revision")


@contextmanager
def app_client(engine, *, drop_stop_response=False):
    hosted = engine.dialect.name == "postgresql"
    app = create_hosted_app(engine.url) if hosted else create_daemon_app()
    if not hosted:
        # Bypass the daemon lifespan only for the existing in-memory SQLite fixture.
        def session():
            with Session(engine) as db:
                yield db

        app.dependency_overrides[get_session] = session

    async def transport_boundary(scope, receive, send):
        async def send_or_drop(message):
            if (
                drop_stop_response
                and message["type"] == "http.response.start"
                and scope["path"].endswith("/stop")
                and message["status"] == 200
            ):
                raise ConnectionError("Synthetic lost Stop response")
            await send(message)

        await app(scope, receive, send_or_drop)

    client = TestClient(transport_boundary)
    if hosted:
        with client:
            yield client
    else:
        try:
            yield client
        finally:
            client.close()


def work_count(app):
    today = datetime.now(UTC).date()
    dates = {"start_date": (today - timedelta(days=1)).isoformat(), "end_date": (today + timedelta(days=1)).isoformat()}
    response = app.post(
        "/analytics/query",
        json={
            "query": {
                "source": "recorded_work",
                "measure": "elapsed_recorded_time",
                "date_range": {"preset": "custom", **dates},
            }
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["meta"]["cohort_count"]


def test_active_timer_is_available_to_a_new_app_instance(pg):
    engine, task_id = pg
    with app_client(engine) as app:
        response = app.post("/timers", json={"operation_id": "start", "task_id": task_id})
        assert response.status_code == 200, response.text
        timer_id = response.json()["timer"]["id"]
    engine.dispose()  # Tear down existing app and its connections, not the database.
    with app_client(engine) as app:
        response = app.get("/timers")
        assert response.status_code == 200, response.text
        assert [(timer["id"], timer["state"]) for timer in response.json()["timers"]] == [(timer_id, "running")]
        assert response.json()["idle_detection_enabled"] is False


def test_stop_receipt_and_recorded_interval_survive_a_lost_response(pg):
    engine, task_id = pg
    payload = {"operation_id": "stop", "expected_revision": 1}
    with app_client(engine, drop_stop_response=True) as app:
        start = app.post("/timers", json={"operation_id": "start", "task_id": task_id})
        assert start.status_code == 200, start.text
        timer_id = start.json()["timer"]["id"]
        with pytest.raises(ConnectionError, match="Synthetic lost Stop response"):
            app.post(f"/timers/{timer_id}/stop", json=payload)
    engine.dispose()
    with app_client(engine) as app:
        receipt = app.get("/operations/stop")
        assert receipt.status_code == 200, receipt.text
        assert receipt.json()["status"] == "finalized"
        retried = app.post(f"/timers/{timer_id}/stop", json=payload)
        assert retried.status_code == 200, retried.text
        assert retried.json() == receipt.json()["result"]
        assert app.get("/timers").json()["timers"] == []
        (work_id,) = retried.json()["recorded_work_ids"]
        work = app.get(f"/recorded-work/{work_id}")
        assert work.status_code == 200, work.text
        assert work.json()["task_id"] == task_id
        changed = app.post(f"/timers/{timer_id}/stop", json={**payload, "expected_revision": 2})
        assert changed.status_code == 409
        assert changed.json()["code"] == "operation_payload_mismatch"
        assert work_count(app) == 1


def test_concurrent_starts_select_one_task_timer_but_allow_parallel_taskless_timers(pg):
    engine, task_id = pg
    gate = Barrier(2, timeout=5)

    def start(index):
        with app_client(engine) as app:
            gate.wait()
            response = app.post("/timers", json={"operation_id": f"start-{index}", "task_id": task_id})
            assert response.status_code == 200, response.text
            return response.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        a, b = pool.map(start, range(2))
    assert a["timer"]["id"] == b["timer"]["id"]
    assert {a["selected_existing"], b["selected_existing"]} == {True, False}
    with app_client(engine) as app:
        for index in range(2):
            response = app.post("/timers", json={"operation_id": f"taskless-{index}"})
            assert response.status_code == 200, response.text
        timers = app.get("/timers").json()["timers"]
        assert len(timers) == 3
        assert sum(timer["task_id"] is None for timer in timers) == 2


def test_failed_recording_leaves_the_timer_running_and_the_operation_retryable(pg):
    engine, task_id = pg
    with app_client(engine) as app:
        started = app.post("/timers", json={"operation_id": "start", "task_id": task_id})
        assert started.status_code == 200, started.text
        timer_id = started.json()["timer"]["id"]
        with engine.begin() as conn:
            # Fail on commit after staging the interval, receipt and stopped state.
            conn.exec_driver_sql("CREATE TABLE spike_receipt_allowlist (id varchar PRIMARY KEY)")
            conn.exec_driver_sql("INSERT INTO spike_receipt_allowlist SELECT id FROM mutation_operation")
            conn.exec_driver_sql("""ALTER TABLE mutation_operation ADD CONSTRAINT refuse_test_stop
                FOREIGN KEY (id) REFERENCES spike_receipt_allowlist (id) DEFERRABLE INITIALLY DEFERRED""")
        payload = {"operation_id": "stop", "expected_revision": 1}
        failure = app.post(f"/timers/{timer_id}/stop", json=payload)
        assert failure.status_code == 409, failure.text
        active = app.get(f"/timers/{timer_id}").json()
        assert (active["state"], active["revision"]) == ("running", 1)
        assert app.get("/operations/stop").status_code == 404
        assert work_count(app) == 0
        with engine.begin() as conn:
            conn.exec_driver_sql("ALTER TABLE mutation_operation DROP CONSTRAINT refuse_test_stop")
        retry = app.post(f"/timers/{timer_id}/stop", json=payload)
        assert retry.status_code == 200, retry.text
        assert len(retry.json()["recorded_work_ids"]) == 1


def test_elapsed_report_preserves_local_start_day_and_independent_overlap_totals(pg, db, monkeypatch):
    if not hasattr(time, "tzset"):
        pytest.skip("SQLite local-day parity requires tzset")
    engine, _ = pg
    intervals = [
        (datetime(2000, 1, 4, 4, 45), datetime(2000, 1, 4, 5, 45)),
        (datetime(2000, 1, 4, 5, 15), datetime(2000, 1, 4, 6, 15)),
    ]
    for target in (engine, db.get_bind()):
        with Session(target) as seed:
            for start, end in intervals:
                seed.add(RecordedSession(kind="recorded_work", provenance="manual", start_time=start, end_time=end))
            seed.commit()
    payload = {
        "timezone": "America/New_York",
        "query": {
            "source": "recorded_work",
            "measure": "elapsed_recorded_time",
            "group_by": ["day"],
            "date_range": {"preset": "custom", "start_date": "2000-01-03", "end_date": "2000-01-04"},
        },
    }
    results = []
    try:
        with monkeypatch.context() as patch:
            patch.setenv("TZ", "America/New_York")
            time.tzset()
            reset_timezone()
            for target in (db.get_bind(), engine):
                with app_client(target) as app:
                    response = app.post("/analytics/query", json=payload)
                    assert response.status_code == 200, response.text
                    result = response.json()
                    rows = sorted((row["keys"], row["value"], row["count"]) for row in result["rows"])
                    results.append((result["total"], result["meta"]["physical_cohort_seconds"], rows))
    finally:
        time.tzset()
        reset_timezone()
    assert results == [(1.5, 5400, [(["2000-01-03"], 1, 1), (["2000-01-04"], 1, 1)])] * 2
