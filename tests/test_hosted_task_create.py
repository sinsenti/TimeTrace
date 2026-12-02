"""Ordinary Tasks create/read through the opt-in PostgreSQL workspace."""

from datetime import datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.exc import DBAPIError
from sqlmodel import create_engine, text
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.hosted import create_hosted_app


@pytest.fixture
def task_runtime_url(pg_engine):
    migrate_hosted(pg_engine.url)
    role = f"task_runtime_{uuid4().hex}"
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(
            f"CREATE ROLE {role} LOGIN PASSWORD 'synthetic-only' "
            "NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS"
        )
        conn.exec_driver_sql(f"GRANT USAGE ON SCHEMA {schema} TO {role}")
        conn.exec_driver_sql(f"GRANT SELECT ON ALL TABLES IN SCHEMA {schema} TO {role}")
        conn.exec_driver_sql(f"GRANT INSERT ON {schema}.task TO {role}")
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.hosted_timer_state TO {role}")
    url = pg_engine.url.set(username=role, password="synthetic-only")
    try:
        yield url
    finally:
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"DROP OWNED BY {role}")
            conn.exec_driver_sql(f"DROP ROLE {role}")


def test_ordinary_task_create_reopens_with_restricted_role_and_replacement_app(task_runtime_url):
    body = {
        "title": "Observe coast [45m] #fieldwork !high",
        "description": "Synthetic shoreline notes",
        "status": "To Do",
        "category": "study",
        "assigned_date": "2090-05-04",
        "attachments": "https://example.test/coast",
    }
    with TestClient(create_hosted_app(task_runtime_url, workspace_ui=True)) as app:
        response = app.post("/api/tasks", json=body)
        assert response.status_code == 201, response.text
        saved = response.json()
        assert saved["title"] == "Observe coast"
        assert saved["estimated_minutes"] == 45
        assert saved["tags"] == "#fieldwork"
        assert saved["priority"] == "high"
        assert saved["status_id"]
        first_read = app.get(f"/api/tasks/{saved['id']}").json()
        assert datetime.fromisoformat(first_read["created_at"]) == datetime.fromisoformat(saved["created_at"])
        assert {k: v for k, v in first_read.items() if k != "created_at"} == {
            k: v for k, v in saved.items() if k != "created_at"
        }
    with TestClient(create_hosted_app(task_runtime_url, workspace_ui=True)) as replacement:
        reopened = replacement.get(f"/api/tasks/{saved['id']}").json()
        assert reopened == first_read
        rows = replacement.get("/api/tasks?status=all").json()
        assert [row["id"] for row in rows] == [saved["id"]]
        for field in ("description", "category", "assigned_date", "attachments"):
            assert reopened[field] == body[field]
    runtime = create_engine(task_runtime_url)
    try:
        for statement in (
            "UPDATE task SET title = 'forbidden'",
            "DELETE FROM task",
            "CREATE TABLE forbidden (id integer)",
        ):
            with pytest.raises(DBAPIError), runtime.begin() as conn:
                conn.execute(text(statement))
    finally:
        runtime.dispose()


def test_workspace_shell_advertises_local_task_management_and_integrated_controls(
    task_runtime_url, tmp_path, monkeypatch
):
    from timetrace.interfaces.api.routers import web

    assets = tmp_path / "react-agenda"
    assets.mkdir()
    (assets / "index.html").write_text(
        '<html><head></head><body><script src="/static/js/settings.js"></script>'
        '<script src="/static/js/multiple_timers.js"></script></body></html>'
    )
    monkeypatch.setattr(web, "STATIC_DIR", str(tmp_path))
    with TestClient(create_hosted_app(task_runtime_url, workspace_ui=True)) as app:
        shell = app.get("/tasks-preview")
        assert shell.status_code == 200
        assert 'name="timetrace-workspace" content="hosted-native-plans"' in shell.text
        assert 'name="timetrace-task-management" content="enabled"' in shell.text
        assert "multiple_timers.js" in shell.text
        assert 'name="timetrace-timer-controls" content="start-pause-resume"' in shell.text
        assert "/static/js/settings.js" in shell.text
        assert app.get("/tasks", follow_redirects=False).headers["location"] == "/tasks-preview"
        assert app.get("/calendar-preview").status_code == 200
        assert app.get("/agenda-preview").status_code == 200
        for alias, destination in (("/dashboard", "/calendar-preview"), ("/agenda-view", "/agenda-preview")):
            query = "?date=2090-05-04&entry=exact-native-id"
            assert app.get(alias + query, follow_redirects=False).headers["location"] == destination + query
        assert app.get("/static/js/multiple_timers.js").status_code == 404
        assert app.get("/static/../hosted.py").status_code == 404
    with pytest.raises(RuntimeError, match="local qualification"):
        create_hosted_app(task_runtime_url, workspace_ui=True, preview_origin="https://example.test")


