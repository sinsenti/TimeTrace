"""Starter lifecycle through the dashboard HTTP API on migrated databases (#164)."""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Barrier

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.engine import Engine
from sqlmodel import Session, create_engine
from test_hosted_statistics_152 import statistics_url as statistics_url
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db import hosted_migrate, session
from timetrace.db.models import Dashboard, DashboardWidget, DayReview, Habit, HabitLog, ScheduledSession, Task
from timetrace.db.models import Session as StoredSession
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app

NAMES = ["Overview", "Focus & Activity", "Planning & Estimates", "Habits & Reviews"]
ADD_HEADER = "X-TimeTrace-Can-Add-Starters"


def sqlite_config(path):
    cfg = Config("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{path}")
    return cfg


def sqlite_database(path, revision="head"):
    command.upgrade(sqlite_config(path), revision)
    return create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False})


@contextmanager
def daemon_client(engine):
    app = create_daemon_app()

    def get_test_session():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[session.get_session] = get_test_session
    client = TestClient(app)
    try:
        yield client
    finally:
        client.close()


@pytest.fixture(params=["sqlite", "postgres"])
def workspace(request, tmp_path):
    if request.param == "postgres":
        runtime = request.getfixturevalue("statistics_url")
        return lambda: TestClient(create_hosted_app(runtime, workspace_ui=True)), request.getfixturevalue("pg_engine")
    engine = sqlite_database(tmp_path / "workspace.db")
    request.addfinalizer(engine.dispose)
    return lambda: daemon_client(engine), engine


def test_concurrent_first_open_installs_one_editable_set_and_deletion_persists(workspace):
    connect, _ = workspace
    ready = Barrier(4, timeout=10)

    def first_open(_):
        with connect() as client:
            ready.wait()
            response = client.get("/api/dashboards")
            assert response.headers[ADD_HEADER] == "false"
            return response.json()

    with ThreadPoolExecutor(max_workers=4) as threads:
        a, b, c, d = threads.map(first_open, range(4))
    assert a == b == c == d
    assert [row["name"] for row in a] == NAMES
    ids = [row["id"] for row in a]
    with connect() as client:
        assert client.put(f"/api/dashboards/{ids[1]}", json={"name": "My focus"}).is_success
        order = list(reversed(ids))
        assert [
            row["id"] for row in client.post("/api/dashboards/reorder", json={"dashboard_ids": order}).json()
        ] == order
        widgets = client.get(f"/api/dashboards/{ids[0]}").json()["widgets"]
        assert client.delete(f"/api/dashboards/{ids[0]}/widgets/{widgets[0]['id']}").status_code == 204
    with connect() as client:
        boards = client.get("/api/dashboards").json()
        assert [(row["id"], row["name"]) for row in boards] == list(
            zip(order, [*NAMES[2:][::-1], "My focus", "Overview"], strict=True)
        )
        assert client.get(f"/api/dashboards/{ids[0]}").json()["widgets"] == widgets[1:]
        reset = client.post(f"/api/dashboards/{ids[0]}/reset")
        assert reset.is_success
        assert [row["title"] for row in reset.json()["widgets"]] == [row["title"] for row in widgets]
        assert client.get("/api/dashboards").json()[:3] == boards[:3]
        for uid in ids:
            assert client.delete(f"/api/dashboards/{uid}").status_code == 204
    with connect() as client:
        assert client.get("/api/dashboards").json() == []
        assert client.post("/api/dashboards/starters", json={"action": "add"}).json()["dashboards"] == []
        first = client.post("/api/dashboards/starters", json={"action": "restore"}).json()
        assert [row["name"] for row in first["dashboards"]] == NAMES
        assert first == client.post("/api/dashboards/starters", json={"action": "restore"}).json()


@pytest.fixture(params=["sqlite", "postgres"], ids=["sqlite-daemon", "postgres-preview"])
def roster_clients(request, tmp_path):
    if request.param == "sqlite":
        engine = sqlite_database(tmp_path / "roster.db")
        try:
            with daemon_client(engine) as client:
                yield client, client
        finally:
            engine.dispose()
        return

    # Exercise full Preview with a role that cannot write dashboards or starter
    # state. Use a separate client for explicit fixture setup.
    runtime = request.getfixturevalue("task_runtime_url")
    engine = request.getfixturevalue("pg_engine")
    preview = create_hosted_app(
        runtime, workspace_ui=True, preview_origin="http://testserver", workspace_assets=tmp_path
    )
    with TestClient(preview) as reader, TestClient(create_hosted_app(engine.url, workspace_ui=True)) as writer:
        yield reader, writer


