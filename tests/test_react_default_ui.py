from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from timetrace.config import Settings, settings
from timetrace.interfaces.api.routers import web
from timetrace.main import create_daemon_app


@pytest.fixture
def react_client(monkeypatch):
    monkeypatch.setattr(settings, "legacy_ui_enabled", False)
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


def test_bundle_declares_the_ui_mode(react_client, monkeypatch, tmp_path):
    bundle = tmp_path / "react-agenda"
    bundle.mkdir()
    (bundle / "index.html").write_text('<html lang="en"><div id="root"></div></html>')
    monkeypatch.setattr(web, "STATIC_DIR", str(tmp_path))
    response = react_client.get("/agenda-preview")
    assert response.status_code == 200
    assert 'data-legacy-ui="disabled"' in response.text
    monkeypatch.setattr(settings, "legacy_ui_enabled", True)
    rollback = TestClient(create_daemon_app())
    assert 'data-legacy-ui="disabled"' not in rollback.get("/agenda-preview").text
    assert "Try the React Agenda preview" in rollback.get("/agenda-view").text


def test_legacy_ui_disabled_by_default(monkeypatch):
    monkeypatch.delenv("TIMETRACE_LEGACY_UI_ENABLED")
    assert Settings().legacy_ui_enabled is False
