"""Opt-in built React -> live FastAPI -> restricted real PostgreSQL, with no success fakes."""

import os
import re
import socket
import subprocess
import sys
import time

import httpx
import pytest
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_hosted_native_plans import seed_linked_work
from test_postgres_spike import pg_engine as pg_engine


@pytest.mark.parametrize("creation_mode", ["calendar", "agenda"])
def test_built_calendar_agenda_native_plan_roundtrip(plan_runtime_url, pg_engine, tmp_path, creation_mode):
    if os.getenv("TIMETRACE_PLAN_BROWSER") != "1":
        pytest.skip("set TIMETRACE_PLAN_BROWSER=1 after building React")
    pw = pytest.importorskip("playwright.sync_api")
    # The integrated shell also supports date-only events; retain the restricted runtime role.
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(
            f"GRANT INSERT, UPDATE, DELETE ON {schema}.local_all_day_event TO {plan_runtime_url.username}"
        )
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_HOSTED_DATABASE_URL": plan_runtime_url.render_as_string(hide_password=False),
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
        pytest.fail("own scratch process did not become ready")

    try:
        first = launch()
        with pw.sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path=os.getenv("TIMETRACE_TEST_CHROME", "/opt/google/chrome/chrome")
            )
            context = browser.new_context(timezone_id="UTC")
            page = context.new_page()
            errors, failed, writes = [], [], []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on(
                "response",
                lambda response: failed.append((response.status, response.url)) if response.status >= 400 else None,
            )
            page.on(
                "request",
                lambda request: (
                    writes.append((request.method, request.url)) if request.method not in {"GET", "HEAD"} else None
                ),
            )

            def local_only(route):
                assert route.request.url.startswith(origin + "/"), "Unexpected off-origin request"
                route.continue_()

            page.route("**/*", local_only)
            # Tasks create is the qualified predecessor; no domain fixture creates the plan.
            page.goto(origin + "/tasks-preview")
            page.get_by_role("button", name="Create task", exact=True).click()
            page.get_by_label("Task title", exact=True).fill("Observe coast")
            page.get_by_role("button", name="Save task", exact=True).click()
            page.get_by_role("button", name="Edit Observe coast", exact=True).wait_for()
            page.goto(origin + f"/{creation_mode}-preview?date=2090-05-04&view=timeGridDay")
            timers = page.get_by_role("heading", name="Active timers", exact=True)
            if creation_mode == "calendar":
                grid = page.locator(".calendar-grid .fc")
                pw.expect(grid).to_be_visible()
                totals = page.locator("#calendar-totals")
                pw.expect(totals.locator(":scope > summary")).to_contain_text(re.compile(r"Day total"))
                pw.expect(totals).not_to_have_attribute("open", "")
                summary = page.locator(".calendar-timer-panel > summary")
                pw.expect(summary).to_have_text("Timers")
                pw.expect(timers).not_to_be_visible()
                bounds = grid.bounding_box()
                totals_bounds = totals.bounding_box()
                timer_bounds = page.locator(".calendar-timer-panel").bounding_box()
                viewport = page.viewport_size
                assert bounds and totals_bounds and timer_bounds and viewport
                # Keep the original chrome budget, excluding only the restored one-line Totals
                # strip (#174). At 1280×720 it adds 33px to the previous 204px grid offset.
                assert 0 < totals_bounds["height"] <= 36
                assert 0 < timer_bounds["height"] <= 48  # One compact 44px control, not a banner.
                assert totals_bounds["y"] + totals_bounds["height"] <= bounds["y"]
                assert bounds["y"] - totals_bounds["height"] < viewport["height"] * 0.3
                visible_height = min(bounds["y"] + bounds["height"], viewport["height"]) - max(bounds["y"], 0)
                assert visible_height >= viewport["height"] * 0.5
                # The restored desktop rail shares the width with the calendar, as in SQLite.
                assert bounds["width"] >= viewport["width"] * 0.6
                rail = page.locator("#calendar-planning").bounding_box()
                assert rail is not None and bounds["x"] >= rail["x"] + rail["width"]
                summary.click()
                pw.expect(timers).to_be_visible()
                summary.click()
                pw.expect(timers).not_to_be_visible()
                pw.expect(grid).to_be_visible()
                collapsed = grid.bounding_box()
                assert collapsed is not None and collapsed["y"] == pytest.approx(bounds["y"], abs=1)
            else:
                pw.expect(timers).to_be_visible()
            page.get_by_role("button", name="Add all-day event", exact=True).click()
            event_dialog = page.get_by_role("dialog", name="New all-day event", exact=True)
            event_dialog.get_by_label("Title", exact=True).fill("Coastal all-day briefing")
            with page.expect_response(
                lambda response: response.request.method == "POST" and response.url == origin + "/all-day-events"
            ) as event_created:
                event_dialog.get_by_role("button", name="Save event", exact=True).click()
            assert event_created.value.status == 201
            pw.expect(event_dialog).not_to_be_visible()
            page.get_by_role("button", name="Plan session", exact=True).click()
            dialog = page.get_by_role("dialog", name="Plan session", exact=True)
            dialog.get_by_label("Start", exact=True).fill("2090-05-04T09:00:00")
            dialog.get_by_label("End", exact=True).fill("2090-05-04T10:00:00")
            dialog.get_by_role("button", name="Choose a task", exact=True).click()
            dialog.get_by_label("Find a task", exact=True).fill("Observe coast")
            dialog.get_by_role("button", name=re.compile("Observe coast")).click()
            dialog.get_by_label("Plan notes", exact=True).fill("Synthetic coast plan")
            with page.expect_response(
                lambda response: response.request.method == "POST" and response.url == origin + "/scheduled-sessions"
            ) as created:
                dialog.get_by_role("button", name="Add to schedule", exact=True).click()
            assert created.value.status == 201
            plan = created.value.json()
            assert plan["revision"] == 1
            dialog.get_by_role("button", name="Done", exact=True).click()
            inspector = page.get_by_role("region", name="Native plan details", exact=True)
            pw.expect(inspector).to_contain_text(plan["id"])
            pw.expect(inspector).to_contain_text("Original plan")
            initial_link = page.url
            assert "entry=" + plan["id"] in initial_link
            other_mode = "Agenda" if creation_mode == "calendar" else "Calendar"
            page.get_by_role("link", name=f"Open this plan in {other_mode}", exact=True).click()
            pw.expect(inspector).to_contain_text(plan["id"])
            assert "entry=" + plan["id"] in page.url
            calendar_link = initial_link if creation_mode == "calendar" else page.url
            agenda_link = initial_link if creation_mode == "agenda" else page.url
            # Exact link readback survives a real process replacement, not merely a new tab.
            first.terminate()
            assert first.wait(timeout=15) == -15
            replacement = launch()
            assert replacement.pid != first.pid
            page.reload()
            pw.expect(inspector).to_contain_text("Revision 1")
            # The Calendar details modal must dismiss before using an unrelated all-day control.
            details = page.get_by_role("dialog", name="Entry details", exact=True)
            edit_context = page.url
            if creation_mode == "agenda":
                pw.expect(details).to_be_in_viewport()
                details.get_by_role("button", name="Close details", exact=True).click()
            page.get_by_role(
                "button" if creation_mode == "calendar" else "link", name=re.compile("Coastal all-day briefing")
            ).click()
            briefing = page.get_by_role("dialog", name="Coastal all-day briefing", exact=True)
            pw.expect(briefing).to_contain_text("2090-05-04")
            briefing.get_by_role("button", name="Close", exact=True).click()
            if creation_mode == "agenda":
                page.goto(edit_context)
            assert page.request.get(origin + f"/scheduled-sessions/{plan['id']}").json() == plan
            page.get_by_role("button", name="Edit current schedule", exact=True).click()
            edit = page.get_by_role("dialog", name="Edit current schedule", exact=True)
            if creation_mode == "agenda":
                page.keyboard.press("Escape")
                pw.expect(edit).not_to_be_visible()
                pw.expect(details).to_be_in_viewport()
                action = details.get_by_role("button", name="Edit current schedule", exact=True)
                pw.expect(action).to_be_focused()
                action.click()
            edit.get_by_label("Start", exact=True).fill("2090-05-04T11:00:00")
            edit.get_by_label("End", exact=True).fill("2090-05-04T12:15:00")
            with page.expect_response(lambda response: response.request.method == "PUT") as edited:
                edit.get_by_role("button", name="Save current schedule", exact=True).click()
            assert edited.value.status == 200
            assert edited.value.request.post_data_json["expected_revision"] == plan["revision"]
            current = edited.value.json()
            assert current["revision"] == 2
            assert current["original_start"] == plan["original_start"]
            assert current["original_end"] == plan["original_end"]
            edit.get_by_role("button", name="Done", exact=True).click()
            page.goto(calendar_link)
            pw.expect(inspector).to_contain_text("Revision 2")
            details.get_by_role("button", name="Close details", exact=True).click()
            page.get_by_role("link", name=re.compile("Coastal all-day briefing")).click()
            briefing = page.get_by_role("dialog", name="Coastal all-day briefing", exact=True)
            pw.expect(briefing).to_contain_text("does not count as recorded work")
            briefing.get_by_role("button", name="Close", exact=True).click()
            assert page.request.get(origin + f"/scheduled-sessions/{plan['id']}").json() == current
            # A second public client wins revision 2 while this editor retains its attempt.
            page.goto(calendar_link)
            page.get_by_role("button", name="Edit current schedule", exact=True).click()
            edit = page.get_by_role("dialog", name="Edit current schedule", exact=True)
            edit.get_by_label("End", exact=True).fill("2090-05-04T13:00:00")
            competing = page.request.put(
                origin + f"/scheduled-sessions/{plan['id']}",
                data={
                    "expected_revision": 2,
                    "start_time": current["start_time"],
                    "end_time": "2090-05-04T12:30:00Z",
                },
            )
            assert competing.status == 200
            current = competing.json()
            with page.expect_response(lambda response: response.status == 409) as stale:
                edit.get_by_role("button", name="Save current schedule", exact=True).click()
            assert stale.value.json()["code"] == "revision_stale"
            edit.get_by_role("button", name="Check saved schedule (read only)", exact=True).click()
            pw.expect(edit.get_by_role("status")).to_contain_text("Your input has not been reapplied")
            assert edit.get_by_label("End", exact=True).input_value() == "2090-05-04T13:00"
            edit.get_by_role("button", name="Close", exact=True).click()
            edit.get_by_role("button", name="Discard changes", exact=True).click()
            pw.expect(inspector).to_contain_text("Revision 3")
            assert page.request.get(origin + f"/scheduled-sessions/{plan['id']}").json() == current
            linked, unrelated, _rating = seed_linked_work(pg_engine, plan)
            page.get_by_role("button", name="Remove schedule", exact=True).click()
            review = page.get_by_role("dialog", name="Remove scheduled time?", exact=True)
            pw.expect(review).to_contain_text(linked["id"])
            pw.expect(review).to_contain_text("Whole linked entry outside the plan")
            assert review.get_by_role("button", name="Delete everything", exact=True).count() == 0
            # Cancel is read-only and retains the association.
            review.get_by_role("button", name="Cancel", exact=True).click()
            assert (
                page.request.get(origin + f"/recorded-work/{linked['id']}").json()["scheduled_session_id"] == plan["id"]
            )
            page.get_by_role("button", name="Remove schedule", exact=True).click()
            review = page.get_by_role("dialog", name="Remove scheduled time?", exact=True)
            with page.expect_response(
                lambda response: response.request.method == "POST" and response.url.endswith("/removal")
            ) as removed:
                review.get_by_role("button", name="Remove schedule only — keep recorded work", exact=True).click()
            assert removed.value.status == 200
            result = removed.value.json()
            review.get_by_role("button", name="Done", exact=True).click()
            assert result["preserved_work_ids"] == [linked["id"]]
            assert page.request.get(origin + "/operations/" + result["operation_id"]).json()["result"] == result
            work = page.request.get(origin + f"/recorded-work/{linked['id']}").json()
            assert work["scheduled_session_id"] is None
            assert work["start_time"] == linked["start_time"] + "Z"
            assert work["end_time"] == linked["end_time"] + "Z"
            assert page.request.get(origin + f"/recorded-work/{unrelated['id']}").json()["scheduled_session_id"] is None
            page.goto(calendar_link)
            pw.expect(inspector.get_by_role("alert")).to_contain_text("This entry is unavailable")
            assert inspector.get_by_role("button", name="Edit current schedule", exact=True).count() == 0
            page.goto(agenda_link.split("&entry=")[0])
            pw.expect(page.get_by_text("No history or plans for this day.", exact=True)).to_be_visible()
            pw.expect(page.get_by_role("button", name="Record actual work", exact=True)).to_be_enabled()
            for name in ("Assistant", "Start working", "Extend current schedule"):
                assert page.get_by_role("button", name=name, exact=True).count() == 0
            assert errors == []
            assert failed == [
                (409, origin + f"/scheduled-sessions/{plan['id']}?scope=only_this"),
                (404, origin + f"/scheduled-sessions/{plan['id']}"),
                (404, origin + f"/agenda/legacy/{plan['id']}"),
                (404, origin + f"/recorded-work/{plan['id']}"),
            ]
            assert writes == [
                ("POST", origin + "/api/tasks"),
                ("POST", origin + "/all-day-events"),
                ("POST", origin + "/scheduled-sessions"),
                ("PUT", origin + f"/scheduled-sessions/{plan['id']}?scope=only_this"),
                ("PUT", origin + f"/scheduled-sessions/{plan['id']}?scope=only_this"),
                ("POST", origin + f"/scheduled-sessions/{plan['id']}/removal"),
            ]
            context.close()
            browser.close()
            assert not (tmp_path / "unused.sqlite").exists()
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)
        log.close()
