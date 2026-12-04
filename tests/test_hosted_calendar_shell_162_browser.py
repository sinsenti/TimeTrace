"""Shared, built Calendar controls against disposable SQLite and restricted PostgreSQL."""

import json
import os
import re
import socket
import subprocess
import sys
import time
from contextlib import contextmanager

import httpx
import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


@contextmanager
def sqlite_calendar_browser(tmp_path, width, *, timezone_id="UTC"):
    pw = pytest.importorskip("playwright.sync_api")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_DB_FILE": str(tmp_path / "calendar.sqlite"),
        "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
    }
    script = (
        "import uvicorn; from timetrace.main import create_daemon_app; "
        f"uvicorn.run(create_daemon_app(), host='127.0.0.1', port={port})"
    )
    with (tmp_path / "sqlite-server.log").open("w") as log:
        process = subprocess.Popen([sys.executable, "-P", "-c", script], env=env, stdout=log, stderr=log)
        try:
            for _ in range(150):
                assert process.poll() is None
                try:
                    if httpx.get(origin + "/health").status_code == 200:
                        break
                except httpx.ConnectError:
                    pass
                time.sleep(0.1)
            else:
                pytest.fail("own SQLite daemon did not become ready")
            with pw.sync_playwright() as playwright:
                browser = playwright.chromium.launch(executable_path="/opt/google/chrome/chrome")
                context = browser.new_context(timezone_id=timezone_id, viewport={"width": width, "height": 1000})
                page = context.new_page()
                page.route(
                    "**/*",
                    lambda route: route.continue_() if route.request.url.startswith(origin + "/") else route.abort(),
                )
                yield page, origin, None
                browser.close()
        finally:
            process.terminate()
            process.wait(timeout=15)


