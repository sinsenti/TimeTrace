"""Paired built Agenda hierarchy/workflows on disposable SQLite and restricted PostgreSQL."""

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
from test_hosted_manual_recording import recording_runtime_url as recording_runtime_url
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


@contextmanager
def sqlite_agenda_browser(tmp_path, width):
    from playwright.sync_api import sync_playwright

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_DB_FILE": str(tmp_path / "local.sqlite"),
        "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
        "LANGSMITH_TRACING": "false",
        "TZ": "UTC",
    }
    env.pop("TIMETRACE_HOSTED_DATABASE_URL", None)
    script = (
        "import uvicorn; from timetrace.main import create_daemon_app; "
        f"uvicorn.run(create_daemon_app(), host='127.0.0.1', port={port})"
    )
    processes = []
    with (tmp_path / "sqlite-server.log").open("w") as log:
        def launch():
            process = subprocess.Popen([sys.executable, "-P", "-c", script], env=env, stdout=log, stderr=log)
            processes.append(process)
            for _ in range(150):
                assert process.poll() is None, (tmp_path / "sqlite-server.log").read_text()
                try:
                    if httpx.get(origin + "/health").status_code == 200:
                        return
                except httpx.ConnectError:
                    pass
                time.sleep(0.1)
            pytest.fail("own SQLite daemon unavailable")

        def restart():
            processes[-1].terminate()
            assert processes[-1].wait(timeout=15) == -15
            launch()

        try:
            launch()
            with sync_playwright() as pw:
                browser = pw.chromium.launch(
                    executable_path=os.getenv("TIMETRACE_TEST_CHROME", "/opt/google/chrome/chrome")
                )
                context = browser.new_context(timezone_id="UTC", viewport={"width": width, "height": 1000})
                context.add_init_script("""localStorage.setItem('timetrace_user_settings',
                    JSON.stringify({idleDetectorEnabled:false}));""")
                page = context.new_page()
                page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(origin + "/")
                           else route.abort())
                try:
                    yield page, origin, restart
                finally:
                    context.close()
                    browser.close()
        finally:
            for process in processes:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=15)


@pytest.mark.parametrize("backend", ["sqlite", "postgres"])
@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone"])
def test_existing_agenda_hierarchy_and_supported_controls(request, tmp_path, backend, width):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 after building React")
    pytest.importorskip("playwright.sync_api")
    from playwright.sync_api import expect

    runtime = request.getfixturevalue("recording_runtime_url") if backend == "postgres" else None
    workspace = hosted_task_browser(runtime, tmp_path, width=width) if runtime else sqlite_agenda_browser(tmp_path, width)
    with workspace as (page, origin, _restart):
        errors, failures, traffic = [], [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("response", lambda response: failures.append((response.status, response.url))
                if response.status >= 400 else None)
        page.on("request", lambda req: traffic.append((req.method, req.url)))
        task = page.request.post(origin + "/api/tasks", data={"title": "Agenda witness", "priority": "high"}).json()
        page.goto(origin + "/agenda-preview?date=2025-01-02")
        body = page.locator(".agenda-preview-body")
        expect(body).to_be_visible()
        expect(body.get_by_role("heading", name="Active timers", exact=True)).to_have_count(1)
        launcher = body.get_by_role("region", name="Task to time", exact=True)
        expect(launcher).to_be_visible()
        expect(body.get_by_role("button", name="Plan session", exact=True)).to_be_visible()
        expect(body.get_by_role("button", name="Record actual work", exact=True)).to_be_visible()
        if width == 1440:
            expect(body.get_by_role("heading", name="Activity", exact=True)).to_be_visible()
            expect(body.get_by_role("heading", name="History & Plans", exact=True)).to_be_visible()
            inspector = body.locator("#entry-details")
            ledger = body.locator(".history > .panel").first
            assert inspector.bounding_box()["x"] > ledger.bounding_box()["x"]
            assert abs(inspector.bounding_box()["y"] - ledger.bounding_box()["y"]) < 2
        else:
            expect(body.locator(".agenda-week-strip")).to_be_visible()
            expect(body.get_by_role("heading", name="Day timeline", exact=True)).to_be_visible()
            body.get_by_text("Activities & pins", exact=True).click()
        discovery = body.get_by_role("region", name="Start an activity", exact=True)
        expect(discovery.get_by_label("Filter activities", exact=True)).to_be_visible()
        discovery.get_by_label("Filter activities", exact=True).fill("Agenda witness")
        expect(discovery.get_by_role("button", name="Start timer for Agenda witness", exact=True)).to_be_visible()
        body.get_by_role("button", name="Manage pins", exact=True).click()
        pins = page.get_by_role("dialog", name="Manage pinned activities", exact=True)
        pins.get_by_label("Find an activity to pin", exact=True).fill("Agenda witness")
        pins.get_by_role("button", name="Pin Agenda witness", exact=True).click()
        pins.get_by_role("button", name="Close", exact=True).click()
        discovery.get_by_role("button", name="Pinned activities", exact=True).click()
        expect(discovery.get_by_role("button", name="Start timer for Agenda witness", exact=True)).to_be_visible()
        launcher.get_by_label("Search by task title", exact=True).fill("Agenda witness")
        with page.expect_response(lambda response: response.url == origin + "/timers" and response.request.method == "POST") as response:
            launcher.get_by_role("button", name="Start timer for Agenda witness", exact=True).click()
        started = response.value.json()["timer"]
        assert started["task_id"] == task["id"]
        selected = body.get_by_role("group", name="Selected timer", exact=True)
        expect(selected.get_by_role("button", name="Pause", exact=True)).to_be_visible()
        if width == 390:
            assert selected.evaluate("node => getComputedStyle(node).position") == "fixed"
            tabs = page.locator(".mobile-navigation")
            if tabs.count():
                assert selected.bounding_box()["y"] + selected.bounding_box()["height"] <= tabs.bounding_box()["y"]
        selected.get_by_role("button", name="Pause", exact=True).click()
        expect(selected.get_by_role("button", name="Resume", exact=True)).to_be_visible()
        page.screenshot(path=str(tmp_path / f"agenda-{backend}-{width}.png"), full_page=True)
        page.wait_for_load_state("networkidle")
        assert errors == failures == [], (errors, failures)
        if backend == "postgres":
            assert not any(any(path in url for path in ("/api/ai/", "/google/", "/idle/", "/recorded-work-progress",
                                                       "/history-export/", "/unassigned-work")) for _, url in traffic)
        (tmp_path / "agenda-observations.json").write_text(json.dumps({
            "backend": backend, "width": width, "traffic": traffic, "errors": errors, "failures": failures,
        }))
