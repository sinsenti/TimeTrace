"""Weekly evidence and existing Calendar Markdown at the hosted public HTTP seam."""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_hosted_recurring_plans import recurring_runtime_url as recurring_runtime_url
from test_hosted_reviews_148 import review_runtime_url as review_runtime_url
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import GoalReportingContext, ScheduledSession, Task
from timetrace.db.models import Session as Work
from timetrace.hosted import create_hosted_app


@pytest.fixture
def weekly_fixture(pg_engine, review_runtime_url):
    with Session(pg_engine) as db:
        db.add_all(
            [
                GoalReportingContext(
                    revision=1,
                    timezone="America/New_York",
                    first_day_of_week=0,
                    effective_at="1999-01-03T05:00:00+00:00",
                    effective_day_start="1999-01-03",
                    effective_week_start="1999-01-03",
                ),
                GoalReportingContext(
                    revision=2,
                    timezone="America/Los_Angeles",
                    first_day_of_week=1,
                    effective_at="2020-01-06T08:00:00+00:00",
                    effective_day_start="2020-01-06",
                    effective_week_start="2020-01-06",
                ),
            ]
        )
        task = Task(title="Weekly field evidence", estimated_minutes=60)
        db.add(task)
        db.flush()
        for start, end, task_id in [
            ("2000-04-02T05:00", "2000-04-02T07:00", None),
            ("2000-04-02T06:00", "2000-04-02T08:00", task.id),
            ("2000-04-09T04:00", "2000-04-09T05:00", None),
        ]:
            db.add(
                Work(
                    kind="recorded_work",
                    provenance="manual",
                    task_id=task_id,
                    start_time=datetime.fromisoformat(start),
                    end_time=datetime.fromisoformat(end),
                    duration_seconds=(datetime.fromisoformat(end) - datetime.fromisoformat(start)).total_seconds(),
                    notes="Exact saved evidence",
                )
            )
        db.add(
            ScheduledSession(
                task_id=task.id,
                original_start=datetime(2000, 4, 2, 9),
                original_end=datetime(2000, 4, 2, 10),
                start_time=datetime(2000, 4, 2, 10),
                end_time=datetime(2000, 4, 2, 11),
            )
        )
        db.commit()
        return review_runtime_url, task.id


def test_exact_dst_week_and_saved_review_survive_replacement(weekly_fixture):
    url, task_id = weekly_fixture
    params = {"week_start": "2000-04-03", "timezone": "America/New_York", "first_day_of_week": 0, "context_revision": 1}
    for replacement in (False, True):
        with TestClient(create_hosted_app(url, workspace_ui=True)) as app:
            response = app.get("/weekly-review", params=params)
            assert response.status_code == 200, response.text
            week = response.json()
            assert (week["week_start"], week["week_end"]) == ("2000-04-02", "2000-04-08")
            assert [
                week[key]["total"]
                for key in (
                    "summed_recorded_work",
                    "elapsed_recorded_time",
                    "recorded_task_time",
                    "taskless_summed_recorded_work",
                )
            ] == [4, 3, 2, 2]
            assert week["daily"]["meta"]["range_end_utc"].startswith("2000-04-09T04:00:00")
            assert week["context_revision"] == 1
            unavailable = app.get("/weekly-review", params={**params, "context_revision": 2}).json()
            assert unavailable["available"] is False
            assert unavailable["summed_recorded_work"]["total"] is None
            assert week["daily"]["meta"]["truncated"] is False
            assert len(week["plans"]) == 1
            assert week["plans"][0]["original_start"].startswith("2000-04-02T09:00")
            if not replacement:
                saved = app.post("/api/task-reviews", json={"task_id": task_id, "what_went_well": "Kept evidence"})
                assert saved.status_code == 201, saved.text
            assert app.get(f"/api/task-reviews/{task_id}").json()["what_went_well"] == "Kept evidence"
            exported = app.get(
                "/api/agenda/export",
                params={"mode": "all_date_range", "start_date": "2000-04-02", "end_date": "2000-04-02"},
            )
            assert exported.status_code == 200, exported.text
            assert "Sessions Log (2 entries)" in exported.text
            assert exported.text.count("Exact saved evidence") == 2
            assert "2000-04-09" not in exported.text
            agenda = app.get("/api/agenda/export", params={"mode": "sessions"})
            assert agenda.status_code == 200, agenda.text
            assert "text/markdown" in agenda.headers["content-type"]


def test_weekly_and_export_remain_absent_from_api_only(review_runtime_url):
    with TestClient(create_hosted_app(review_runtime_url)) as app:
        for path in ("/weekly-review", "/weekly-review-preview", "/api/agenda/export"):
            assert app.get(path).status_code == 404


