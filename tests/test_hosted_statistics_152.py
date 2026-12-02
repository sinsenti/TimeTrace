"""Structured Statistics through public HTTP on disposable PostgreSQL."""

import pytest
from fastapi.testclient import TestClient
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.hosted import create_hosted_app


@pytest.fixture
def statistics_url(pg_engine, task_runtime_url):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(
            f"GRANT INSERT, UPDATE, DELETE ON {schema}.dashboard, {schema}.dashboardwidget "
            f"TO {task_runtime_url.username}"
        )
    return task_runtime_url


def test_named_structured_dashboard_reopens_after_replacement(statistics_url):
    query = {"source": "tasks", "measure": "task_count", "group_by": ["category"], "chart": "table"}
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        assert app.get("/analytics/capabilities").json()["sql_enabled"] is False
        response = app.post("/api/dashboards", json={"name": "Field evidence"})
        assert response.status_code == 201, response.text
        board = response.json()
        response = app.post(f"/api/dashboards/{board['id']}/widgets", json={
            "title": "Tasks by category", "width": "full", "spec": {"mode": "structured", "query": query},
        })
        assert response.status_code == 201, response.text
        widget = response.json()
        response = app.put(f"/api/dashboards/{board['id']}/widgets/{widget['id']}", json={"title": "Saved categories"})
        assert response.status_code == 200, response.text
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        saved = app.get(f"/api/dashboards/{board['id']}").json()
        assert saved["name"] == "Field evidence"
        assert saved["widgets"][0]["id"] == widget["id"]
        assert saved["widgets"][0]["title"] == "Saved categories"
        result = app.post(f"/api/dashboards/{board['id']}/data", json={"timezone": "UTC"})
        assert result.status_code == 200, result.text
        assert result.json()["errors"] == {}
        assert widget["id"] in result.json()["results"]
