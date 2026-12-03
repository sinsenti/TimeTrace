"""Populated session attribution through the public PostgreSQL and SQLite HTTP seams."""

from datetime import datetime

from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_statistics_152 import statistics_url as statistics_url
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import Session as StoredSession
from timetrace.hosted import create_hosted_app


def seed_split_sessions(db):
    for stamp, seconds, tags in [
        ("2024-03-10T05:30:00", 7200, "#a #b"),
        ("2024-03-10T07:30:00", 3600, "#b"),
        ("2024-03-09T05:30:00", 3600, "#a #b"),
        ("2024-03-09T07:30:00", 3600, "#b"),
    ]:
        db.add(StoredSession(start_time=datetime.fromisoformat(stamp), duration_seconds=seconds, tags=tags))
    db.commit()


def split_request():
    return {
        "timezone": "America/New_York",
        "query": {
            "source": "sessions",
            "measure": "sum_duration",
            "group_by": ["tag"],
            "chart": "bar",
            "tag_attribution": "split_evenly",
            "sort": "dimension_asc",
            "date_range": {"preset": "custom", "start_date": "2024-03-10", "end_date": "2024-03-10"},
            "comparison": {"mode": "previous_period"},
        },
    }


def assert_split_rows(result):
    assert [(row["keys"], row["value"], row["comparison_value"], row["delta"]) for row in result["rows"]] == [
        (["#a"], 1, 0.5, 0.5),
        (["#b"], 2, 1.5, 0.5),
    ]


def test_populated_postgres_sessions_split_saves_and_exports_both_periods(statistics_url, pg_engine):
    with Session(pg_engine) as db:
        seed_split_sessions(db)
    request = split_request()
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        response = app.post("/analytics/query", json=request)
        assert response.status_code == 200, response.text
        assert_split_rows(response.json())
        board = app.post("/api/dashboards", json={"name": "Session shares"}).json()
        widget = app.post(
            f"/api/dashboards/{board['id']}/widgets",
            json={
                "title": "Split sessions",
                "spec": {"mode": "structured", "query": request["query"]},
            },
        )
        assert widget.status_code == 201, widget.text
        exported = app.post("/analytics/query/export", json=request)
        assert exported.status_code == 200, exported.text
        data = exported.json()
        assert_split_rows(data["result"])
        assert [(r["keys"], r["value"]) for r in data["baseline"]["rows"]] == [(["#a"], 0.5), (["#b"], 1.5)]
        assert data["result"]["meta"]["range_start_utc"] == "2024-03-10T05:00:00"
        assert data["result"]["meta"]["range_end_utc"] == "2024-03-11T04:00:00"
        request["query"]["filters"] = [{"field": "tag", "values": ["#a"]}]
        filtered = app.post("/analytics/query/export", json=request)
        assert filtered.status_code == 200, filtered.text
        assert filtered.json()["result"]["rows"][0]["value"] == 1
        assert filtered.json()["baseline"]["rows"][0]["value"] == 0.5


def test_sqlite_session_split_comparisons_keep_existing_shares(client, db):
    seed_split_sessions(db)
    result = client.post("/analytics/query", json=split_request())
    assert result.status_code == 200, result.text
    assert_split_rows(result.json())
