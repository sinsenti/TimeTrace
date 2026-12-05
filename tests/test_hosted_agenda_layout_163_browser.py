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
def sqlite_agenda_browser(tmp_path, width, *, timezone_id="UTC", has_touch=False):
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
        "TZ": timezone_id,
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
            # Fresh SQLite runs every migration, which can exceed 15s on a shared test host.
            deadline = time.monotonic() + 90
            while time.monotonic() < deadline:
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
                context = browser.new_context(
                    timezone_id=timezone_id, viewport={"width": width, "height": 1000}, has_touch=has_touch
                )
                context.add_init_script("""localStorage.setItem('timetrace_user_settings',
                    JSON.stringify({idleDetectorEnabled:false}));""")
                page = context.new_page()
                page.route(
                    "**/*",
                    lambda route: route.continue_() if route.request.url.startswith(origin + "/") else route.abort(),
                )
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
    workspace = (
        hosted_task_browser(runtime, tmp_path, width=width) if runtime else sqlite_agenda_browser(tmp_path, width)
    )
    with workspace as (page, origin, _restart):
        errors, failures, traffic = [], [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "response",
            lambda response: failures.append((response.status, response.url)) if response.status >= 400 else None,
        )
        page.on("request", lambda req: traffic.append((req.method, req.url)))
        task = page.request.post(origin + "/api/tasks", data={"title": "Agenda witness", "priority": "high"}).json()
        page.goto(origin + "/agenda-preview?date=2025-01-02")
        body = page.locator(".agenda-preview-body")
        expect(body).to_be_visible()
        content_box = body.bounding_box()
        navigation_box = page.locator(".preview-app-bar").bounding_box()
        assert abs(2 * content_box["x"] + content_box["width"] - width) < 2
        assert abs(navigation_box["x"]) < 1 and abs(navigation_box["width"] - width) < 2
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
        if width == 1440:
            date = body.get_by_label("Local date", exact=True)
            body.get_by_role("button", name="Previous day", exact=True).click()
            expect(date).to_have_value("2025-01-01")
            body.get_by_role("button", name="Next day", exact=True).click()
            expect(date).to_have_value("2025-01-02")
        else:
            body.get_by_role("button", name="Previous week", exact=True).click()
            expect(body.locator('.agenda-week-strip button[aria-pressed="true"]')).to_have_attribute(
                "data-day", "2024-12-26"
            )
            body.get_by_role("button", name="Next week", exact=True).click()
            expect(body.locator('.agenda-week-strip button[aria-pressed="true"]')).to_have_attribute(
                "data-day", "2025-01-02"
            )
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
        with page.expect_response(
            lambda response: response.url == origin + "/timers" and response.request.method == "POST"
        ) as response:
            launcher.get_by_role("button", name="Start timer for Agenda witness", exact=True).click()
        started = response.value.json()["timer"]
        start_operation = response.value.request.post_data_json["operation_id"]
        start_receipt = page.request.get(origin + "/operations/" + start_operation).json()
        assert started["task_id"] == task["id"]
        selected = body.get_by_role("group", name="Selected timer", exact=True)
        expect(selected.get_by_role("button", name="Pause", exact=True)).to_be_visible()
        if width == 390:
            assert selected.evaluate("node => getComputedStyle(node).position") == "fixed"
            tabs = page.get_by_role("navigation", name="TimeTrace mobile navigation", exact=True)
            expect(tabs).to_be_visible()
            assert selected.bounding_box()["y"] + selected.bounding_box()["height"] <= tabs.bounding_box()["y"]
        selected.get_by_role("button", name="Pause", exact=True).click()
        expect(selected.get_by_role("button", name="Resume", exact=True)).to_be_visible()
        paused = page.request.get(origin + "/timers/" + started["id"]).json()
        launcher.get_by_role("button", name="Start unassigned", exact=True).click()
        expect(selected.get_by_role("button", name="Pause", exact=True)).to_be_visible()
        before_selection = len([item for item in traffic if item[0] == "POST"])
        # Shared keyboard selection works on both layouts and never resumes the paused timer.
        page.locator("#details-title").focus()
        page.keyboard.press("Alt+Shift+1")
        expect(selected.get_by_role("button", name="Resume", exact=True)).to_be_visible()
        assert len([item for item in traffic if item[0] == "POST"]) == before_selection
        assert page.request.get(origin + "/timers/" + started["id"]).json() == paused

        # Native create/edit retains the original plan; the editor is the regular App's actual one.
        body.get_by_role("button", name="Plan session", exact=True).click()
        plan_dialog = page.get_by_role("dialog", name="Plan session", exact=True)
        plan_dialog.get_by_role("button", name="Choose a task", exact=True).click()
        page.get_by_label("Find a task", exact=True).fill("Agenda witness")
        page.get_by_role("list", name="Tasks for this plan", exact=True).get_by_role(
            "button", name=re.compile("^Agenda witness")
        ).click()
        with page.expect_response(
            lambda response: response.url == origin + "/scheduled-sessions" and response.request.method == "POST"
        ) as response:
            plan_dialog.get_by_role("button", name="Add to schedule", exact=True).click()
        assert response.value.status == 201
        plan = response.value.json()
        plan_dialog.get_by_role("button", name="Done", exact=True).click()
        inspector = body.locator("#entry-details")
        inspector.get_by_role("button", name="Edit current schedule", exact=True).click()
        edit = page.get_by_role("dialog", name="Edit current schedule", exact=True)
        edit.get_by_label("End", exact=True).fill("2025-01-02T10:15:00")
        with page.expect_response(
            lambda response: response.request.method == "PUT" and "/scheduled-sessions/" in response.url
        ) as response:
            edit.get_by_role("button", name="Save current schedule", exact=True).click()
        current = response.value.json()
        assert current["original_start"] == plan["original_start"]
        assert current["original_end"] == plan["original_end"]
        edit.get_by_role("button", name="Done", exact=True).click()
        inspector.get_by_role("button", name="Record work from this plan", exact=True).click()
        recording = page.get_by_role("dialog", name="Record actual work", exact=True)
        recording.get_by_label("Recorded start", exact=True).fill("2025-01-02T09:00:17")
        recording.get_by_label("Recorded end", exact=True).fill("2025-01-02T10:00:43")
        recording.get_by_label("Entry note", exact=True).fill("Agenda recovered actual work")
        recording.get_by_role("button", name="Preview recording", exact=True).click()
        captured = {}

        def lose_recording_ack(route):
            actual = route.fetch()
            assert actual.status == 201, actual.text()
            captured.update(actual.json())
            route.abort("failed")

        page.route(origin + "/recorded-work", lose_recording_ack)
        recording.get_by_role("button", name="Save recorded work", exact=True).click()
        expect(recording.get_by_role("alert")).to_contain_text("Recording not confirmed")
        recording.get_by_role("button", name="Close to check recording", exact=True).click()
        _restart()
        page.reload()
        assert page.request.get(origin + "/operations/" + start_operation).json() == start_receipt
        assert page.request.get(origin + "/timers/" + started["id"]).json() == paused
        assert len(page.request.get(origin + "/timers").json()["timers"]) == 2
        body.get_by_role("button", name="Check recording operation (read only)", exact=True).click()
        expect(inspector.get_by_role("heading", level=3)).to_have_text("Agenda witness")
        expect(inspector).to_contain_text("Agenda recovered actual work")
        exact = page.request.get(origin + "/recorded-work/" + captured["id"]).json()
        assert exact["start_time"] == "2025-01-02T09:00:17Z"
        assert exact["end_time"] == "2025-01-02T10:00:43Z"
        assert exact["scheduled_session_id"] is None  # Same task/time is not an implicit link.
        assert page.request.get(origin + "/scheduled-sessions/" + plan["id"]).json() == current
        assert len([item for item in traffic if item == ("POST", origin + "/recorded-work")]) == 1
        expect(selected.get_by_role("button", name=re.compile("^(Resume|Pause)$"))).to_be_visible()
        if backend == "postgres":
            assert inspector.locator("time").nth(0).get_attribute("datetime") == exact["start_time"]
            assert inspector.locator("time").nth(1).get_attribute("datetime") == exact["end_time"]
            expect(
                inspector.get_by_role("button", name="Change scheduled-session association", exact=True)
            ).to_be_visible()
            for name in ("Start working", "Extend current schedule", "Edit entry note", "Delete entry…"):
                expect(inspector.get_by_role("button", name=name, exact=True)).to_have_count(0)
        if width == 390:
            body.locator(".agenda-history-filters > summary").click()
            body.locator(".agenda-activity-options > summary").click()
        discovery.get_by_role("button", name="Pinned activities", exact=True).click()
        expect(discovery.get_by_role("button", name="Start timer for Agenda witness", exact=True)).to_be_visible()
        history_filter = body.get_by_label("History task title", exact=True)
        history_filter.fill("No such history")
        expect(body.get_by_text("No history or plans match these filters.", exact=True)).to_be_visible()
        expect(inspector).to_contain_text("Agenda recovered actual work")
        history_filter.fill("")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.screenshot(path=str(tmp_path / f"agenda-{backend}-{width}.png"), full_page=True)
        page.wait_for_load_state("networkidle")
        assert errors == failures == [], (errors, failures)
        if backend == "postgres":
            assert not any(
                any(
                    path in url
                    for path in (
                        "/api/ai/",
                        "/google/",
                        "/idle/",
                        "/recorded-work-progress",
                        "/unassigned-work",
                    )
                )
                for _, url in traffic
            )
        (tmp_path / "agenda-observations.json").write_text(
            json.dumps(
                {
                    "backend": backend,
                    "width": width,
                    "traffic": traffic,
                    "errors": errors,
                    "failures": failures,
                }
            )
        )


