"""Synthetic fixtures for disposable local and dedicated Neon preview databases."""

import argparse
import os
from datetime import UTC, date, datetime, time, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

TASKS = (
    ("outline", "Outline the coastal field guide", "#writing,#field-guide", "high"),
    ("catalog", "Catalog tide-pool observations", "#research,#field-guide", "medium"),
    ("edit", "Edit sample photographs", "#editing,#field-guide", "low"),
)
ESTIMATES = {"outline": 120, "catalog": 90, "edit": 45}
SAMPLE_BOARD = "Fictional field guide"
SAMPLE_WIDGET = {
    "title": "Elapsed work in the last 7 days",
    "width": "full",
    "spec": {
        "mode": "structured",
        "query": {
            "source": "recorded_work",
            "measure": "elapsed_recorded_time",
            "chart": "tile",
            "date_range": {"preset": "last_7_days"},
        },
    },
}


def intervals(day: date, tz: ZoneInfo):
    """Recent work with a cross-midnight overlap, an unassigned entry and separate legacy history."""
    for index in range(14):
        local = day - timedelta(days=index)
        key = TASKS[index % len(TASKS)][0]
        start = datetime.combine(local, time(9, (index % 4) * 10), tz)
        yield key, start, start + timedelta(minutes=30 + 15 * (index % 3)), "recorded_work"
    midnight = datetime.combine(day, time(), tz)
    yield "catalog", midnight - timedelta(minutes=15), midnight + timedelta(minutes=45), "recorded_work"
    yield "edit", midnight + timedelta(minutes=15), midnight + timedelta(minutes=75), "recorded_work"
    unassigned = datetime.combine(day, time(14), tz)
    yield None, unassigned, unassigned + timedelta(minutes=20), "recorded_work"
    legacy = datetime.combine(day, time(11), tz)
    yield "outline", legacy, legacy + timedelta(minutes=25), "legacy_uncertain"


