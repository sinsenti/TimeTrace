"""Convergence of the independently qualified hosted slices, without cloud promotion."""

from datetime import date
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from fastapi.testclient import TestClient
from sqlalchemy import inspect, text
from sqlmodel import Session
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted import HOSTED_REVISION, HOSTED_TABLES, HOSTED_VERSION_TABLE
from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import DayReview, Habit, HabitGoalHistory, HabitLog, LocalAllDayEvent, Task
from timetrace.hosted import create_hosted_app


def migration_config():
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "src/timetrace/db/hosted_migrations"))
    return config


@pytest.mark.parametrize(
    "old_revision",
    [
        None,
        "0001_hosted_timer_slice",
        "0002_hosted_workspace_reads",
        "0003_all_day_143",
        "0003_hosted_reviews_148",
        "0003_hosted_habits149",
        "0004_hosted_workspace_merge",
    ],
)
def test_forward_merge_preserves_each_qualified_sibling(pg_engine, old_revision):
    config = migration_config()
    assert ScriptDirectory.from_config(config).get_heads() == [HOSTED_REVISION]
    before = {}
    native_columns = {}
    if old_revision:
        with pg_engine.begin() as conn:
            config.attributes["connection"] = conn
            command.upgrade(config, old_revision)
        with Session(pg_engine) as seed:
            seed.add(Task(title="Preserve integration ancestor"))
            if old_revision == "0003_all_day_143":
                seed.add(LocalAllDayEvent(start_date=date(2090, 5, 4), end_date=date(2090, 5, 5), state="synthetic"))
            if old_revision == "0003_hosted_reviews_148":
                seed.add(DayReview(date_str="2090-05-04", notes="Preserve reflection"))
            if old_revision == "0003_hosted_habits149":
                habit = Habit(name="Preserve habit")
                seed.add(habit)
                seed.flush()
                seed.add(HabitLog(habit_id=habit.id, date_str="2090-05-04", value=1))
                seed.add(HabitGoalHistory(habit_id=habit.id, effective_from="2090-05-04", target_value=1))
            seed.commit()
        with pg_engine.connect() as conn:
            for table in inspect(conn).get_table_names():
                if table != HOSTED_VERSION_TABLE:
                    result = conn.execute(text(f'SELECT * FROM "{table}" ORDER BY id'))
                    native_columns[table] = list(result.keys())
                    before[table] = result.all()
    migrate_hosted(pg_engine.url)
    migrate_hosted(pg_engine.url)
    with pg_engine.connect() as conn:
        assert HOSTED_TABLES <= set(inspect(conn).get_table_names())
        assert conn.scalar(text(f"SELECT version_num FROM {HOSTED_VERSION_TABLE}")) == HOSTED_REVISION
        for table, rows in before.items():
            # An empty v1 status board is intentionally seeded by the frozen workspace migration.
            if table == "taskstatus" and not rows:
                continue
            # New stored launcher caches are derived additions; preserve every
            # ancestor column byte-for-byte, not the old SELECT * tuple width.
            columns = ", ".join(f'"{name}"' for name in native_columns[table])
            assert conn.execute(text(f'SELECT {columns} FROM "{table}" ORDER BY id')).all() == rows
    with TestClient(create_hosted_app(pg_engine.url)) as app:
        assert app.get("/health").status_code == 200
        assert app.get("/timers").json()["timers"] == []


def test_combined_shell_and_writers_remain_local_only(pg_engine, tmp_path, monkeypatch):
    from timetrace.interfaces.api.routers import web

    migrate_hosted(pg_engine.url)
    root = tmp_path / "react-agenda"
    root.mkdir()
    (root / "index.html").write_text("<html><head></head><body></body></html>")
    monkeypatch.setattr(web, "STATIC_DIR", str(tmp_path))
    pages = ["tasks", "calendar", "agenda", "all-day-events", "task-detail", "revision", "habits", "settings"]
    for options in ({}, {"preview_origin": "https://example.test"}):
        with TestClient(create_hosted_app(pg_engine.url, **options)) as default:
            for page in pages:
                assert default.get(f"/{page}-preview").status_code == 404
            for path in (
                "/scheduled-sessions",
                "/all-day-events",
                "/habits",
                "/revision/day-review",
                "/api/task-reviews",
                "/rating-entries",
                "/recorded-work",
                "/recorded-work/preview",
            ):
                assert default.post(path, json={}).status_code in {404, 405}
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        for page in pages:
            response = app.get(f"/{page}-preview")
            assert response.status_code == 200
            assert 'content="hosted-native-plans"' in response.text
            assert 'content="start-pause-resume"' in response.text
        assert app.get("/settings/ai", follow_redirects=False).headers["location"] == "/settings-preview"
        assert app.get("/api/workspace/capabilities").json()["preferences"] is True
        assert app.get("/api/workspace/preferences").json()["revision"] == 1
        for path in (
            "/preferences-preview",
            "/google-calendar/status",
            "/api/ai/status",
            "/statistics-preview",
            "/weekly-preview",
            "/focus-preview",
        ):
            assert app.get(path).status_code == 404
        for path in ("/analytics/sql", "/idle/toggle"):
            assert app.post(path, json={}).status_code == 404
        for path in ("/recorded-work", "/recorded-work/preview"):
            assert app.post(path, json={}).status_code == 422
    with pytest.raises(RuntimeError, match="local qualification"):
        create_hosted_app(pg_engine.url, workspace_ui=True, preview_origin="https://example.test")
