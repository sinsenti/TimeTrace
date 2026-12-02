"""Native task recurrence through the existing public task/planning APIs (#159)."""

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_task_management import headers
from test_hosted_task_management import runtime_url as runtime_url
from test_hosted_task_management import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.session import get_session
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app


@pytest.fixture(params=["sqlite", "postgres"])
def recurrence_tasks(request, db):
    if request.param == "postgres":
        url = request.getfixturevalue("runtime_url")
        engine = request.getfixturevalue("pg_engine")
        app = create_hosted_app(url, workspace_ui=True)
    else:
        engine = db.get_bind()
        app = create_daemon_app()

        def session():
            with Session(engine) as connection:
                yield connection

        app.dependency_overrides[get_session] = session
    with_client = TestClient(app)
    try:
        yield with_client
    finally:
        with_client.close()


def precondition(client):
    return headers(client) if client.get("/api/tasks?status=all").headers.get("etag") else {}


def create_series(client):
    response = client.post(
        "/api/tasks",
        json={"title": "Survey159", "is_recurring": True, "recurrence_rule": "daily",
              "assigned_date": "2090-05-04", "estimated_minutes": 60, "recurrence_timezone": "UTC"},
        headers=precondition(client),
    )
    assert response.status_code == 201, response.text
    return response.json()


def projections(client):
    response = client.get("/agenda?start=2090-05-04T00:00:00Z&end=2090-05-08T00:00:00Z")
    assert response.status_code == 200, response.text
    return response.json()["items"]


def test_create_native_task_recurrence_reopens_rule_and_projects_without_saved_sessions(recurrence_tasks):
    client = recurrence_tasks
    saved = create_series(client)
    read = client.get("/api/tasks/" + saved["id"]).json()
    assert read["recurrence_rrule"] == "FREQ=DAILY"
    assert read["recurrence_dtstart"].startswith("2090-05-04T09:00:00")
    assert read["recurrence_duration_minutes"] == 60
    rows = projections(client)
    assert [row["start_time"] for row in rows] == [
        "2090-05-04T09:00:00Z", "2090-05-05T09:00:00Z", "2090-05-06T09:00:00Z", "2090-05-07T09:00:00Z"
    ]
    assert all(row["is_virtual"] for row in rows)
    assert client.get("/sessions?include_virtual=false").json() == []
    assert projections(client) == rows
    assert client.get("/api/tasks/" + saved["id"]).json() == read
