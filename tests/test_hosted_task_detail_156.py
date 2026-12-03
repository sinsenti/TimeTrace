"""Hosted task detail normalization belongs to the service; HTTP keeps the workspace receipt."""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_hosted_task_management import runtime_url as runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.core.exceptions import EntityNotFoundError
from timetrace.db.models import Task
from timetrace.hosted import create_hosted_app
from timetrace.services.hosted_task_service import HostedTaskService


def test_hosted_task_detail_service_returns_detached_utc_copy_and_handles_missing(db):
    row = Task(title="Imported detail", created_at=datetime(2025, 5, 4, 9), due_date=datetime(2025, 5, 5, 10))
    db.add(row)
    db.commit()
    saved = HostedTaskService(db).get_task_detail(row.id)
    assert saved is not row
    assert saved.created_at == datetime(2025, 5, 4, 9, tzinfo=UTC)
    assert saved.due_date == datetime(2025, 5, 5, 10, tzinfo=UTC)
    assert row.created_at.tzinfo is None and row.due_date.tzinfo is None
    assert not db.dirty
    with pytest.raises(EntityNotFoundError):
        HostedTaskService(db).get_task_detail("missing")


def test_hosted_task_detail_preserves_etag_missing_and_stale_write_contract(runtime_url):
    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
        created = app.post("/api/tasks", json={"title": "Detail contract", "due_date": "2025-05-04T09:00:00Z"})
        assert created.status_code == 201, created.text
        task_id = created.json()["id"]
        detail = app.get("/api/tasks/" + task_id)
        assert detail.status_code == 200
        assert detail.json()["due_date"] == "2025-05-04T09:00:00Z"
        assert detail.headers["etag"] == created.headers["etag"] == app.get("/api/tasks?status=all").headers["etag"]
        missing = app.get("/api/tasks/missing")
        assert missing.status_code == 404
        assert "etag" not in missing.headers
        changed = app.put(
            "/api/tasks/" + task_id, headers={"If-Match": detail.headers["etag"]}, json={"title": "Changed detail"}
        )
        assert changed.status_code == 200, changed.text
        assert changed.headers["etag"] != detail.headers["etag"]
        assert (
            app.put(
                "/api/tasks/" + task_id, headers={"If-Match": detail.headers["etag"]}, json={"title": "Stale detail"}
            ).status_code
            == 409
        )
        assert app.get("/api/tasks/" + task_id).json()["title"] == "Changed detail"
