"""Existing native recurrence: public planning contract on SQLite and restricted PostgreSQL."""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import Task
from timetrace.db.session import get_session
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app


def seed_series(engine):
    with Session(engine) as db:
        task = Task(
            title="Coastal survey",
            is_recurring=True,
            recurrence_rule="daily",
            recurrence_rrule="FREQ=DAILY",
            recurrence_dtstart=datetime(2090, 5, 4, 9),
            recurrence_duration_minutes=60,
            recurrence_timezone="UTC",
        )
        db.add(task)
        db.commit()
        db.refresh(task)
        return task.id


@pytest.fixture
def recurring_runtime_url(plan_runtime_url, pg_engine):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.task TO {plan_runtime_url.username}")
        conn.exec_driver_sql(f"GRANT INSERT, UPDATE ON {schema}.recurrenceexception TO {plan_runtime_url.username}")
    return plan_runtime_url


@pytest.fixture(params=["sqlite", "postgres"])
def recurring(request, db):
    if request.param == "postgres":
        url = request.getfixturevalue("recurring_runtime_url")
        engine = request.getfixturevalue("pg_engine")
        app = create_hosted_app(url, workspace_ui=True)
    else:
        engine = db.get_bind()
        app = create_daemon_app()

        def session():
            with Session(engine) as connection:
                yield connection

        app.dependency_overrides[get_session] = session
    client = TestClient(app)
    try:
        yield client, engine
    finally:
        client.close()


def agenda(client):
    response = client.get("/agenda", params={"start": "2090-05-04T00:00:00Z", "end": "2090-05-08T00:00:00Z"})
    assert response.status_code == 200, response.text
    return response.json()["items"]


def move_body(plan):
    return {
        "start_time": "2090-05-04T11:00:00Z",
        "end_time": "2090-05-04T12:00:00Z",
        "expected_projection_revision": plan["projection_revision"],
    }


def test_occurrence_move_adopts_uuid_preserves_anchor_and_refuses_stale_projection(recurring):
    client, engine = recurring
    task_id = seed_series(engine)
    original = agenda(client)[0]
    assert original["is_virtual"] and original["id"].startswith("virt:")
    path = "/scheduled-sessions/" + original["id"]
    response = client.put(path, json=move_body(original))
    assert response.status_code == 200, response.text
    saved = response.json()
    assert not saved["is_virtual"] and saved["id"] != original["id"]
    assert saved["series_task_id"] == task_id
    assert saved["occurrence_start"] == "2090-05-04T09:00:00Z"
    assert saved["original_start"] == original["start_time"]
    assert saved["original_end"] == original["end_time"]
    assert client.get("/agenda/occurrences/" + original["id"]).json() == saved
    assert client.get("/scheduled-sessions/" + saved["id"]).json() == saved
    assert [row["id"] for row in agenda(client)].count(saved["id"]) == 1
    assert original["id"] not in [row["id"] for row in agenda(client)]
    stale = client.put(path, json=move_body(original))
    assert stale.status_code == 409 and stale.json()["code"] == "projection_stale"
