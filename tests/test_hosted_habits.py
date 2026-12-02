"""Habits #149: real local-day/history contract on SQLite and disposable PostgreSQL."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import IntegrityError
from sqlmodel import select, text
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import HabitGoalHistory
from timetrace.hosted import create_hosted_app


@pytest.fixture
def habits_runtime_url(pg_engine, task_runtime_url):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(
            f"GRANT SELECT, INSERT, UPDATE, DELETE ON {schema}.habit, {schema}.habitlog, "
            f"{schema}.habitgoalhistory TO {task_runtime_url.username}"
        )
    return task_runtime_url


@pytest.fixture(params=["sqlite", "postgres"])
def habits_client(request, client):
    if request.param == "sqlite":
        yield client
    else:
        engine = request.getfixturevalue("pg_engine")
        migrate_hosted(engine.url)
        with TestClient(create_hosted_app(engine.url, workspace_ui=True)) as app:
            yield app


def test_local_days_history_absolute_retry_and_reload(habits_client):
    app = habits_client
    response = app.post(
        "/habits",
        json={
            "name": "Synthetic pages",
            "habit_type": "numeric",
            "target_value": 5,
            "unit": "pages",
            "effective_from": "2026-03-07",
        },
    )
    assert response.status_code == 201, response.text
    habit = response.json()
    root = f"/habits/{habit['id']}"
    first = app.post(root + "/log", json={"date_str": "2026-03-07", "set_value": 5}).json()
    assert first["status"] == "completed"
    # A target edit uses the caller's calendar day, not the database/server timezone.
    for value in (8, 10):
        updated = app.put(root, json={"target_value": value, "effective_from": "2026-03-08"})
        assert updated.status_code == 200
    stats = app.get(root + "/stats").json()
    assert stats["goal_history"] == [
        {"effective_from": "2026-03-07", "target_value": 5},
        {"effective_from": "2026-03-08", "target_value": 10},
    ]
    assert stats["history"] == [{"date": "2026-03-07", "value": 5, "status": "completed"}]
    retry = app.post(root + "/log", json={"date_str": "2026-03-07", "set_value": 5}).json()
    assert retry == first
    # Earlier than all known targets: use the earliest target, not today's 10.
    old = app.post(root + "/log", json={"date_str": "2026-03-06", "set_value": 5}).json()
    assert old["status"] == "completed"
    today = app.post(root + "/log", json={"date_str": "2026-03-08", "set_value": 5}).json()
    assert today["status"] == "in_progress"
    assert today["id"] != first["id"]
    assert app.get(root + "/stats").json()["summary"] == {
        "completed": 2,
        "failed": 0,
        "skipped": 0,
        "total_logs": 3,
    }
    app.post(root + "/log", json={"date_str": "2026-03-08", "status": "erase"})
    assert app.get(root + "/stats").json()["summary"]["total_logs"] == 2
    assert app.delete(root).status_code == 204
    assert app.get("/habits").json() == []
    assert app.get(root + "/stats").status_code == 404


@pytest.mark.parametrize("day", ["2026-02-30", "2026-3-08", "2026-03-08T00:00:00Z", "not-a-date"])
def test_invalid_calendar_days_do_not_write(habits_client, day):
    app = habits_client
    assert app.post("/habits", json={"name": "Invalid", "effective_from": day}).status_code in {400, 422}
    habit = app.post("/habits", json={"name": "Valid"}).json()
    root = f"/habits/{habit['id']}"
    assert app.put(root, json={"target_value": 2, "effective_from": day}).status_code in {400, 422}
    assert app.post(root + "/log", json={"date_str": day, "set_value": 1}).status_code in {400, 422}
    stats = app.get(root + "/stats").json()
    assert stats["summary"]["total_logs"] == 0
    assert stats["habit"]["target_value"] == 1
    assert len(stats["goal_history"]) == 1


def test_missing_goal_history_uses_definition_target(client, db):
    habit = client.post("/habits", json={"name": "Imported", "habit_type": "numeric", "target_value": 7}).json()
    for row in db.exec(select(HabitGoalHistory)).all():
        db.delete(row)
    db.commit()
    saved = client.post(f"/habits/{habit['id']}/log", json={"date_str": "2020-01-01", "set_value": 6}).json()
    assert saved["status"] == "in_progress"


def test_concurrent_daily_writes_and_database_uniqueness(pg_engine):
    migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        habit = app.post("/habits", json={"name": "Concurrent", "habit_type": "numeric"}).json()
        root = f"/habits/{habit['id']}"
        barrier = Barrier(4)

        def write(_):
            barrier.wait(timeout=10)
            return app.post(root + "/log", json={"date_str": "2026-11-01", "delta_value": 1})

        with ThreadPoolExecutor(max_workers=4) as pool:
            responses = list(pool.map(write, range(4)))
        assert [response.status_code for response in responses] == [200] * 4
        assert len({response.json()["id"] for response in responses}) == 1
        # Post-commit refresh can observe a later writer. The final durable sum
        # and single identity, not response ordering, prove no lost increments.
        assert all(1 <= response.json()["value"] <= 4 for response in responses)
        assert app.get(root + "/stats").json()["history"] == [{"date": "2026-11-01", "value": 4, "status": "completed"}]
        barrier = Barrier(4)

        def target(value):
            barrier.wait(timeout=10)
            return app.put(root, json={"target_value": value, "effective_from": "2026-11-02"})

        with ThreadPoolExecutor(max_workers=4) as pool:
            responses = list(pool.map(target, [11, 12, 13, 14]))
        assert [response.status_code for response in responses] == [200] * 4
        stats = app.get(root + "/stats").json()
        goals = [row for row in stats["goal_history"] if row["effective_from"] == "2026-11-02"]
        assert len(goals) == 1
        assert goals[0]["target_value"] == stats["habit"]["target_value"]
    for table, date_field in [("habitlog", "date_str"), ("habitgoalhistory", "effective_from")]:
        with pytest.raises(IntegrityError, match=f"uq_{table}_local_day"), pg_engine.begin() as conn:
            columns = "status, value, notes" if table == "habitlog" else "target_value, created_at"
            conn.execute(
                text(
                    f"INSERT INTO {table} (id, habit_id, {date_field}, {columns}) "
                    f"SELECT :id, habit_id, {date_field}, {columns} FROM {table} LIMIT 1"
                ),
                {"id": str(uuid4())},
            )
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as replacement:
        assert replacement.get(root + "/stats").json() == stats
    with TestClient(create_hosted_app(pg_engine.url)) as default:
        assert default.get("/habits").status_code == 404
        assert default.post("/habits", json={"name": "Disabled"}).status_code == 404


def test_habits_restricted_role_shell_and_permission_failure(pg_engine, habits_runtime_url, tmp_path, monkeypatch):
    from sqlalchemy.exc import DBAPIError
    from sqlmodel import create_engine

    from timetrace.interfaces.api.routers import web

    assets = tmp_path / "react-agenda"
    assets.mkdir()
    (assets / "index.html").write_text(
        '<html><head></head><body><script src="/static/js/settings.js"></script>'
        '<script src="/static/js/multiple_timers.js"></script></body></html>'
    )
    monkeypatch.setattr(web, "STATIC_DIR", str(tmp_path))
    with TestClient(create_hosted_app(habits_runtime_url, workspace_ui=True)) as app:
        shell = app.get("/habits-preview")
        assert shell.status_code == 200
        assert 'name="timetrace-workspace" content="hosted-native-plans"' in shell.text
        assert "multiple_timers.js" in shell.text
        assert app.get("/habits-view", follow_redirects=False).headers["location"] == "/habits-preview"
        habit = app.post("/habits", json={"name": "Restricted"}).json()
        root = f"/habits/{habit['id']}"
        assert app.post(root + "/log", json={"date_str": "2026-03-08", "status": "completed"}).status_code == 200
        schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"REVOKE UPDATE ON {schema}.habit FROM {habits_runtime_url.username}")
        rejected = app.put(root, json={"name": "Not saved", "target_value": 10})
        assert rejected.status_code == 503
        assert rejected.json() == {"detail": "Hosted database unavailable."}
        stats = app.get(root + "/stats").json()
        assert stats["habit"]["name"] == "Restricted"
        assert stats["habit"]["target_value"] == 1
        assert len(stats["goal_history"]) == 1
        assert stats["summary"]["total_logs"] == 1
        for method, path in [
            ("GET", "/api/ai/status"),
            ("GET", "/google-calendar/status"),
            ("POST", "/analytics/sql"),
            ("POST", "/idle/toggle"),
        ]:
            assert app.request(method, path, json={}).status_code == 404
    runtime = create_engine(habits_runtime_url)
    try:
        for statement in ("CREATE TABLE forbidden (id integer)", "UPDATE task SET title = 'forbidden'"):
            with pytest.raises(DBAPIError), runtime.begin() as conn:
                conn.execute(text(statement))
    finally:
        runtime.dispose()


def test_habits_forward_upgrade_from_workspace_reads_preserves_existing_rows(pg_engine):
    from pathlib import Path

    from alembic import command
    from alembic.config import Config
    from sqlmodel import Session

    from timetrace.db import hosted as hosted_db
    from timetrace.db.models import Task

    cfg = Config()
    cfg.set_main_option("script_location", str(Path(hosted_db.__file__).with_name("hosted_migrations")))
    with pg_engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "0002_hosted_workspace_reads")
    with Session(pg_engine) as db:
        task = Task(title="Preserve pre-Habits task", description="Synthetic old workspace")
        db.add(task)
        db.commit()
        db.refresh(task)
        before = task.model_dump(mode="json")
    with pytest.raises(RuntimeError, match="Apply the hosted PostgreSQL migrations"):
        with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)):
            pytest.fail("Habits app must not start against old schema")
    migrate_hosted(pg_engine.url)
    migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        from datetime import datetime

        reopened = app.get(f"/api/tasks/{task.id}").json()
        assert datetime.fromisoformat(reopened.pop("created_at")).replace(tzinfo=None) == datetime.fromisoformat(
            before.pop("created_at")
        )
        assert reopened == before
        assert app.get("/habits").json() == []
        habit = app.post("/habits", json={"name": "After upgrade"})
        assert habit.status_code == 201


@pytest.mark.parametrize("status", ["completed", "failed", "skipped"])
def test_boolean_selected_day_upsert_and_clear(habits_client, status):
    app = habits_client
    a = app.post("/habits", json={"name": "Boolean A"}).json()["id"]
    b = app.post("/habits", json={"name": "Boolean B"}).json()["id"]
    root = f"/habits/{a}"
    first = app.post(root + "/log", json={"date_str": "2026-11-01", "status": "completed"}).json()
    second = app.post(root + "/log", json={"date_str": "2026-11-01", "status": status}).json()
    assert second["id"] == first["id"]
    assert second["status"] == status
    for id, day in [(a, "2026-11-02"), (b, "2026-11-01")]:
        assert app.post(f"/habits/{id}/log", json={"date_str": day, "status": "skipped"}).status_code == 200
    app.post(root + "/log", json={"date_str": "2026-11-01", "status": "erase"})
    assert app.get(root + "/stats").json()["history"] == [{"date": "2026-11-02", "value": 0, "status": "skipped"}]
    assert app.get(f"/habits/{b}/stats").json()["summary"]["total_logs"] == 1