def test_large_saved_cohort_is_not_false_truncation(weekly_fixture, pg_engine):
    url, task_id = weekly_fixture
    with Session(pg_engine) as db:
        db.add_all(
            [
                Work(
                    kind="recorded_work",
                    provenance="manual",
                    task_id=task_id,
                    start_time=datetime(2000, 4, 3, 12),
                    end_time=datetime(2000, 4, 3, 13),
                    duration_seconds=3600,
                )
                for _ in range(201)
            ]
        )
        db.commit()
    with TestClient(create_hosted_app(url, workspace_ui=True)) as app:
        response = app.get(
            "/weekly-review",
            params={"week_start": "2000-04-02", "timezone": "America/New_York", "first_day_of_week": 0},
        )
        assert response.status_code == 200, response.text
        week = response.json()
        assert week["summed_recorded_work"]["total"] == 205
        assert week["elapsed_recorded_time"]["total"] == 4
        assert week["recorded_task_time"]["total"] == 3
        assert week["daily"]["row_count"] == 2
        assert week["tasks"]["row_count"] == 1
        assert all(week[key]["meta"]["truncated"] is False for key in ("daily", "tasks", "summed_recorded_work"))


def test_projected_agenda_is_read_only_and_discloses_display_limit(review_runtime_url, pg_engine):
    from datetime import UTC, timedelta

    start = datetime.now(UTC).replace(tzinfo=None, microsecond=0) + timedelta(days=3)
    with Session(pg_engine) as db:
        task = Task(
            title="Projected field round",
            is_recurring=True,
            recurrence_rule="daily",
            recurrence_rrule="FREQ=DAILY;COUNT=20",
            recurrence_dtstart=start,
            recurrence_timezone="UTC",
            recurrence_duration_minutes=30,
        )
        db.add(task)
        db.commit()
    with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as app:
        params = {"start": start.isoformat() + "Z", "end": (start + timedelta(days=21)).isoformat() + "Z"}
        before = app.get("/agenda", params=params).json()["items"]
        assert len(before) == 20
        assert all(row["is_virtual"] for row in before)
        response = app.get("/api/agenda/export?mode=sessions")
        assert response.status_code == 200, response.text
        assert response.text.count("PROJECTED OCCURRENCE") == 15
        assert "Showing 15 of 20 upcoming entries" in response.text
        assert app.get("/agenda", params=params).json()["items"] == before


def test_sessions_markdown_freezes_evidence_before_concurrent_rename_and_correction(
    review_runtime_url, pg_engine, monkeypatch
):
    """Instrument only the DB boundary: a real writer commits before rendering resumes."""
    import os
    import time
    from concurrent.futures import ThreadPoolExecutor
    from datetime import UTC

    from sqlalchemy import event, update
    from sqlalchemy.engine import Engine
    from sqlalchemy.orm import Session as OrmSession

    from timetrace.services import analytics_service

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2000, 4, 2, 12, 30, tzinfo=UTC)

    monkeypatch.setattr(analytics_service, "datetime", Clock)
    old_zone = os.environ.get("TZ")
    monkeypatch.setenv("TZ", "UTC")
    time.tzset()
    with Session(pg_engine) as db:
        task = Task(title="Captured field title")
        db.add(task)
        db.flush()
        work = Work(
            task_id=task.id,
            kind="recorded_work",
            provenance="manual",
            start_time=datetime(2000, 4, 2, 12),
            end_time=datetime(2000, 4, 2, 13),
            duration_seconds=3600,
            notes="Captured interval",
        )
        db.add(work)
        db.commit()
        task_id, work_id = task.id, work.id
    after_capture = False
    post_capture_selects = []

    def rename_and_correct():
        with Session(pg_engine) as writer:
            writer.exec(update(Task).where(Task.id == task_id).values(title="Later field title"))
            writer.exec(
                update(Work)
                .where(Work.id == work_id)
                .values(
                    start_time=datetime(2000, 4, 2, 14),
                    end_time=datetime(2000, 4, 2, 15),
                    notes="Later interval",
                    revision=2,
                )
            )
            writer.commit()

    def runtime(bind):
        return bind.engine.url.username == review_runtime_url.username

    with ThreadPoolExecutor(max_workers=1) as pool:

        def evidence_captured(session):
            nonlocal after_capture
            if runtime(session.get_bind()) and not after_capture:
                after_capture = True
                pool.submit(rename_and_correct).result(timeout=10)

        def query_after_capture(conn, cursor, statement, parameters, context, executemany):
            if after_capture and runtime(conn) and statement.lstrip().upper().startswith("SELECT"):
                post_capture_selects.append(statement)

        event.listen(OrmSession, "after_commit", evidence_captured)
        event.listen(Engine, "before_cursor_execute", query_after_capture)
        try:
            with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as app:
                response = app.get("/api/agenda/export?mode=sessions")
        finally:
            event.remove(OrmSession, "after_commit", evidence_captured)
            event.remove(Engine, "before_cursor_execute", query_after_capture)
            if old_zone is None:
                os.environ.pop("TZ", None)
            else:
                os.environ["TZ"] = old_zone
            time.tzset()
    assert after_capture, "The writer must really commit between capture and rendering"
    assert response.status_code == 200, response.text
    assert "[12:00 - 13:00] Captured field title (RECORDED WORK)" in response.text
    assert "Later field title" not in response.text
    assert post_capture_selects == [], "Rendering must not reload expired ORM evidence"
    with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as app:
        assert app.get(f"/api/tasks/{task_id}").json()["title"] == "Later field title"
        changed = app.get(f"/recorded-work/{work_id}").json()
        assert changed["notes"] == "Later interval"
        assert changed["start_time"] == "2000-04-02T14:00:00Z"


