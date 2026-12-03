"""Hosted Overview evidence uses narrow read-only HTTP, not legacy session writers."""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_statistics_152 import statistics_url as statistics_url
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import Session as StoredSession
from timetrace.db.models import Task
from timetrace.hosted import create_hosted_app


@pytest.fixture
def overview_evidence(pg_engine, statistics_url):
    with Session(pg_engine) as db:
        task = Task(title="Field evidence", estimated_minutes=60)
        db.add(task)
        db.flush()
        session = StoredSession(
            task_id=task.id,
            start_time=datetime(2000, 1, 4, 9),
            duration_seconds=3600,
            tags="#fieldwork",
            notes="Field note",
        )
        db.add(session)
        db.commit()
        return statistics_url, task.id, session.id


def test_tag_inspection_preserves_all_time_text_match_without_session_routes(overview_evidence):
    url, task_id, session_id = overview_evidence
    with TestClient(create_hosted_app(url, workspace_ui=True)) as app:
        result = app.post(
            "/analytics/inspection",
            json={
                "kind": "tag",
                "value": "#field",
                "timezone": "America/Los_Angeles",
            },
        )
        assert result.status_code == 200, result.text
        data = result.json()
        assert data["kind"] == "tag"
        assert [(row["id"], row["task_id"], row["duration_seconds"]) for row in data["sessions"]] == [
            (session_id, task_id, 3600),
        ]
        assert data["sessions"][0]["notes"] == "Field note"
        assert app.get("/sessions").status_code == 404
        assert app.post("/sessions", json={}).status_code == 404
        assert app.post("/analytics/sql", json={"sql": "SELECT 1"}).status_code == 404
    with TestClient(create_hosted_app(url)) as app:
        assert (
            app.post("/analytics/inspection", json={"kind": "tag", "value": "#field", "timezone": "UTC"}).status_code
            == 404
        )


@pytest.mark.parametrize(
    "day,hours,notes,start,end",
    [
        ("2024-03-09", 2, ["Across local midnight"], "2024-03-09T08:00:00", "2024-03-10T08:00:00"),
        ("2024-03-10", 3, ["Before gap", "After gap"], "2024-03-10T08:00:00", "2024-03-11T07:00:00"),
        ("2024-11-03", 2, ["First fold", "Second fold"], "2024-11-03T07:00:00", "2024-11-04T08:00:00"),
    ],
)
def test_day_inspection_matches_chart_whole_start_day_across_midnight_and_dst(
    statistics_url, pg_engine, day, hours, notes, start, end
):
    with Session(pg_engine) as db:
        for stamp, seconds, note in [
            ("2024-03-10T07:30:00", 7200, "Across local midnight"),
            ("2024-03-10T08:30:00", 3600, "Before gap"),
            ("2024-03-10T10:30:00", 7200, "After gap"),
            ("2024-03-11T07:00:00", 3600, "Next local day"),
            ("2024-11-03T08:30:00", 3600, "First fold"),
            ("2024-11-03T09:30:00", 3600, "Second fold"),
        ]:
            db.add(StoredSession(start_time=datetime.fromisoformat(stamp), duration_seconds=seconds, notes=note))
        db.commit()
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        chart = app.post(
            "/analytics/query",
            json={
                "timezone": "America/Los_Angeles",
                "query": {
                    "source": "sessions",
                    "measure": "sum_duration",
                    "group_by": ["day"],
                    "date_range": {"preset": "custom", "start_date": day, "end_date": day},
                },
            },
        )
        assert chart.status_code == 200, chart.text
        evidence = app.post(
            "/analytics/inspection", json={"kind": "day", "value": day, "timezone": "America/Los_Angeles"}
        )
        assert evidence.status_code == 200, evidence.text
        data = evidence.json()
        assert data["total_hours"] == chart.json()["rows"][0]["value"] == hours
        assert [row["notes"] for row in data["sessions"]] == notes
        assert data["range_start_utc"] == start + "Z"
        assert data["range_end_utc"] == end + "Z"
        assert chart.json()["meta"]["range_start_utc"] == start
        assert chart.json()["meta"]["range_end_utc"] == end


def test_estimation_inspection_uses_all_time_stored_duration_and_existing_default(statistics_url, pg_engine):
    with Session(pg_engine) as db:
        accurate = Task(title="Exact estimate", estimated_minutes=60)
        default = Task(title="Default estimate", estimated_minutes=0)
        over = Task(title="Too large estimate", estimated_minutes=60)
        db.add_all([accurate, default, over])
        db.flush()
        for task, seconds in [(accurate, 1800), (accurate, 1800), (default, 1800), (over, 900)]:
            db.add(StoredSession(task_id=task.id, start_time=datetime(2000, 1, 4), duration_seconds=seconds))
        db.commit()
        ids = [accurate.id, default.id, over.id]
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        for bucket, task_id, estimate, actual in [
            ("accurate", ids[0], 60, 3600),
            ("underestimated", ids[1], 15, 1800),
            ("overestimated", ids[2], 60, 900),
        ]:
            result = app.post("/analytics/inspection", json={"kind": "estimation", "value": bucket, "timezone": "UTC"})
            assert result.status_code == 200, result.text
            assert [(r["task"]["id"], r["estimate"], r["actual"]) for r in result.json()["tasks"]] == [
                (task_id, estimate, actual)
            ]


def test_inspection_refuses_partial_evidence_and_invalid_context(statistics_url, pg_engine):
    with Session(pg_engine) as db:
        db.add_all(
            [StoredSession(start_time=datetime(2000, 1, 4), tags="#many", duration_seconds=1) for _ in range(2001)]
        )
        db.commit()
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        for kind, value in [("tag", "#many"), ("day", "2000-01-04")]:
            result = app.post("/analytics/inspection", json={"kind": kind, "value": value, "timezone": "UTC"})
            assert result.status_code == 400, result.text
            assert result.json()["code"] == "report_inspection_too_large"
            assert "sessions" not in result.json()
        for kind, value, zone in [
            ("day", "2024-02-30", "UTC"),
            ("day", "9999-12-31", "UTC"),
            ("tag", "#many", "invalid/zone"),
            ("estimation", "other", "UTC"),
        ]:
            result = app.post("/analytics/inspection", json={"kind": kind, "value": value, "timezone": zone})
            assert result.status_code == 400, result.text