@pytest.mark.parametrize("backend", ["sqlite", "postgres"])
@pytest.mark.parametrize("width", [1440, 390])
def test_calendar_shared_shell_controls(request, tmp_path, backend, width):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("opt in to built browser workflows")
    pw = pytest.importorskip("playwright.sync_api")
    if backend == "postgres":
        url = request.getfixturevalue("plan_runtime_url")
        engine = request.getfixturevalue("pg_engine")
        with engine.begin() as conn:
            conn.exec_driver_sql(f"GRANT UPDATE ON task TO {url.username}")
        browser = hosted_task_browser(url, tmp_path, width=width)
    else:
        browser = sqlite_calendar_browser(tmp_path, width)
    with browser as (page, origin, _restart):
        task = page.request.post(origin + "/api/tasks", data={"title": "Shell coastline", "estimated_minutes": 30})
        assert task.status == 201, task.text()
        errors, requests = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda req: requests.append((req.method, req.url)))
        page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
        grid = page.locator(".calendar-grid .fc")
        pw.expect(grid).to_be_visible()
        bounds = grid.bounding_box()
        assert bounds is not None and bounds["y"] < 300
        assert bounds["width"] >= width * (0.6 if width == 1440 else 0.9)
        page.screenshot(path=str(tmp_path / f"initial-{backend}-{width}.png"), full_page=True)
        summary = page.locator(".calendar-timer-panel > summary")
        summary.click()
        pw.expect(page.get_by_role("heading", name="Active timers", exact=True)).to_be_visible()
        summary.click()
        planning = page.locator("#calendar-planning")
        if width == 390:
            pw.expect(planning).not_to_have_attribute("open", "")
            page.get_by_role("button", name="Go to date:").click()
            picker = page.get_by_role("dialog", name="Go to date", exact=True)
            picker.get_by_label("Local date").fill("2090-05-06")
            page.screenshot(path=str(tmp_path / f"date-picker-{backend}.png"))
            picker.get_by_role("button", name="Go to date", exact=True).click()
            page.get_by_role("button", name="Calendar options", exact=True).click()
            options = page.get_by_role("dialog", name="Calendar options", exact=True)
            page.screenshot(path=str(tmp_path / f"options-{backend}.png"))
            options.get_by_role("button", name="Week", exact=True).click()
        else:
            pw.expect(planning).to_have_attribute("open", "")
            rail = planning.bounding_box()
            assert rail is not None and bounds["x"] >= rail["x"] + rail["width"]
            page.get_by_label("Local date", exact=True).fill("2090-05-06")
            page.get_by_role("button", name="Week", exact=True).click()
        pw.expect(page).to_have_url(re.compile("date=2090-05-06.*view=timeGridWeek"))
        page.get_by_role("button", name="Next", exact=True).click()
        pw.expect(page).to_have_url(re.compile("date=2090-05-08"))
        page.go_back()
        pw.expect(page).to_have_url(re.compile("date=2090-05-06.*view=timeGridWeek"))
        page.go_forward()
        pw.expect(page).to_have_url(re.compile("date=2090-05-08"))
        if width == 390:
            planning.locator(":scope > summary").click()
        planning.get_by_label("Find a planning task", exact=True).fill("coastline")
        pw.expect(planning.get_by_role("link", name="Shell coastline", exact=True)).to_be_visible()
        planning.get_by_role("button", name="Schedule Shell coastline", exact=True).click()
        slot = page.get_by_role("dialog", name="Choose Calendar slot", exact=True)
        with page.expect_response(
            lambda response: response.request.method == "POST" and response.url.endswith("/scheduled-sessions")
        ) as saved:
            slot.get_by_role("button", name="Schedule task in this slot", exact=True).click()
        assert saved.value.status == 201, saved.value.text()
        pw.expect(slot).not_to_be_visible()
        plan = saved.value.json()
        assert plan["task_id"] == task.json()["id"]
        read = page.request.get(origin + "/scheduled-sessions/" + plan["id"]).json()
        assert read["original_start"] == plan["original_start"]
        assert page.request.get(origin + "/api/tasks/" + task.json()["id"]).json()["status"] == "Scheduled"
        page.reload()
        if backend == "postgres":
            details = page.get_by_role("dialog", name="Entry details", exact=True)
            pw.expect(details).to_contain_text(plan["id"])
            details.get_by_role("button", name="Close details", exact=True).click()
        pw.expect(grid).to_be_visible()
        if width == 390:
            page.get_by_role("button", name="Calendar options", exact=True).click()
            range_tools = page.get_by_role("dialog", name="Calendar options", exact=True)
        else:
            range_tools = page.locator(".calendar-range-tools")
        range_tools.get_by_role("combobox", name="Task", exact=True).select_option(task.json()["id"])
        range_tools.get_by_role("button", name="Show as list", exact=True).click()
        if width == 390:
            close = page.get_by_role("button", name="Close Calendar options", exact=True)
            if close.is_visible():
                close.click()
        pw.expect(page.locator(".calendar-list")).to_be_visible()
        pw.expect(page.locator(f'.calendar-list a[href*="entry={plan["id"]}"]')).to_be_visible()
        if width == 390:
            page.get_by_role("button", name="Calendar options", exact=True).click()
        range_tools.get_by_role("button", name="Show calendar grid", exact=True).click()
        if width == 390:
            close = page.get_by_role("button", name="Close Calendar options", exact=True)
            if close.is_visible():
                close.click()
        pw.expect(grid).to_be_visible()
        if backend == "postgres":
            assert not [
                (method, url)
                for method, url in requests
                if "/api/ai/" in url or "/api/google" in url or "/google-calendar" in url
            ]
        assert errors == []
        page.screenshot(path=str(tmp_path / f"calendar-{backend}-{width}.png"), full_page=True)
        (tmp_path / "observations.json").write_text(
            json.dumps(
                {
                    "backend": backend,
                    "width": width,
                    "initial_grid": bounds,
                    "plan": plan["id"],
                    "requests": requests,
                    "errors": errors,
                }
            )
        )
