"""Calendar compatibility rows agree across the legacy SQLite and hosted PostgreSQL APIs."""

from datetime import datetime, timedelta

from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.core.recurrence import format_occurrence_id
from timetrace.db.models import RecurrenceException, ScheduledSession, Task
from timetrace.db.models import Session as SavedSession
from timetrace.hosted import create_hosted_app

# Sunday-to-Sunday in America/New_York, across the spring-forward transition.
WINDOW = {"start": "2090-03-12T05:00:00Z", "end": "2090-03-19T04:00:00Z"}
TOTALS_PATH = "/calendar/compatibility-rows"
ROW_FIELDS = {"id", "task_id", "start_time", "duration_seconds", "tags"}


def at(value):
    return datetime.fromisoformat(value)


def seed_totals(engine):
    def row(id, start, duration, *, task=None, tags="", work=False):
        start = at(start)
        return SavedSession(
            id=id,
            task_id=task.id if task else None,
            start_time=start,
            end_time=start + timedelta(seconds=duration),
            duration_seconds=duration,
            tags=tags,
            notes="Not part of the Totals read",
            kind="recorded_work" if work else "legacy_uncertain",
            provenance="manual" if work else None,
        )

    with Session(engine) as db:
        work = Task(id="00000000-0000-7000-8000-000000000001", title="Synthetic coastline")
        series = Task(
            id="00000000-0000-7000-8000-000000000002",
            title="Synthetic survey",
            is_recurring=True,
            recurrence_rrule="FREQ=DAILY;COUNT=3",
            recurrence_dtstart=at("2090-03-13T16:00"),
            recurrence_duration_minutes=90,
            recurrence_timezone="America/New_York",
            tags="#Survey",
        )
        db.add_all([work, series])
        db.flush()
        plan_start, plan_end = at("2090-03-16T16:00"), at("2090-03-16T18:00")
        moved = ScheduledSession(
            title="Moved native projection",
            task_id=series.id,
            tags="#PlanOnly",
            original_start=at("2090-03-15T16:00"),
            original_end=at("2090-03-15T17:30"),
            start_time=plan_start,
            end_time=plan_end,
        )
        standalone = ScheduledSession(
            title="Standalone native plan",
            tags="#PlanOnly",
            original_start=plan_start,
            original_end=plan_end,
            start_time=plan_start,
            end_time=plan_end,
        )
        db.add_all([moved, standalone])
        db.flush()
        db.add_all(
            [
                RecurrenceException(task_id=series.id, occurrence_start=at("2090-03-14T16:00"), kind="skip"),
                RecurrenceException(
                    task_id=series.id,
                    occurrence_start=at("2090-03-15T16:00"),
                    kind="override",
                    scheduled_session_id=moved.id,
                ),
                row("00000000-0000-7000-8000-000000000003", "2090-03-12T04:30", 5400, tags="#Outside"),
                row(
                    "00000000-0000-7000-8000-000000000004",
                    "2090-03-12T05:00",
                    3600,
                    task=work,
                    tags="#Coast #Shared",
                    work=True,
                ),
                row("00000000-0000-7000-8000-000000000005", "2090-03-12T05:30", 1800),
                row("00000000-0000-7000-8000-000000000006", "2090-03-19T03:30", 7200, tags="#Shared"),
                row("00000000-0000-7000-8000-000000000007", "2090-03-19T04:00", 3600, tags="#Outside"),
            ]
        )
        db.commit()
        return work.id, format_occurrence_id(series.id, at("2090-03-13T16:00"))


def test_calendar_totals_read_is_legacy_start_cohort(db, client, plan_runtime_url, pg_engine):
    _, occurrence_id = seed_totals(db.get_bind())
    seed_totals(pg_engine)
    legacy = client.get("/sessions", params=WINDOW)
    assert legacy.status_code == 200, legacy.text
    with TestClient(create_hosted_app(plan_runtime_url, workspace_ui=True)) as hosted:
        result = hosted.get(TOTALS_PATH, params=WINDOW)
        assert result.status_code == 200, result.text
        assert result.headers["cache-control"] == "no-store"
        rows = result.json()
        expected = [{field: row[field] for field in ROW_FIELDS} for row in legacy.json()]
        # Pydantic may emit Z instead of +00:00; compare the same exact UTC instants.
        for cohort in (rows, expected):
            for row in cohort:
                row["start_time"] = at(row["start_time"])
        assert rows == expected
        assert {row["id"]: row["duration_seconds"] for row in rows} == {
            "00000000-0000-7000-8000-000000000004": 3600,
            "00000000-0000-7000-8000-000000000005": 1800,
            occurrence_id: 5400,
            "00000000-0000-7000-8000-000000000006": 7200,
        }
        assert hosted.get("/sessions", params=WINDOW).status_code == 404
        assert hosted.post("/sessions", json={}).status_code == 404
        assert hosted.post(TOTALS_PATH, json={}).status_code == 405


def test_calendar_totals_requires_ordered_bounded_window(plan_runtime_url):
    with TestClient(create_hosted_app(plan_runtime_url, workspace_ui=True)) as hosted:
        assert hosted.get(TOTALS_PATH, params={"start": WINDOW["start"]}).status_code == 422
        assert hosted.get(TOTALS_PATH, params={"end": WINDOW["end"]}).status_code == 422
        assert hosted.get(TOTALS_PATH, params={"start": WINDOW["end"], "end": WINDOW["start"]}).status_code == 400
        assert hosted.get(TOTALS_PATH, params={**WINDOW, "end": "2092-01-01T00:00Z"}).status_code == 400
    # The smaller existing v1 hosted slice does not gain a Calendar route.
    with TestClient(create_hosted_app(plan_runtime_url)) as v1:
        assert v1.get(TOTALS_PATH, params=WINDOW).status_code == 404
