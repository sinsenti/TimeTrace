"""Reviewed manual recording through shared HTTP DTOs on SQLite and disposable PostgreSQL."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.session import get_session
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app


@pytest.fixture
def recording_runtime_url(plan_runtime_url, pg_engine):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT INSERT ON {schema}.session TO {plan_runtime_url.username}")
    return plan_runtime_url


@pytest.fixture(params=["sqlite", "postgres"])
def recording_client(request, db):
    if request.param == "postgres":
        app = create_hosted_app(request.getfixturevalue("recording_runtime_url"), workspace_ui=True)
    else:
        app = create_daemon_app()
        engine = db.get_bind()

        def session():
            with Session(engine) as connection:
                yield connection

        app.dependency_overrides[get_session] = session
    with_client = TestClient(app)
    try:
        yield with_client
    finally:
        with_client.close()


def past_plan(client):
    task = client.post("/api/tasks", json={"title": "Synthetic past work"})
    assert task.status_code == 201, task.text
    response = client.post("/scheduled-sessions", json={
        "task_id": task.json()["id"],
        "start_time": "2025-01-02T09:00:00.123456Z",
        "end_time": "2025-01-02T10:00:00.654321Z",
    })
    assert response.status_code == 201, response.text
    return response.json()


def draft_for(plan, *, linked=True):
    return {
        "task_id": plan["task_id"],
        "start_time": "2025-01-02T08:59:37.123456Z",
        "end_time": "2025-01-02T10:02:43.654321Z",
        "notes": "Exact actual work outside the original plan",
        **({"scheduled_session_id": plan["id"], "expected_plan_revision": plan["revision"]} if linked else {}),
    }


def reviewed(client, draft):
    preview = client.post("/recorded-work/preview", json=draft)
    assert preview.status_code == 200, preview.text
    return {**draft, "operation_id": str(uuid4()), "consent_token": preview.json()["consent_token"]}


def work_rows(client):
    response = client.get("/agenda", params={"start": "2025-01-02T00:00:00Z", "end": "2025-01-03T00:00:00Z"})
    assert response.status_code == 200, response.text
    return [row for row in response.json()["items"] if row["kind"] == "recorded_work"]


def test_exact_manual_recording_receipt_preserves_original_and_current_plan(recording_client):
    client = recording_client
    plan = past_plan(client)
    request = reviewed(client, draft_for(plan))
    response = client.post("/recorded-work", json=request)
    assert response.status_code == 201, response.text
    saved = response.json()
    assert saved["start_time"] == "2025-01-02T08:59:37.123456Z"
    assert saved["end_time"] == "2025-01-02T10:02:43.654321Z"
    assert saved["scheduled_session_id"] == plan["id"]
    assert saved["provenance"] == "manual"
    assert client.get("/recorded-work/" + saved["id"]).json()["notes"] == request["notes"]
    assert client.get("/operations/recorded-work:" + request["operation_id"]).json()["result"] == saved
    assert client.post("/recorded-work", json=request).json() == saved
    current = client.get("/scheduled-sessions/" + plan["id"]).json()
    assert current == {**plan, "revision": 2}
    assert [row["id"] for row in work_rows(client)] == [saved["id"]]