def seed_full_reference(api, day: date, tz: ZoneInfo, today: date):
    """Populate the full SQLite daemon over its public API. The CLI guards the target first."""
    tasks = {}
    for key, title, tags, priority in TASKS:
        tasks[key] = api(
            "/api/tasks", {"title": title, "tags": tags, "priority": priority, "estimated_minutes": ESTIMATES[key]}
        )["id"]
    tomorrow = today + timedelta(days=1)
    api(
        "/api/tasks",
        {
            "title": "Review the field guide notes",
            "parent_id": tasks["outline"],
            "is_recurring": True,
            "recurrence_rule": "daily",
            "recurrence_rrule": "FREQ=DAILY;COUNT=5",
            "recurrence_dtstart": datetime.combine(tomorrow, time(8), tz).isoformat(),
            "recurrence_duration_minutes": 20,
            "recurrence_timezone": tz.key,
        },
    )
    for key, start, end, kind in intervals(day, tz):
        api(
            "/recorded-work" if kind == "recorded_work" else "/sessions",
            {
                "task_id": tasks[key] if key else None,
                "start_time": start.isoformat(),
                "end_time": end.isoformat(),
                "notes": "Fictional field guide work.",
                "tags": next((tags for task_key, _, tags, _ in TASKS if task_key == key), ""),
            },
        )
    planned = datetime.combine(tomorrow, time(13), tz)
    plan = api(
        "/scheduled-sessions",
        {
            "task_id": tasks["outline"],
            "title": "Draft the illustrated chapter",
            "start_time": planned.isoformat(),
            "end_time": (planned + timedelta(hours=1)).isoformat(),
        },
    )
    api(
        f"/scheduled-sessions/{plan['id']}",
        {
            "start_time": (planned + timedelta(minutes=30)).isoformat(),
            "end_time": (planned + timedelta(minutes=90)).isoformat(),
            "expected_revision": plan["revision"],
        },
        method="PUT",
    )
    api(
        "/all-day-events",
        {
            "title": "Fictional coastal survey",
            "start_date": tomorrow.isoformat(),
            "end_date": (tomorrow + timedelta(days=2)).isoformat(),
        },
    )
    for spec in (
        {"owner_kind": "global", "cadence": "day", "target_seconds": 3600},
        {"owner_kind": "task", "task_id": tasks["catalog"], "cadence": "total", "target_seconds": 10800},
        {
            "owner_kind": "task",
            "task_id": tasks["edit"],
            "cadence": "week",
            "direction": "at_most",
            "target_seconds": 7200,
        },
    ):
        api("/goals", {"operation_id": str(uuid4()), **spec})
    walking = api("/habits", {"name": "Take a coastal walk"})["id"]
    sketching = api("/habits", {"name": "Sketch species", "habit_type": "numeric", "target_value": 3})["id"]
    for index in range(7):
        day_str = (day - timedelta(days=index)).isoformat()
        api(f"/habits/{walking}/log", {"date_str": day_str, "status": "skipped" if index == 1 else "completed"})
        api(f"/habits/{sketching}/log", {"date_str": day_str, "set_value": index % 4})
        if index % 2 == 0:
            api(
                "/revision/day-review",
                {
                    "date_str": day_str,
                    "rating": 3 + index % 3,
                    "highlights": "Organized the fictional field notes.",
                    "friction": "Sample photographs needed labels.",
                },
            )
    api(
        "/api/task-reviews",
        {
            "task_id": tasks["catalog"],
            "difficulty": 4,
            "what_went_well": "Cataloged the example observations.",
            "key_takeaways": "Keep the captions close to the notes.",
        },
    )
    rating = api("/rating-definitions", {"name": "Field guide clarity", "target_type": "day", "max_score": 5})["id"]
    api(
        "/rating-entries",
        {
            "rating_definition_id": rating,
            "target_type": "day",
            "target_id": day.isoformat(),
            "score": 4,
        },
    )
    api("/api/dashboards/starters", {"action": "restore"})
    dashboard = api("/api/dashboards", {"name": SAMPLE_BOARD})["id"]
    api(f"/api/dashboards/{dashboard}/widgets", SAMPLE_WIDGET)
    api("/timers", {"task_id": tasks["outline"], "operation_id": str(uuid4())})
    timer = api("/timers", {"task_id": tasks["edit"], "operation_id": str(uuid4())})["timer"]
    api(f"/timers/{timer['id']}/pause", {"operation_id": str(uuid4()), "expected_revision": timer["revision"]})


def seed_disposable_postgres(raw_url: str, day: date, tz: ZoneInfo):
    """Insert the supported shared fixture once, in a single transaction on the scratch database."""
    from sqlalchemy.engine import make_url

    url = make_url(raw_url)
    if (
        (url.drivername, url.host, url.database, url.username)
        != ("postgresql+psycopg", "127.0.0.1", "tt_spike", "tt_test")
        or not url.port
        or url.query
    ):
        raise ValueError("Seed only the dedicated loopback Docker database (tt_test / tt_spike).")

    return _seed_postgres(url, day, tz)


