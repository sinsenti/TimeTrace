"""Final-candidate exclusions at the real route table and built-browser seams.

These characterize existing behavior, not a feature red/green implementation.
Workflow saves and recovery are exercised by the existing slice browser tests.
"""

import json
import re

import pytest
from fastapi.routing import iter_route_contexts
from fastapi.testclient import TestClient
from hosted_task_browser_support import hosted_task_browser
from test_hosted_exclusion_guards_154 import DEFERRED_PREFIXES, SYNTHETIC_ID
from test_hosted_exclusion_guards_154_browser import (
    assert_deferred_controls_absent,
    excluded_request,
    seed_stale_browser_state,
)
from test_hosted_statistics_152 import statistics_url as statistics_url
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.config import settings
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app


def deferred(path):
    return any(path == prefix or path.startswith(prefix + "/") for prefix in DEFERRED_PREFIXES) or (
        path.startswith("/timer-notifications/") and path.endswith(("/claim", "/result"))
    )


def route_inventory(app):
    # Includes schema-hidden registrations and FastAPI's included router contexts.
    return sorted(
        (method, route.path)
        for route in iter_route_contexts(app.routes)
        if route.path is not None
        for method in (route.methods or [])
    )


@pytest.mark.parametrize("sql_enabled", [False, True], ids=["sql-off", "local-sql-on"])
def test_every_deferred_local_route_is_absent_from_healthy_hosted_app(
    statistics_url, monkeypatch, tmp_path, sql_enabled
):
    monkeypatch.setattr(settings, "sql_widgets_enabled", sql_enabled)
    hosted = create_hosted_app(statistics_url, workspace_ui=True)
    hosted_routes = route_inventory(hosted)
    local_routes = route_inventory(create_daemon_app())
    excluded = [(method, path) for method, path in local_routes if deferred(path)]
    assert excluded
    assert not [(method, path) for method, path in hosted_routes if deferred(path)]
    (tmp_path / "route-inventory.json").write_text(
        json.dumps({"hosted": hosted_routes, "local": local_routes, "excluded": excluded}, indent=2)
    )
    with TestClient(hosted) as client:
        assert client.get("/health").status_code == 200
        task = client.post("/api/tasks", json={"title": "Route inventory witness"})
        assert task.status_code == 201, task.text
        before = client.get("/api/tasks?status=all").json()
        for method, template in excluded:
            path = re.sub(r"\{[^}]+\}", SYNTHETIC_ID, template)
            # There is no matching registration, independently of request validation/body.
            response = client.request(method, path, json={}, follow_redirects=False)
            assert response.status_code == 404, (method, path, response.text)
            assert response.headers["cache-control"] == "no-store"
            assert "location" not in response.headers
        assert client.get("/api/tasks?status=all").json() == before


def destinations(task_id):
    return [
        ("/calendar-preview?date=2090-05-04&view=timeGridDay", "Calendar"),
        ("/agenda-preview?date=2090-05-04", "Agenda"),
        ("/tasks-preview", "Tasks"),
        (f"/task-detail-preview?task={task_id}", "Task details"),
        ("/stats-preview", "Statistics"),
        ("/habits-preview", "Habits"),
        ("/revision-preview?date=2090-05-04", "Revision"),
        ("/timer-settings-preview", "Focus & goals"),
        ("/settings-preview", "Workspace Preferences"),
        ("/weekly-review-preview?week_start=2090-05-04", "Weekly review"),
    ]


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone-layout"])
def test_all_ten_pages_exclude_deferred_controls_and_requests(statistics_url, tmp_path, width):
    with hosted_task_browser(statistics_url, tmp_path, width=width) as (page, origin, _restart):
        seed_stale_browser_state(page.context)
        saved = page.request.post(origin + "/api/tasks", data={"title": "All-page witness"})
        assert saved.status == 201, saved.text()
        errors, failures, requests = [], [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: requests.append((request.method, request.url)))
        page.on(
            "response",
            lambda response: failures.append((response.status, response.url)) if response.status >= 400 else None,
        )
        visited = []
        for path, heading in destinations(saved.json()["id"]):
            separator = "&" if "?" in path else "?"
            response = page.goto(origin + path + separator + f"assistant_chat={SYNTHETIC_ID}")
            assert response.status == 200
            page.get_by_role("heading", name=heading, exact=True).wait_for()
            page.wait_for_load_state("networkidle")
            page.keyboard.press("Control+Shift+A")
            assert_deferred_controls_absent(page)
            if width == 390:
                page.get_by_role("button", name="More", exact=True).click()
                page.get_by_role("dialog", name="More pages", exact=True).wait_for()
                assert_deferred_controls_absent(page)
                page.get_by_role("button", name="Close", exact=True).click()
            visited.append(path)
        assert not [(method, url) for method, url in requests if excluded_request(url)]
        assert errors == failures == [], (errors, failures)
        (tmp_path / "all-page-observations.json").write_text(
            json.dumps(
                {"width": width, "visited": visited, "requests": requests, "errors": errors, "failures": failures}
            )
        )


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone-layout"])
def test_all_ten_pages_fail_closed_before_capability_confirmation(statistics_url, tmp_path, width):
    with hosted_task_browser(statistics_url, tmp_path, width=width) as (page, origin, _restart):
        seed_stale_browser_state(page.context)
        requests, errors, failures = [], [], []
        page.on("request", lambda request: requests.append((request.method, request.url)))
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "response",
            lambda response: failures.append((response.status, response.url)) if response.status >= 400 else None,
        )
        page.route(
            "**/api/workspace/capabilities",
            lambda route: route.fulfill(status=503, json={"detail": "Synthetic qualification outage"}),
        )
        for path, _heading in destinations(SYNTHETIC_ID):
            page.goto(origin + path)
            page.get_by_role("button", name="Retry workspace", exact=True).wait_for()
            assert_deferred_controls_absent(page)
            assert page.get_by_role("button", name="Create task", exact=True).count() == 0
            assert page.get_by_role("button", name="Save workspace Preferences", exact=True).count() == 0
        assert not [(method, url) for method, url in requests if excluded_request(url)]
        assert not any(url.endswith("/api/workspace/preferences") for _, url in requests)
        assert all(method in {"GET", "HEAD"} for method, _ in requests)
        assert errors == []
        assert len(failures) == 10
        assert all(status == 503 and url == origin + "/api/workspace/capabilities" for status, url in failures)
        (tmp_path / "capability-outage-observations.json").write_text(
            json.dumps({"width": width, "requests": requests, "errors": errors, "expected_failures": failures})
        )