def test_hosted_agenda_plan_hold_blocks_create_until_read_only_recovery(recording_runtime_url, tmp_path):
    with hosted_task_browser(recording_runtime_url, tmp_path) as (page, origin, restart):
        from playwright.sync_api import expect

        plan = page.request.post(
            origin + "/scheduled-sessions",
            data={
                "start_time": "2025-01-02T09:00:00Z",
                "end_time": "2025-01-02T10:00:00Z",
            },
        ).json()
        writes, captured = [], {}
        page.on("request", lambda req: writes.append(req.url) if req.method == "POST" else None)
        page.goto(origin + f"/agenda-preview?date=2025-01-02&entry={plan['id']}")
        page.get_by_role("button", name="Remove schedule", exact=True).click()
        review = page.get_by_role("dialog", name="Remove scheduled time?", exact=True)

        def lose_removal_ack(route):
            actual = route.fetch()
            assert actual.status == 200, actual.text()
            captured.update(actual.json())
            route.abort("failed")

        page.route("**/removal", lose_removal_ack)
        review.get_by_role("button", name="Remove scheduled time", exact=True).click()
        expect(review.get_by_role("alert")).to_contain_text("Action not confirmed")
        review.get_by_role("button", name="Close", exact=True).click()
        create = page.get_by_role("button", name="Plan session", exact=True)
        expect(create).to_be_disabled()
        restart()
        page.reload()
        expect(create).to_be_disabled()
        page.get_by_role("button", name="Check plan action (read only)", exact=True).click()
        expect(create).to_be_enabled()
        expect(page.get_by_text("Schedule removed.", exact=True)).to_be_visible()
        assert len(writes) == 1 and writes[0].endswith("/removal")
        assert page.request.get(origin + "/operations/" + captured["operation_id"]).json()["result"] == captured
