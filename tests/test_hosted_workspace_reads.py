"""Exercise the shared React API contracts on disposable PostgreSQL and SQLite."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlmodel import Session, select, text
from test_postgres_spike import app_client
from test_postgres_spike import pg_engine as pg_engine

import timetrace.db.hosted as hosted_db
from timetrace.core.recurrence import format_occurrence_id
from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import RatingDefinition, RatingEntry, RecurrenceException, ScheduledSession, Task, TaskReview
from timetrace.db.models import Session as Work
from timetrace.hosted import create_hosted_app


def add_workspace_fixture(db, values):
    task, child = values["task"], values["child"]
    start, past = values["start"], values["past"]
    db.add(
        Task(
            id=task,
            title="Observe coast",
            estimated_minutes=60,
            tags="fieldwork",
            is_recurring=True,
            recurrence_rrule="FREQ=DAILY",
            recurrence_dtstart=start,
            recurrence_duration_minutes=30,
            recurrence_timezone="UTC",
            created_at=past,
        )
    )
    db.flush()
    db.add(Task(id=child, parent_id=task, title="Photograph samples", created_at=past))
    db.add(
        ScheduledSession(
            id=values["plan"],
            task_id=task,
            title="Moved coastal plan",
            original_start=start,
            original_end=start + timedelta(minutes=30),
            start_time=start + timedelta(hours=2),
            end_time=start + timedelta(hours=2, minutes=30, microseconds=750_000),
        )
    )
    db.flush()
    db.add(
        RecurrenceException(task_id=task, occurrence_start=start, kind="override", scheduled_session_id=values["plan"])
    )
    db.add(RecurrenceException(task_id=task, occurrence_start=start + timedelta(days=1), kind="skip"))
    db.add(
        Work(
            id=values["work"],
            task_id=task,
            start_time=past,
            end_time=past + timedelta(minutes=20),
            duration_seconds=1200,
            kind="recorded_work",
            provenance="manual",
        )
    )
    db.add(TaskReview(id=values["review"], task_id=task, what_went_well="Synthetic review", created_at=past))
    db.add(RatingDefinition(id=values["definition"], name="Clarity", target_type="task", created_at=past))
    db.flush()
    db.add(
        RatingEntry(
            id=values["rating"],
            rating_definition_id=values["definition"],
            target_type="task",
            target_id=task,
            score=4,
            created_at=past,
        )
    )
    db.commit()


def test_workspace_reads_match_sqlite_without_materializing_postgres_occurrences(pg_engine, db):
    from uuid_utils import uuid7

    migrate_hosted(pg_engine.url)
    start = datetime.now(UTC).replace(tzinfo=None, minute=0, second=0, microsecond=0) + timedelta(days=2)
    past = start - timedelta(days=4)
    fixture = {name: str(uuid7()) for name in ("task", "child", "plan", "work", "review", "definition", "rating")}
    fixture.update(start=start, past=past)
    with Session(pg_engine) as pg_db:
        add_workspace_fixture(pg_db, fixture)
    add_workspace_fixture(db, fixture)
    task = fixture["task"]
    moved = format_occurrence_id(task, start)
    skipped = format_occurrence_id(task, start + timedelta(days=1))
    projected = format_occurrence_id(task, start + timedelta(days=2))
    paths = [
        "/api/tasks?status=all&sort=title",
        f"/api/tasks/{task}",
        f"/api/tasks/{task}/stats",
        f"/api/tasks/{task}/tree",
        "/rating-definitions?target_type=task",
        f"/scheduled-sessions/{fixture['plan']}",
        f"/agenda/occurrences/{moved}",
        f"/agenda/occurrences/{projected}",
    ]
    params = {
        "start": past.isoformat() + "Z",
        "end": (start + timedelta(days=3)).isoformat() + "Z",
        "include_task_titles": "true",
        "legacy_cohort": "start",
    }
    with app_client(db.get_bind()) as local, TestClient(create_hosted_app(pg_engine.url)) as app:
        for path in paths:
            actual, expected = app.get(path), local.get(path)
            assert actual.status_code == expected.status_code == 200, (path, actual.text, expected.text)
            assert actual.json() == expected.json(), path
        actual, expected = app.get("/agenda", params=params), local.get("/agenda", params=params)
        assert actual.status_code == expected.status_code == 200, actual.text
        actual, expected = actual.json(), expected.json()
        for key in ("items", "task_titles"):
            assert actual[key] == expected[key]
        items = {row["id"]: row for row in actual["items"]}
        assert set(items) == {fixture["plan"], fixture["work"], projected}
        assert items[fixture["plan"]]["series_task_id"] == task
        assert items[fixture["work"]]["kind"] == "recorded_work"
        assert app.get(f"/agenda/occurrences/{skipped}").status_code == 404
        assert app.get("/scheduled-sessions/gplan:not-a-native-plan").status_code == 404
        assert app.post("/scheduled-sessions", json={}).status_code == 404
        assert app.put(f"/api/tasks/{task}", json={"title": "not saved"}).status_code == 405
        statuses = app.get("/api/tasks/statuses").json()
        assert [row["name"] for row in statuses] == ["To Do", "Ongoing", "Scheduled", "Done", "Backlog"]
    with Session(pg_engine) as pg_db:
        assert len(pg_db.exec(select(RecurrenceException)).all()) == 2
        assert len(pg_db.exec(select(ScheduledSession)).all()) == 1


def test_workspace_upgrade_preserves_existing_v1_rows_and_custom_statuses(pg_engine):
    from uuid_utils import uuid7

    cfg = Config()
    cfg.set_main_option("script_location", str(Path(hosted_db.__file__).with_name("hosted_migrations")))
    with pg_engine.begin() as conn:
        cfg.attributes["connection"] = conn
        command.upgrade(cfg, "0001_hosted_timer_slice")
        conn.execute(
            text("""INSERT INTO taskstatus
            VALUES (:id, 'My custom status', false, false, false, '#222222', 0, timestamp '2090-01-01')"""),
            {"id": str(uuid7())},
        )
    task_id = str(uuid7())
    with Session(pg_engine) as session:
        session.add(Task(id=task_id, title="Preserve v1 task"))
        session.commit()
    with (
        pytest.raises(RuntimeError, match="Apply the hosted PostgreSQL migrations"),
        TestClient(create_hosted_app(pg_engine.url)),
    ):
        pytest.fail("v2 app started against v1 schema")
    migrate_hosted(pg_engine.url)
    migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url)) as app:
        assert app.get(f"/api/tasks/{task_id}").json()["title"] == "Preserve v1 task"
        assert [row["name"] for row in app.get("/api/tasks/statuses").json()] == ["My custom status"]