def test_roster_counts_follow_saved_widgets_without_more_selects_per_board(roster_clients):
    reader, writer = roster_clients
    first = reader.get("/api/dashboards")
    if reader is writer:
        assert first.is_success, first.text
        assert first.headers[ADD_HEADER] == "false"
        assert [row["name"] for row in first.json()] == NAMES
    else:
        assert first.status_code == 503  # Full Preview requires provisioning, not lazy seeding.
        assert reader.get("/api/dashboards").status_code == 503
        restored = writer.post("/api/dashboards/starters", json={"action": "restore"})
        assert restored.is_success, restored.text
        assert [row["name"] for row in restored.json()["dashboards"]] == NAMES
        assert reader.get("/api/dashboards").json() == restored.json()["dashboards"]

    def read_roster():
        statements = []

        def observe(_conn, _cursor, statement, _params, _context, _executemany):
            statements.append(statement)

        event.listen(Engine, "before_cursor_execute", observe)
        try:
            response = reader.get("/api/dashboards")
        finally:
            event.remove(Engine, "before_cursor_execute", observe)
        assert response.is_success, response.text
        assert response.headers[ADD_HEADER] == "false"
        assert all(sql.lstrip().upper().startswith("SELECT ") for sql in statements), statements
        return response.json(), statements

    starters, small = read_roster()
    ids = []
    for i in range(32):
        created = writer.post("/api/dashboards", json={"name": f"Fixture board {i}"})
        assert created.status_code == 201, created.text
        ids.append(created.json()["id"])
    spec = {"mode": "structured", "query": {"source": "tasks", "measure": "task_count"}}
    saved_widgets = []
    for board_id, count in [(ids[-1], 3), (ids[0], 1)]:
        for i in range(count):
            widget = writer.post(f"/api/dashboards/{board_id}/widgets", json={"title": f"Count {i}", "spec": spec})
            assert widget.status_code == 201, widget.text
            saved_widgets.append(widget.json())
    order = [*reversed(ids), *(row["id"] for row in starters)]
    ordered = writer.post("/api/dashboards/reorder", json={"dashboard_ids": order})
    assert ordered.is_success, ordered.text
    # Two positions can tie after an ordinary position edit. The older board still comes first.
    moved = writer.put(f"/api/dashboards/{ids[-2]}", json={"position": 0})
    assert moved.is_success, moved.text
    expected_order = [order[1], order[0], *order[2:]]
    large_roster, large = read_roster()
    assert [row["id"] for row in large_roster] == expected_order
    assert [row["widget_count"] for row in large_roster[:32]] == [0, 3, *([0] * 29), 1]
    assert [row["widget_count"] for row in large_roster[32:]] == [row["widget_count"] for row in starters]

    removed = saved_widgets[0]
    assert writer.delete(f"/api/dashboards/{removed['dashboard_id']}/widgets/{removed['id']}").status_code == 204
    after, _ = read_roster()
    assert after[1]["widget_count"] == 2
    assert after[2:] == large_roster[2:]
    assert len(large) == len(small) <= 3, f"roster SELECTs grew: {len(small)} to {len(large)}"


def test_delete_before_first_view_does_not_trigger_starters(workspace):
    connect, _ = workspace
    with connect() as client:
        created = client.post("/api/dashboards", json={"name": "First custom dashboard"}).json()
        assert client.delete(f"/api/dashboards/{created['id']}").status_code == 204
        assert client.get("/api/dashboards").json() == []


def test_sqlite_downgrade_refuses_to_forget_deleted_starters(tmp_path):
    path = tmp_path / "workspace.db"
    engine = sqlite_database(path)
    try:
        with daemon_client(engine) as client:
            for row in client.get("/api/dashboards").json():
                assert client.delete(f"/api/dashboards/{row['id']}").status_code == 204
            with pytest.raises(RuntimeError, match="lose starter installation history"):
                command.downgrade(sqlite_config(path), "0034_local_all_day_events")
            assert client.get("/api/dashboards").json() == []
    finally:
        engine.dispose()


def add_evidence(engine):
    """Two overlapping assigned intervals, one unassigned, plus legacy and original/current plan evidence."""
    today = datetime.now(UTC).replace(tzinfo=None, hour=0, minute=0, second=0, microsecond=0)
    historical = today - timedelta(days=1)
    start = historical.replace(hour=9)
    with Session(engine) as db:
        task = Task(title="Fictional shoreline survey", estimated_minutes=0)
        habit = Habit(name="Sketch a shell")
        db.add_all([task, habit])
        db.flush()
        for offset, duration, assigned, kind in (
            (0, 60, True, "recorded_work"),
            (30, 60, True, "recorded_work"),
            (180, 15, False, "recorded_work"),
            (300, 30, True, "legacy_uncertain"),
        ):
            db.add(
                StoredSession(
                    task_id=task.id if assigned else None,
                    start_time=start + timedelta(minutes=offset),
                    end_time=start + timedelta(minutes=offset + duration),
                    duration_seconds=duration * 60,
                    tags="#coast,#survey" if assigned else "",
                    kind=kind,
                    provenance="manual" if kind == "recorded_work" else None,
                )
            )
        db.add(
            ScheduledSession(
                task_id=task.id,
                start_time=start,
                end_time=start + timedelta(minutes=60),
                original_start=start,
                original_end=start + timedelta(minutes=60),
            )
        )
        db.add(HabitLog(habit_id=habit.id, date_str=historical.date().isoformat()))
        db.add(DayReview(date_str=historical.date().isoformat(), rating=4))
        db.commit()


