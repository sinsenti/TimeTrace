from pathlib import Path
from re import findall
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from timetrace.interfaces.api.routers import web
from timetrace.main import create_daemon_app


@pytest.fixture
def react_client():
    return TestClient(create_daemon_app(), follow_redirects=False)


@pytest.mark.parametrize(
    ("old", "new"),
    [
        ("/", "/calendar-preview"),
        ("/dashboard", "/calendar-preview"),
        ("/agenda-view", "/agenda-preview"),
        ("/tasks", "/tasks-preview"),
        ("/kanban", "/tasks-preview"),
        ("/tasks-view", "/tasks-preview"),
        ("/stats", "/stats-preview"),
        ("/habits-view", "/habits-preview"),
        ("/revision", "/revision-preview"),
        ("/weekly-review-view", "/weekly-review-preview"),
        ("/timer-settings", "/timer-settings-preview"),
        ("/settings", "/settings-preview"),
    ],
)
def test_normal_app_routes_open_react_with_context(react_client, old, new):
    query = "date=2026-11-24&entry=virt%3Aexample&tag=%23lab"
    response = react_client.get(f"{old}?{query}")
    assert response.status_code == 307
    assert response.headers["location"] == f"{new}?{query}"


@pytest.mark.parametrize("old", ["/tasks-detail", "/task-inspector"])
def test_task_alias_uses_the_exact_path_id(react_client, old):
    task = "01932d58-2661-7000-8000-000000000001"
    response = react_client.get(f"{old}/{task}?task=decoy&return=%2Ftasks%3Fq%3Dnotes")
    assert response.status_code == 307
    location = urlsplit(response.headers["location"])
    assert location.path == "/task-detail-preview"
    assert parse_qs(location.query) == {"task": [task], "return": ["/tasks?q=notes"]}
    assert react_client.get(f"{old}/not-a-task").status_code == 404


@pytest.mark.parametrize(
    ("path", "category"),
    [
        ("/settings/ai?category=providers", "ai"),
        ("/settings?category=ai", "ai"),
        ("/settings?category=providers", "providers"),
    ],
)
def test_ai_settings_alias_opens_the_react_category(react_client, path, category):
    response = react_client.get(f"{path}&date=2026-11-24")
    assert response.status_code == 307
    location = urlsplit(response.headers["location"])
    assert location.path == "/settings-preview"
    assert parse_qs(location.query) == {"category": [category], "date": ["2026-11-24"]}


def test_missing_bundle_does_not_offer_a_legacy_route(react_client, monkeypatch, tmp_path):
    monkeypatch.setattr(web, "STATIC_DIR", str(tmp_path))
    response = react_client.get("/calendar-preview?date=2026-11-24")
    assert response.status_code == 503
    assert "not built" in response.text
    assert "npm run build" in response.text
    assert 'href="/dashboard' not in response.text


@pytest.mark.parametrize(
    "route",
    [
        "/agenda-preview",
        "/calendar-preview",
        "/tasks-preview",
        "/task-detail-preview",
        "/stats-preview",
        "/habits-preview",
        "/revision-preview",
        "/weekly-review-preview",
        "/timer-settings-preview",
        "/settings-preview",
    ],
)
def test_every_page_serves_the_same_react_shell(react_client, monkeypatch, tmp_path, route):
    bundle = tmp_path / "react-agenda"
    bundle.mkdir()
    shell = '<html lang="en"><div id="root"></div></html>'
    (bundle / "index.html").write_text(shell)
    monkeypatch.setattr(web, "STATIC_DIR", str(tmp_path))
    response = react_client.get(route)
    assert response.status_code == 200
    assert response.text == shell
    assert response.headers["cache-control"] == "no-cache"


def test_old_environment_flag_does_not_restore_templates(monkeypatch):
    monkeypatch.setenv("TIMETRACE_LEGACY_UI_ENABLED", "true")
    response = TestClient(create_daemon_app(), follow_redirects=False).get("/agenda-view")
    assert response.status_code == 307
    assert response.headers["location"] == "/agenda-preview"


def test_shared_react_assets_are_still_served(react_client):
    checkout = Path(__file__).resolve().parents[1]
    frontend = checkout / "frontend/agenda"
    entry = (frontend / "index.html").read_text()
    goals = (frontend / "src/focus-settings/goals.tsx").read_text()
    assets = findall(r'["\x27](/static/[^"\x27]+)["\x27]', entry + goals)
    assert assets and any("/stop_review.js" in asset for asset in assets)
    for asset in assets:
        response = react_client.get(asset)
        assert response.status_code == 200, asset
    assert react_client.get("/static/js/calendar.js").status_code == 404
    assert react_client.get("/static/js/ai_assistant.js").status_code == 404