def test_built_tasks_browser_survives_reload_and_process_replacement(task_runtime_url, tmp_path):
    import os
    import re
    import socket
    import subprocess
    import sys
    import time

    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("opt in to the built UI browser roundtrip with TIMETRACE_TASK_BROWSER=1")
    playwright = pytest.importorskip("playwright.sync_api")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_HOSTED_DATABASE_URL": task_runtime_url.render_as_string(hide_password=False),
        "TIMETRACE_DB_FILE": str(tmp_path / "unused.sqlite"),
        "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
        "LANGSMITH_TRACING": "false",
    }
    script = (
        "import uvicorn; from timetrace.hosted import create_hosted_app; "
        f"uvicorn.run(create_hosted_app(workspace_ui=True), host='127.0.0.1', port={port})"
    )
    processes = []
    log = (tmp_path / "server.log").open("w")

    def launch():
        import httpx

        process = subprocess.Popen([sys.executable, "-P", "-c", script], env=env, stdout=log, stderr=log)
        processes.append(process)
        for _ in range(150):
            assert process.poll() is None, (tmp_path / "server.log").read_text()
            try:
                if httpx.get(origin + "/health").status_code == 200:
                    return process
            except httpx.ConnectError:
                pass
            time.sleep(0.1)
        pytest.fail("scratch process failed to become ready")

    try:
        first = launch()
        with playwright.sync_playwright() as pw:
            browser = pw.chromium.launch(
                executable_path=os.getenv("TIMETRACE_TEST_CHROME", "/opt/google/chrome/chrome")
            )
            context = browser.new_context(timezone_id="UTC")
            page = context.new_page()
            errors, failures, writes = [], [], []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on(
                "response",
                lambda response: failures.append((response.status, response.url)) if response.status >= 400 else None,
            )
            page.on(
                "request",
                lambda request: (
                    writes.append((request.method, request.url)) if request.method not in {"GET", "HEAD"} else None
                ),
            )

            def local_only(route):
                assert route.request.url.startswith(origin + "/"), "Unexpected off-origin browser request"
                route.continue_()

            page.route("**/*", local_only)
            page.goto(origin + "/tasks-preview")
            page.get_by_role("button", name="Create task", exact=True).click()
            page.get_by_label("Task title", exact=True).fill("Observe coast [45m] #fieldwork !high")
            page.get_by_text("More task details", exact=True).click()
            page.get_by_label("Description", exact=True).fill("Synthetic shoreline notes")
            page.get_by_role("combobox", name=re.compile("^Category")).select_option("study")
            with page.expect_response(
                lambda response: response.request.method == "POST" and response.url == origin + "/api/tasks"
            ) as result:
                page.get_by_role("button", name="Save task", exact=True).click()
            assert result.value.status == 201
            saved = result.value.json()
            assert saved["title"] == "Observe coast"
            assert saved["tags"] == "#fieldwork"
            assert saved["estimated_minutes"] == 45
            assert saved["priority"] == "high"
            for restart in (False, True):
                if restart:
                    first.terminate()
                    assert first.wait(timeout=15) == -15
                    replacement = launch()
                    assert replacement.pid != first.pid
                page.reload()
                page.get_by_role("button", name="Edit Observe coast", exact=True).click()
                dialog = page.get_by_role("dialog", name="Edit task")
                assert dialog.get_by_label("Task title", exact=True).input_value() == "Observe coast"
                assert dialog.get_by_label("Task title", exact=True).is_enabled()
                assert dialog.get_by_label("Default tags", exact=True).input_value() == "#fieldwork"
                assert dialog.get_by_label("Estimated duration", exact=True).input_value() == "45m"
                assert (
                    dialog.get_by_role("textbox", name=re.compile("^Description")).input_value()
                    == "Synthetic shoreline notes"
                )
                assert dialog.get_by_role("combobox", name=re.compile("^Category")).input_value() == "study"
                assert dialog.get_by_role("combobox", name=re.compile("^Priority")).input_value() == "high"
                assert dialog.get_by_role("button", name="Save task", exact=True).count() == 1
                dialog.get_by_role("button", name="Cancel", exact=True).click()
                read = page.request.get(origin + f"/api/tasks/{saved['id']}")
                assert read.status == 200
                assert read.json()["id"] == saved["id"]
                assert read.json()["description"] == "Synthetic shoreline notes"
            for name in ("Clear Completed", "Assistant"):
                assert page.get_by_role("button", name=name, exact=True).count() == 0
            navigation = page.get_by_role("navigation", name="TimeTrace destinations")
            assert navigation.get_by_role("link").count() == 6
            assert navigation.get_by_role("link", name="Preferences").get_attribute("href") == "/settings-preview"
            assert page.get_by_label("Recurring", exact=True).count() == 0
            assert page.get_by_label("Subtask title", exact=True).count() == 0
            assert errors == []
            assert failures == []
            assert writes == [("POST", origin + "/api/tasks")]
            assert [row["id"] for row in page.request.get(origin + "/api/tasks?status=all").json()] == [saved["id"]]
            context.close()
            browser.close()
            assert not (tmp_path / "unused.sqlite").exists()
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)
        log.close()