def test_all_starter_queries_run_on_populated_workspace(workspace):
    connect, engine = workspace
    add_evidence(engine)
    with connect() as client:
        results = {}
        for board in client.get("/api/dashboards").json():
            data = client.post(f"/api/dashboards/{board['id']}/data", json={"timezone": "UTC"}).json()
            assert data["errors"] == {}
            assert len(data["results"]) == board["widget_count"] > 0
            results.update((widget["seed_key"], data["results"][widget["id"]]) for widget in data["widgets"])
    assert results["elapsed_daily"]["total"] == 1.75
    assert results["top_recorded_tasks"]["total"] == 1.5
    assert results["recorded_tags"]["meta"]["totals_overlap"] is True
    assert results["unassigned_recorded"]["total"] == 0.25
    assert results["inside_schedule"]["total"] == 1
    assert results["outside_schedule"]["total"] == 0.5
    assert results["habit_week"]["rows"][0]["value"] == 100
    assert results["day_rating"]["rows"][0]["value"] == 4
    assert results["ended_daily_comparison"]["comparison"]["alignment"] == "positional"


@pytest.mark.parametrize("existing_boards", [False, True])
@pytest.mark.parametrize("backend", ["sqlite", "postgres"])
def test_forward_upgrade_is_opt_in_and_keeps_saved_overview(backend, existing_boards, request, tmp_path):
    if backend == "postgres":
        engine = request.getfixturevalue("pg_engine")
        cfg = Config()
        cfg.set_main_option("script_location", str(Path(hosted_migrate.__file__).with_name("hosted_migrations")))
        with engine.begin() as conn:
            cfg.attributes["connection"] = conn
            command.upgrade(cfg, "0007_task_launcher_161")

        def connect():
            return TestClient(create_hosted_app(engine.url, workspace_ui=True))
    else:
        original = tmp_path / "before.db"
        engine = sqlite_database(original, "0034_local_all_day_events")
    if existing_boards:
        with Session(engine) as db:
            overview = Dashboard(name="Edited Overview", slug="overview", is_seeded=True, position=5)
            custom = Dashboard(name="Focus & Activity", slug="focus-activity", position=7)
            db.add_all([overview, custom])
            db.flush()
            spec = '{"mode":"structured","query":{"source":"sessions","measure":"session_count"}}'
            db.add(DashboardWidget(dashboard_id=overview.id, title="Existing saved widget", spec_json=spec))
            db.commit()
            saved_ids = [overview.id, custom.id]
    if backend == "postgres":
        hosted_migrate.migrate_hosted(engine.url)
    else:
        engine.dispose()
        target = tmp_path / "copy.db"
        with closing(sqlite3.connect(original)) as source, closing(sqlite3.connect(target)) as copy:
            source.backup(copy)
        engine = sqlite_database(target)
        request.addfinalizer(engine.dispose)

        def connect():
            return daemon_client(engine)

        with closing(sqlite3.connect(original)) as backup:
            assert (
                backup.execute("SELECT version_num FROM alembic_version").fetchone()[0] == "0034_local_all_day_events"
            )
    with connect() as client:
        before = client.get("/api/dashboards")
        assert before.headers[ADD_HEADER] == "true"
        if not existing_boards:
            assert before.json() == []
            assert [
                row["name"]
                for row in client.post("/api/dashboards/starters", json={"action": "restore"}).json()["dashboards"]
            ] == NAMES
            return
        assert [row["id"] for row in before.json()] == saved_ids
        original_detail = client.get(f"/api/dashboards/{saved_ids[0]}").json()
        added = client.post("/api/dashboards/starters", json={"action": "add"}).json()
        assert added["dashboards"][:2] == before.json()
        assert [row["name"] for row in added["dashboards"][2:]] == ["Focus & Activity (starter)", *NAMES[2:]]
        assert client.post("/api/dashboards/starters", json={"action": "add"}).json() == added
        assert client.get(f"/api/dashboards/{saved_ids[0]}").json() == original_detail
        assert client.delete(f"/api/dashboards/{added['dashboards'][2]['id']}").status_code == 204
        assert len(client.post("/api/dashboards/starters", json={"action": "add"}).json()["dashboards"]) == 4
        reset = client.post(f"/api/dashboards/{saved_ids[0]}/reset").json()
        assert reset["name"] == "Edited Overview"
        assert any(widget["seed_key"] == "performed_time_by_day" for widget in reset["widgets"])
