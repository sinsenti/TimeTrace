"""Weekly evidence and existing Calendar Markdown at the hosted public HTTP seam."""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_reviews_148 import review_runtime_url as review_runtime_url
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import ScheduledSession, Task
from timetrace.db.models import Session as Work
from timetrace.hosted import create_hosted_app


@pytest.fixture
def weekly_fixture(pg_engine, review_runtime_url):
    with Session(pg_engine) as db:
        task = Task(title="Weekly field evidence", estimated_minutes=60)
        db.add(task)
        db.flush()
        for start, end, task_id in [
            ("2000-04-02T05:00", "2000-04-02T07:00", None),
            ("2000-04-02T06:00", "2000-04-02T08:00", task.id),
            ("2000-04-09T04:00", "2000-04-09T05:00", None),
        ]:
            db.add(Work(kind="recorded_work", provenance="manual", task_id=task_id,
                        start_time=datetime.fromisoformat(start), end_time=datetime.fromisoformat(end),
                        duration_seconds=(datetime.fromisoformat(end)-datetime.fromisoformat(start)).total_seconds(),
                        notes="Exact saved evidence"))
        db.add(ScheduledSession(task_id=task.id, original_start=datetime(2000, 4, 2, 9),
                                original_end=datetime(2000, 4, 2, 10), start_time=datetime(2000, 4, 2, 10),
                                end_time=datetime(2000, 4, 2, 11)))
        db.commit()
        return review_runtime_url, task.id


def test_exact_dst_week_and_saved_review_survive_replacement(weekly_fixture):
    url, task_id = weekly_fixture
    params = {"week_start": "2000-04-03", "timezone": "America/New_York", "first_day_of_week": 0}
    for replacement in (False, True):
        with TestClient(create_hosted_app(url, workspace_ui=True)) as app:
            response = app.get("/weekly-review", params=params)
            assert response.status_code == 200, response.text
            week = response.json()
            assert (week["week_start"], week["week_end"]) == ("2000-04-02", "2000-04-08")
            assert [week[key]["total"] for key in ("summed_recorded_work", "elapsed_recorded_time",
                    "recorded_task_time", "taskless_summed_recorded_work")] == [4, 3, 2, 2]
            assert week["daily"]["meta"]["range_end_utc"].startswith("2000-04-09T04:00:00")
            assert week["daily"]["meta"]["truncated"] is False
            assert len(week["plans"]) == 1
            assert week["plans"][0]["original_start"].startswith("2000-04-02T09:00")
            if not replacement:
                saved = app.post("/api/task-reviews", json={"task_id": task_id, "what_went_well": "Kept evidence"})
                assert saved.status_code == 201, saved.text
            assert app.get(f"/api/task-reviews/{task_id}").json()["what_went_well"] == "Kept evidence"
            exported = app.get("/api/agenda/export", params={"mode": "all_date_range", "start_date": "2000-04-02", "end_date": "2000-04-02"})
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
