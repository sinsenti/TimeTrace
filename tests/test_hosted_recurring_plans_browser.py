"""Built existing Calendar/Agenda editors against disposable PostgreSQL; no success fakes."""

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
from test_hosted_recurring_plans import recurring_runtime_url as recurring_runtime_url
from test_hosted_recurring_plans import seed_series
from test_postgres_spike import pg_engine as pg_engine


@pytest.mark.parametrize("mode", ["calendar", "agenda"])
def test_built_recurring_occurrence_move_resize_skip_and_reload(recurring_runtime_url, pg_engine, tmp_path, mode):
    if os.getenv("TIMETRACE_PLAN_BROWSER") != "1":
        pytest.skip("set TIMETRACE_PLAN_BROWSER=1 after building React")
    pw = pytest.importorskip("playwright.sync_api")
    task_id = seed_series(pg_engine)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_HOSTED_DATABASE_URL": recurring_runtime_url.render_as_string(hide_password=False),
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
        process = launch()
        with pw.sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path=os.getenv("TIMETRACE_TEST_CHROME", "/opt/google/chrome/chrome")
            )
            context = browser.new_context(timezone_id="UTC")
            page = context.new_page()
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))

            def local_only(route):
                assert route.request.url.startswith(origin + "/"), "Unexpected off-origin request"
                route.continue_()

            page.route("**/*", local_only)
            rows = page.request.get(origin + "/agenda?start=2090-05-04T00:00:00Z&end=2090-05-08T00:00:00Z").json()[
                "items"
            ]
            first, second, third, fourth = rows

            def plan_entries(view):
                if view == "calendar":
                    return page.get_by_role("region", name="Calendar grid", exact=True).get_by_role(
                        "link", name=re.compile("Coastal survey")
                    )
                return page.get_by_role("list", name=re.compile("^Day (timeline|entries)$")).get_by_role(
                    "button", name=re.compile("Coastal survey")
                )

            def open_plan(row, date, view=mode, expected_id=None):
                page.goto(origin + f"/{view}-preview?date={date}&view=timeGridDay&entry=" + row["id"])
                inspector = page.get_by_role("region", name="Native plan details", exact=True)
                pw.expect(inspector).to_contain_text(expected_id or row["id"])
                return inspector

            inspector = open_plan(first, "2090-05-04")
            details = page.get_by_role("dialog", name="Entry details", exact=True)
            if mode == "calendar":
                pw.expect(details).to_be_in_viewport()
                details.get_by_role("button", name="Close details", exact=True).click()
            plan_entries(mode).click()
            page.get_by_role("button", name="Edit current schedule", exact=True).click()
            edit = page.get_by_role("dialog", name="Edit current schedule", exact=True)
            edit.get_by_label("Start", exact=True).fill("2090-05-04T11:00:00")
            edit.get_by_label("End", exact=True).fill("2090-05-04T12:00:00")
            with page.expect_response(lambda response: response.request.method == "PUT") as moved:
                edit.get_by_role("button", name="Save current schedule", exact=True).click()
            assert moved.value.status == 200
            saved = moved.value.json()
            assert saved["id"] != first["id"] and saved["series_task_id"] == task_id
            assert saved["occurrence_start"] == "2090-05-04T09:00:00Z"
            edit.get_by_role("button", name="Done", exact=True).click()
            pw.expect(inspector).to_contain_text(saved["id"])
            assert "entry=" + saved["id"] in page.url
            linked, unrelated, _rating = seed_linked_work(pg_engine, saved)
            before_work = page.request.get(origin + "/recorded-work/" + linked["id"]).json()
            before_unrelated = page.request.get(origin + "/recorded-work/" + unrelated["id"]).json()
            inspector = open_plan(second, "2090-05-05")
            page.get_by_role("button", name="Edit current schedule", exact=True).click()
            edit.get_by_label("End", exact=True).fill("2090-05-05T10:30:00")
            edit.get_by_label("All future occurrences", exact=True).check()
            with page.expect_response(lambda response: response.request.method == "PUT") as resized:
                edit.get_by_role("button", name="Save current schedule", exact=True).click()
            assert resized.value.status == 200
            edit.get_by_role("button", name="Done", exact=True).click()
            assert page.request.get(origin + "/recorded-work/" + linked["id"]).json() == before_work
            assert page.request.get(origin + "/recorded-work/" + unrelated["id"]).json() == before_unrelated
            current = page.request.get(origin + "/scheduled-sessions/" + saved["id"]).json()
            assert current["start_time"] == saved["start_time"] and current["original_start"] == first["start_time"]
            # Skip preview cancellation is read-only, then an exact consented skip.
            inspector = open_plan(third, "2090-05-06")
            page.get_by_role("button", name="Remove schedule", exact=True).click()
            review = page.get_by_role("dialog", name="Remove scheduled time?", exact=True)
            pw.expect(review).to_contain_text("skips only this occurrence")
            review.get_by_role("button", name="Cancel", exact=True).click()
            assert page.request.get(origin + "/scheduled-sessions/" + third["id"]).status == 200
            page.get_by_role("button", name="Remove schedule", exact=True).click()
            with page.expect_response(lambda response: response.request.method == "POST") as skipped:
                review.get_by_role("button", name="Remove scheduled time", exact=True).click()
            assert skipped.value.status == 200
            result = skipped.value.json()
            review.get_by_role("button", name="Done", exact=True).click()
            assert page.request.get(origin + "/operations/" + result["operation_id"]).json()["result"] == result
            # Another client captures the open projection: stale attempt cannot overwrite it.
            inspector = open_plan(fourth, "2090-05-07")
            latest = page.request.get(origin + "/scheduled-sessions/" + fourth["id"]).json()
            page.get_by_role("button", name="Edit current schedule", exact=True).click()
            edit.get_by_label("End", exact=True).fill("2090-05-07T11:00:00")
            competing = page.request.put(
                origin + "/scheduled-sessions/" + fourth["id"],
                data={
                    "start_time": latest["start_time"],
                    "end_time": "2090-05-07T10:45:00Z",
                    "expected_projection_revision": latest["projection_revision"],
                },
            )
            assert competing.status == 200
            with page.expect_response(lambda response: response.status == 409) as stale:
                edit.get_by_role("button", name="Save current schedule", exact=True).click()
            assert stale.value.json()["code"] == "projection_stale"
            edit.get_by_role("button", name="Check saved schedule (read only)", exact=True).click()
            pw.expect(edit.get_by_role("status")).to_contain_text("Your input has not been reapplied")
            assert edit.get_by_label("End", exact=True).input_value() == "2090-05-07T11:00"
            edit.get_by_role("button", name="Close", exact=True).click()
            edit.get_by_role("button", name="Discard changes", exact=True).click()
            # A real process replacement retains moved anchors, skips and series duration in both pages.
            process.terminate()
            assert process.wait(timeout=15) == -15
            replacement = launch()
            assert replacement.pid != process.pid
            for view in ("calendar", "agenda"):
                inspector = open_plan(first, "2090-05-04", view, expected_id=saved["id"])
                pw.expect(inspector).to_contain_text(saved["id"])
                assert page.request.get(origin + "/agenda/occurrences/" + first["id"]).json() == current
                page.goto(origin + f"/{view}-preview?date=2090-05-06&view=timeGridDay")
                assert "entry=" not in page.url
                if view == "calendar":
                    pw.expect(details).to_have_count(0)
                else:
                    pw.expect(inspector).to_be_visible()
                    pw.expect(inspector.get_by_role("heading")).to_have_text(["Entry details"])
                    pw.expect(inspector.get_by_role("button")).to_have_count(0)
                pw.expect(plan_entries(view)).to_have_count(0)
                assert third["id"] not in [
                    row["id"]
                    for row in page.request.get(
                        origin + "/agenda?start=2090-05-06T00:00:00Z&end=2090-05-07T00:00:00Z"
                    ).json()["items"]
                ]
            assert page.request.get(origin + "/recorded-work/" + linked["id"]).json() == before_work
            assert page.request.get(origin + "/recorded-work/" + unrelated["id"]).json() == before_unrelated
            assert errors == []
            context.close()
            browser.close()
            assert not (tmp_path / "unused.sqlite").exists()
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)
        log.close()
