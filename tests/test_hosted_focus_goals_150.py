"""Hosted Focus & goals public API, real PostgreSQL and local SQLite regressions."""

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import Session as Work
from timetrace.hosted import create_hosted_app


@pytest.fixture(params=["sqlite", "postgres"])
def goals_app(request, client, db):
    if request.param == "sqlite":
        yield client, db
    else:
        engine = request.getfixturevalue("pg_engine")
        migrate_hosted(engine.url)
        with TestClient(create_hosted_app(engine.url, workspace_ui=True)) as app, Session(engine) as session:
            yield app, session


def test_saved_work_targets_caps_receipts_and_distinct_report_basis(goals_app):
    app, db = goals_app
    task = app.post("/api/tasks", json={"title": "Synthetic goal evidence"}).json()["id"]
    day = datetime.now(UTC).date().isoformat()
    for start, end in [("00:00", "01:00"), ("00:30", "01:30")]:
        db.add(Work(task_id=task, start_time=datetime.fromisoformat(f"{day}T{start}"),
                    end_time=datetime.fromisoformat(f"{day}T{end}"), kind="recorded_work", provenance="manual"))
    db.commit()
    request = {"operation_id": str(uuid4()), "owner_kind": "task", "task_id": task,
               "cadence": "day", "target_seconds": 3600, "timezone": "UTC"}
    created = app.post("/goals", json=request)
    assert created.status_code == 201, created.text
    assert app.post("/goals", json=request).json() == created.json()
    goal = app.get("/goals").json()["goals"][0]
    assert goal["summed_recorded_work_seconds"] == 7200
    assert goal["percentage"] == 200
    edit = {"operation_id": str(uuid4()), "expected_revision": 1,
            "direction": "at_most", "target_seconds": 5400}
    saved = app.put(f"/goals/{goal['id']}", json=edit)
    assert saved.status_code == 200, saved.text
    assert app.put(f"/goals/{goal['id']}", json=edit).json() == saved.json()
    assert app.put(f"/goals/{goal['id']}", json={**edit, "operation_id": str(uuid4())}).status_code == 409
    cap = app.get("/goals").json()["goals"][0]
    assert cap["cap_progress"]["over_seconds"] == 1800
    assert cap["percentage"] is None
    assert cap["cap_display"] == "30m over"
    report = app.post("/analytics/query", json={"source": "recorded_work", "measure": "recorded_task_time",
        "date_range": {"preset": "custom", "start_date": day, "end_date": day},
        "context": {"timezone": "UTC"}})
    assert report.status_code == 200, report.text
    assert report.json()["scalar"] == 5400