def _seed_postgres(url, day: date, tz: ZoneInfo):
    from sqlmodel import Session, select, text

    from timetrace.db.hosted import hosted_engine, require_hosted_schema
    from timetrace.db.models import (
        Dashboard,
        DashboardStarterState,
        DashboardWidget,
        DayReview,
        Habit,
        HabitLog,
        MutationOperation,
        ScheduledSession,
        Task,
    )
    from timetrace.db.models import Session as RecordedSession
    from timetrace.db.postgres_timer_store import PostgresTimerStore
    from timetrace.interfaces.api.schemas import StructuredWidgetSpec
    from timetrace.services import DashboardService

    engine = hosted_engine(url)
    try:
        require_hosted_schema(engine)
        with Session(engine) as db, db.begin():
            db.execute(text("SET LOCAL statement_timeout = '10s'"))
            store = PostgresTimerStore(db)
            store.reserve()
            starter_state = db.get(DashboardStarterState, 1)
            if (
                store.read()["revision"]
                or (starter_state and starter_state.installed)
                or any(
                    db.exec(select(model.id).limit(1)).first() is not None
                    for model in (
                        Task,
                        RecordedSession,
                        ScheduledSession,
                        MutationOperation,
                        Dashboard,
                        Habit,
                        DayReview,
                    )
                )
            ):
                raise ValueError("Seed only a fresh hosted schema; existing rows were not changed.")
            DashboardService(db).stage_starter_installation(restore=True)
            tasks = {}
            for key, title, tags, priority in TASKS:
                task = Task(title=title, tags=tags, priority=priority, estimated_minutes=ESTIMATES[key])
                db.add(task)
                tasks[key] = task
            db.flush()
            count = 0
            for key, start, end, kind in intervals(day, tz):
                db.add(
                    RecordedSession(
                        task_id=tasks[key].id if key else None,
                        tags=tasks[key].tags if key else "",
                        start_time=start.astimezone(UTC).replace(tzinfo=None),
                        end_time=end.astimezone(UTC).replace(tzinfo=None),
                        duration_seconds=int((end - start).total_seconds()),
                        notes="Fictional field guide work.",
                        kind=kind,
                        provenance="manual" if kind == "recorded_work" else None,
                    )
                )
                count += 1
            plan_start = datetime.combine(day, time(9), tz).astimezone(UTC).replace(tzinfo=None)
            plan_end = plan_start + timedelta(minutes=45)
            db.add(
                ScheduledSession(
                    task_id=tasks["outline"].id,
                    title="Draft the illustrated chapter",
                    start_time=plan_start,
                    end_time=plan_end,
                    original_start=plan_start,
                    original_end=plan_end,
                )
            )
            habits = [Habit(name="Take a coastal walk"), Habit(name="Sketch a shell")]
            db.add_all(habits)
            db.flush()
            for index in range(7):
                day_str = (day - timedelta(days=index)).isoformat()
                for habit in habits:
                    db.add(
                        HabitLog(habit_id=habit.id, date_str=day_str, status="skipped" if index == 1 else "completed")
                    )
                if index % 2 == 0:
                    db.add(
                        DayReview(date_str=day_str, rating=3 + index % 3, highlights="Organized fictional field notes.")
                    )
            dashboard = Dashboard(name=SAMPLE_BOARD, slug="fictional-field-guide", position=4)
            db.add(dashboard)
            db.flush()
            db.add(
                DashboardWidget(
                    dashboard_id=dashboard.id,
                    title=SAMPLE_WIDGET["title"],
                    width=SAMPLE_WIDGET["width"],
                    position=0,
                    spec_json=StructuredWidgetSpec.model_validate(SAMPLE_WIDGET["spec"]).model_dump_json(),
                )
            )
    finally:
        engine.dispose()
    return len(tasks), count


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--day", type=date.fromisoformat)
    parser.add_argument("--timezone", type=ZoneInfo, default=ZoneInfo("UTC"))
    parser.add_argument("--neon-preview-endpoint", help="Manually verify and supply the dedicated direct Neon hostname")
    args = parser.parse_args()
    today = datetime.now(args.timezone).date()
    day = args.day or today - timedelta(days=1)
    if day >= today:
        parser.error("--day must be historical.")
    from sqlalchemy.exc import SQLAlchemyError

    from timetrace.db.hosted import neon_preview_direct_url

    try:
        if args.neon_preview_endpoint:
            url = neon_preview_direct_url(os.getenv("TIMETRACE_HOSTED_MIGRATION_URL", ""), args.neon_preview_endpoint)
            tasks, entries = _seed_postgres(url, day, args.timezone)
        else:
            url = os.getenv("TIMETRACE_SPIKE_POSTGRES_URL")
            if not url:
                parser.error("Set TIMETRACE_SPIKE_POSTGRES_URL to the disposable loopback database.")
            tasks, entries = seed_disposable_postgres(url, day, args.timezone)
    except RuntimeError, ValueError, SQLAlchemyError:
        parser.error("Use a freshly migrated disposable PostgreSQL database and valid settings.")
    print(f"Seeded {tasks} fictional tasks and {entries} history entries through {day}.")
    print("Seeded fictional plan, habit and review evidence, four starter dashboards and the field guide dashboard.")


if __name__ == "__main__":
    main()