def test_no_epoch_omitted_week_start_uses_saved_hosted_preferences(review_runtime_url, pg_engine):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.workspace_preferences TO {review_runtime_url.username}")
    with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as app:
        initial = app.get("/api/workspace/preferences").json()
        saved = app.put(
            "/api/workspace/preferences",
            json={
                **initial,
                "preferences": {
                    **initial["preferences"],
                    "firstDayOfWeek": 0,
                    "reportingTimezone": "America/New_York",
                },
            },
        )
        assert saved.status_code == 200, saved.text
        default = app.get("/weekly-review?week_start=2000-04-03")
        assert default.status_code == 200, default.text
        week = default.json()
        assert week["context_revision"] == 0
        assert week["reporting_context"]["first_day_of_week"] == 0
        assert (week["week_start"], week["week_end"]) == ("2000-04-02", "2000-04-08")
        assert week["daily"]["meta"]["timezone"] == "America/New_York"
        assert week["daily"]["meta"]["range_end_utc"].startswith("2000-04-09T04:00:00")
        explicit = app.get("/weekly-review?week_start=2000-04-03&first_day_of_week=1").json()
        assert explicit["week_start"] == "2000-04-03"


def test_mixed_moved_skipped_projected_export_preserves_recorded_evidence(recurring_runtime_url, pg_engine):
    from datetime import UTC, timedelta
    from uuid import uuid4

    start = (datetime.now(UTC) + timedelta(days=3)).replace(hour=9, minute=0, second=0, microsecond=0)
    with Session(pg_engine) as db:
        task = Task(
            title="Mixed field series",
            is_recurring=True,
            recurrence_rrule="FREQ=DAILY;COUNT=4",
            recurrence_dtstart=start.replace(tzinfo=None),
            recurrence_timezone="UTC",
            recurrence_duration_minutes=30,
        )
        db.add(task)
        db.flush()
        work = Work(
            task_id=task.id,
            kind="recorded_work",
            provenance="manual",
            start_time=datetime(2000, 4, 2, 12, 0, 0, 123456),
            end_time=datetime(2000, 4, 2, 12, 30, 0, 654321),
            duration_seconds=1800.530865,
            notes="Retained mixed evidence",
            tags="#exact",
        )
        db.add(work)
        db.commit()
        work_id = work.id
    with TestClient(create_hosted_app(recurring_runtime_url, workspace_ui=True)) as app:
        params = {"start": start.isoformat(), "end": (start + timedelta(days=5)).isoformat()}
        projected = app.get("/agenda", params=params).json()["items"]
        assert len(projected) == 4
        skipped, moved, *_ = projected
        path = "/scheduled-sessions/" + skipped["id"]
        preview = app.get(path + "/removal-preview")
        assert preview.status_code == 200, preview.text
        removed = app.post(
            path + "/removal",
            json={
                "action": "remove_schedule",
                "consent_token": preview.json()["consent_token"],
                "operation_id": str(uuid4()),
            },
        )
        assert removed.status_code == 200, removed.text
        moved_start = start + timedelta(days=1, hours=2)
        saved = app.put(
            "/scheduled-sessions/" + moved["id"],
            json={
                "start_time": moved_start.isoformat(),
                "end_time": (moved_start + timedelta(minutes=45)).isoformat(),
                "expected_projection_revision": moved["projection_revision"],
            },
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["original_start"] == moved["start_time"]
        before = app.get("/agenda", params=params).json()["items"]
        before_work = app.get("/recorded-work/" + work_id).json()
        exported = app.get("/api/agenda/export?mode=sessions")
        assert exported.status_code == 200, exported.text
        assert exported.text.count("PROJECTED OCCURRENCE") == 2
        assert exported.text.count("SCHEDULED SESSION") == 1
        assert "total_sessions: 4" in exported.text
        assert moved_start.astimezone().strftime("%Y-%m-%d %H:%M") in exported.text
        assert start.astimezone().strftime("%Y-%m-%d %H:%M") not in exported.text
        history = app.get("/api/agenda/export?mode=all_date_range&start_date=2000-04-02&end_date=2000-04-02")
        assert history.status_code == 200, history.text
        assert "Sessions Log (1 entries)" in history.text
        assert "Retained mixed evidence" in history.text
        assert "PROJECTED OCCURRENCE" not in history.text
        assert app.get("/agenda", params=params).json()["items"] == before
        assert app.get("/recorded-work/" + work_id).json() == before_work
