"""Built React Habits -> real FastAPI -> restricted disposable PostgreSQL (#149)."""

import os
import re
import socket
import subprocess
import sys
import time
from datetime import datetime, timedelta

import pytest
from hosted_task_browser_support import assert_hosted_navigation
from test_hosted_habits import habits_runtime_url as habits_runtime_url
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine


@pytest.mark.parametrize(
    "zone,instant,day",
    [
        ("America/Los_Angeles", "2026-11-01T06:30:00+00:00", "2026-10-31"),
        ("Pacific/Kiritimati", "2026-12-31T12:30:00+00:00", "2027-01-01"),
    ],
)
def test_built_habits_edit_log_progress_reload_restart(habits_runtime_url, tmp_path, zone, instant, day):
    if os.getenv("TIMETRACE_HABITS_BROWSER") != "1":
        pytest.skip("opt in with TIMETRACE_HABITS_BROWSER=1 after building React")
    playwright = pytest.importorskip("playwright.sync_api")
    import httpx

    expect = playwright.expect

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_HOSTED_DATABASE_URL": habits_runtime_url.render_as_string(hide_password=False),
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
            context = browser.new_context(timezone_id=zone)
            page = context.new_page()
            page.clock.set_fixed_time(datetime.fromisoformat(instant))
            errors, failures, writes = [], [], []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on(
                "response",
                lambda response: failures.append((response.status, response.url)) if response.status >= 400 else None,
            )
            page.on(
                "request",
                lambda request: (
                    writes.append((request.method, request.url, request.post_data_json))
                    if request.method not in {"GET", "HEAD"}
                    else None
                ),
            )

            def local_only(route):
                assert route.request.url.startswith(origin + "/"), "Unexpected off-origin browser request"
                route.continue_()

            page.route("**/*", local_only)
            page.goto(origin + "/habits-preview")
            page.get_by_role("button", name="New Habit", exact=True).click()
            dialog = page.get_by_role("dialog", name="Create Habit", exact=True)
            dialog.get_by_label("Habit Name", exact=True).fill("Synthetic pages")
            dialog.get_by_role("combobox", name=re.compile("^Type")).select_option("numeric")
            dialog.get_by_label("Daily Target", exact=True).fill("5")
            dialog.get_by_label("Unit", exact=True).fill("pages")
            with page.expect_response(lambda r: r.request.method == "POST" and r.url == origin + "/habits") as created:
                dialog.get_by_role("button", name="Save Habit", exact=True).click()
            assert created.value.status == 201
            saved = created.value.json()
            root = origin + f"/habits/{saved['id']}"
            card = page.get_by_role("article", name="Synthetic pages", exact=True)
            assert card.locator("time").inner_text() == day
            card.get_by_role("spinbutton", name="Amount (pages)", exact=True).fill("5")
            with page.expect_response(lambda r: r.request.method == "POST" and r.url == root + "/log") as logged:
                card.get_by_role("button", name="Save", exact=True).click()
            original = logged.value.json()
            assert original["date_str"] == day
            assert original["status"] == "completed"
            expect(card.get_by_text("Done (5 pages)", exact=True)).to_be_visible()
            # Cross midnight (and, in LA, the DST fall-back date) before editing the target.
            next_day = (datetime.fromisoformat(day) + timedelta(days=1)).date().isoformat()
            page.clock.set_fixed_time(datetime.fromisoformat(instant) + timedelta(days=1))
            page.reload()
            card.get_by_role("button", name="Edit", exact=True).click()
            dialog = page.get_by_role("dialog", name="Edit Habit", exact=True)
            dialog.get_by_label("Daily Target", exact=True).fill("10")
            with page.expect_response(lambda r: r.request.method == "PUT" and r.url == root) as edited:
                dialog.get_by_role("button", name="Save Habit", exact=True).click()
            assert edited.value.status == 200
            card.get_by_role("button", name=re.compile(re.escape(day) + ": Done$")).click()
            expect(card.get_by_text("Done (5 pages)", exact=True)).to_be_visible()
            # Exact absolute retry is an update of the same row, never a new log.
            with page.expect_response(lambda r: r.request.method == "POST" and r.url == root + "/log") as retried:
                card.get_by_role("button", name="Save", exact=True).click()
            assert retried.value.json() == original
            card.get_by_role("button", name="Today", exact=True).click()
            assert card.locator("time").inner_text() == next_day
            card.get_by_role("spinbutton", name="Amount (pages)", exact=True).fill("5")
            with page.expect_response(lambda r: r.request.method == "POST" and r.url == root + "/log") as later:
                card.get_by_role("button", name="Save", exact=True).click()
            assert later.value.json()["status"] == "in_progress"
            assert later.value.json()["id"] != original["id"]
            expected = page.request.get(root + "/stats").json()
            assert expected["goal_history"] == [
                {"effective_from": day, "target_value": 5},
                {"effective_from": next_day, "target_value": 10},
            ]
            assert expected["summary"] == {"completed": 1, "failed": 0, "skipped": 0, "total_logs": 2}
            for restart in (False, True):
                if restart:
                    first.terminate()
                    assert first.wait(timeout=15) == -15
                    replacement = launch()
                    assert replacement.pid != first.pid
                page.reload()
                expect(card.get_by_text("In progress (5 pages)", exact=True)).to_be_visible()
                page.get_by_role("button", name="Progress", exact=True).click()
                summary = page.get_by_role("article", name="Synthetic pages completeness", exact=True)
                expect(summary.get_by_text("50%", exact=True)).to_be_visible()
                page.get_by_text("Goal and log values", exact=True).click()
                expect(page.get_by_text("Target 5 · Logged 5", exact=True)).to_be_visible()
                expect(page.get_by_text("Target 10 · Logged 5", exact=True)).to_be_visible()
                assert page.request.get(root + "/stats").json() == expected
            assert errors == []
            assert failures == []
            assert [method for method, _, _ in writes] == ["POST", "POST", "PUT", "POST", "POST"]
            assert writes[0][2]["effective_from"] == day
            assert writes[2][2]["effective_from"] == next_day
            assert all("/habits" in url for _, url, _ in writes)
            assert page.get_by_role("button", name="Assistant", exact=True).count() == 0
            assert page.get_by_role("button", name="Notifications", exact=True).count() == 0
            assert_hosted_navigation(page, "Habits")
            context.close()
            browser.close()
            assert not (tmp_path / "unused.sqlite").exists()
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)
        log.close()