def test_workspace_rejects_unsupported_creates_and_writes_without_partial_tasks(task_runtime_url):
    with TestClient(create_hosted_app(task_runtime_url, workspace_ui=True)) as app:
        for body in (
            {"title": "Recurring", "is_recurring": True},
            {"title": "Rule", "recurrence_rule": "daily"},
            {"title": "Rule", "recurrence_rrule": "FREQ=DAILY"},
            {"title": "Child", "parent_id": "missing-parent"},
            {"title": "Scheduled t:2h"},
            {"title": "   "},
        ):
            rejected = app.post("/api/tasks", json=body)
            assert rejected.status_code == (409 if body.get("parent_id") else 400), rejected.text
            if body["title"] == "Scheduled t:2h":
                assert "Hosted task management does not yet support title scheduling" in rejected.json()["detail"]
            assert app.get("/api/tasks?status=all").json() == []
        assert app.post("/api/tasks", json={}).status_code == 422
        assert app.put("/api/tasks/missing", json={"title": "not saved"}).status_code == 409
        assert app.delete("/api/tasks/missing").status_code == 409
        assert app.post("/api/tasks/statuses", json={"name": "not saved"}).status_code == 409
        assert app.post("/scheduled-sessions", json={}).status_code == 422
        assert app.post("/api/task-reviews", json={}).status_code == 422
    with TestClient(create_hosted_app(task_runtime_url)) as default:
        assert default.post("/api/tasks", json={"title": "not enabled"}).status_code == 405
        assert default.get("/tasks-preview").status_code == 404


def test_workspace_assets_refuse_symlink_escape_and_missing_build(task_runtime_url, tmp_path, monkeypatch):
    from timetrace.interfaces.api.routers import web

    root = tmp_path / "static"
    assets = root / "react-agenda" / "assets"
    assets.mkdir(parents=True)
    outside = tmp_path / "outside.js"
    outside.write_text("private")
    (assets / "escape.js").symlink_to(outside)
    (assets / "entry.js").write_text("console.log('built')")
    monkeypatch.setattr(web, "STATIC_DIR", str(root))
    with TestClient(create_hosted_app(task_runtime_url, workspace_ui=True)) as app:
        assert app.get("/tasks-preview").status_code == 503
        assert app.get("/static/react-agenda/assets/escape.js").status_code == 404
        assert app.get("/static/react-agenda/assets/entry.js").text == "console.log('built')"
        assert app.get("/static/react-agenda/assets/%2e%2e/%2e%2e/%2e%2e/outside.js").status_code == 404


def test_workspace_does_not_report_success_without_insert_privilege(pg_engine, task_runtime_url):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"REVOKE INSERT ON {schema}.task FROM {task_runtime_url.username}")
    with TestClient(create_hosted_app(task_runtime_url, workspace_ui=True)) as app:
        rejected = app.post("/api/tasks", json={"title": "Not saved"})
        assert rejected.status_code == 503
        assert rejected.json() == {"detail": "Hosted database unavailable."}
        assert app.get("/api/tasks?status=all").json() == []
