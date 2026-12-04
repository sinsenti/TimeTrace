"""Built Agenda/shared Stop -> loopback FastAPI -> restricted PostgreSQL, two clients."""

import os
import re
import socket
import subprocess
import sys
import time
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone"])
@pytest.mark.parametrize("overnight", [False, True], ids=["same-day", "overnight"])
def test_agenda_reviewed_stop_disconnect_and_process_replacement(
    plan_runtime_url, pg_engine, tmp_path, overnight, width
):
    if os.getenv("TIMETRACE_STOP_BROWSER") != "1":
        pytest.skip("set TIMETRACE_STOP_BROWSER=1 after building React")
    pw = pytest.importorskip("playwright.sync_api")
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT INSERT ON {schema}.session TO {plan_runtime_url.username}")
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.mutation_operation TO {plan_runtime_url.username}")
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
        "TZ": "UTC",
    }
    # The only simulated boundary is the server timer clock. Both initial and
    # replacement processes read it; all HTTP, persistence and receipts stay real.
    clock_file = tmp_path / "timer-clock.txt"
    if overnight:
        clock_file.write_text("2025-01-01T23:50:00+00:00")
    script = f"""
import uvicorn
from datetime import datetime
from pathlib import Path
import timetrace.services.multiple_timer_service as timers
from timetrace.hosted import create_hosted_app
class Clock(datetime):
    @classmethod
    def now(cls, tz=None):
        clock = Path({str(clock_file)!r})
        return datetime.fromisoformat(clock.read_text()).astimezone(tz) if clock.exists() else datetime.now(tz)
timers.datetime = Clock
uvicorn.run(create_hosted_app(workspace_ui=True), host='127.0.0.1', port={port})
"""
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
        pytest.fail("own process unavailable")

    try:
        first = launch()
        with pw.sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path=os.getenv("TIMETRACE_TEST_CHROME", "/opt/google/chrome/chrome")
            )
            viewport = {"width": width, "height": 1000}
            a = browser.new_context(timezone_id="UTC", viewport=viewport)
            b = browser.new_context(timezone_id="UTC", viewport=viewport)
            page, other = a.new_page(), b.new_page()
            errors = []
            stop_writes = []
            page.on(
                "request",
                lambda request: (
                    stop_writes.append(request.post_data_json) if request.url.endswith("/stop-commit") else None
                ),
            )
            for tab in (page, other):
                tab.on("pageerror", lambda error: errors.append(str(error)))
                tab.route(
                    "**/*",
                    lambda route: route.continue_() if route.request.url.startswith(origin + "/") else route.abort(),
                )
            agenda_url = origin + "/agenda-preview" + ("?date=2025-01-02" if overnight else "")
            page.goto(agenda_url)
            page.get_by_role("button", name="Start unassigned", exact=True).click()
            pw.expect(page.get_by_role("button", name="Stop & record", exact=True)).to_be_enabled()
            other.goto(agenda_url)
            pw.expect(other.get_by_role("button", name="Stop & record", exact=True)).to_be_enabled()
            # Preparation pauses at the cutoff; the second client sees that exact review.
            if overnight:
                clock_file.write_text("2025-01-02T00:10:00+00:00")
            page.get_by_role("button", name="Stop & record", exact=True).click()
            dialog = page.get_by_role("dialog", name="Review Stop", exact=True)
            pw.expect(dialog.get_by_role("button", name="Save actual time", exact=True)).to_be_enabled()
            prepared = page.request.get(origin + "/timers").json()["timers"][0]
            assert prepared["state"] == "paused"
            assert b.request.get(origin + "/timers").json()["timers"][0]["stop_review"] == prepared["stop_review"]
            captured = {}

            def lose_ack(route):
                captured["payload"] = route.request.post_data_json
                actual = route.fetch()
                assert actual.status == 200
                captured["result"] = actual.json()
                route.abort("connectionfailed")

            page.route("**/stop-commit", lose_ack)
            dialog.get_by_role("button", name="Save actual time", exact=True).click()
            pw.expect(dialog.get_by_role("button", name="Check operation (read only)", exact=True)).to_be_visible()
            assert captured["result"]["recorded_work_ids"]
            # Kill/relaunch our real server before any readback. A different browser/client
            # recovers the original committed receipt, not a reconstruction from current state.
            first.terminate()
            assert first.wait(timeout=15) == -15
            replacement = launch()
            assert replacement.pid != first.pid
            operation_id = captured["payload"]["operation_id"]
            receipt = b.request.get(origin + "/operations/" + operation_id).json()
            assert receipt["result"] == captured["result"]
            dialog.get_by_role("button", name="Check operation (read only)", exact=True).click()
            pw.expect(dialog.get_by_role("status")).to_contain_text("Stop confirmed. Saved 1 recorded interval.")
            dialog.get_by_role("button", name="Close — inspect operation", exact=True).click()
            pw.expect(dialog).not_to_be_visible()
            assert len(stop_writes) == 1  # Recovery is GET-only, never a repeated approval.
            page.reload()
            other.reload()
            pw.expect(page.get_by_role("button", name="Stop & record", exact=True)).to_have_count(0)
            pw.expect(other.get_by_role("button", name="Stop & record", exact=True)).to_have_count(0)
            result = captured["result"]
            work = b.request.get(origin + "/recorded-work/" + result["recorded_work_ids"][0]).json()
            assert work["task_id"] is None and work["scheduled_session_id"] is None
            if overnight:
                assert work["start_time"] == "2025-01-01T23:50:00Z"
                assert work["end_time"] == "2025-01-02T00:10:00Z"
                assert work["duration_seconds"] == 1200
            recorded = page.get_by_role("button", name=re.compile("Recorded work.*Unassigned"), include_hidden=True)
            if width == 1440:
                group = page.locator(".ledger-group").filter(has=recorded)
                pw.expect(group).to_have_count(1)
                if group.get_attribute("open") is None:
                    group.locator("summary").click()
            if overnight:
                pw.expect(recorded).to_contain_text("Carry-in")
            recorded.click()
            saved = page.get_by_role("region", name="Recorded work details", exact=True)
            pw.expect(saved).to_contain_text(work["id"])
            assert saved.locator("time").nth(0).get_attribute("datetime") == work["start_time"]
            assert saved.locator("time").nth(1).get_attribute("datetime") == work["end_time"]
            assert work["start_time"] == prepared["segments"][0]["start_time"].replace("+00:00", "Z")
            assert work["end_time"] == prepared["stop_review"]["cutoff"].replace("+00:00", "Z")
            report = b.request.post(
                origin + "/analytics/query",
                data={
                    "query": {
                        "source": "recorded_work",
                        "measure": "elapsed_recorded_time",
                        "date_range": {"preset": "custom", "start_date": "2025-01-01", "end_date": "2025-01-01"}
                        if overnight
                        else {"preset": "today"},
                    }
                },
            )
            assert report.status == 200, report.text()
            assert report.json()["meta"]["cohort_count"] == 1
            if overnight:
                # Calendar deliberately keeps its start-window cohort, unlike Agenda.
                with other.expect_response(lambda response: "/agenda?" in response.url) as calendar_read:
                    other.goto(origin + "/calendar-preview?date=2025-01-02&view=timeGridDay")
                assert parse_qs(urlsplit(calendar_read.value.url).query) == {
                    "start": ["2025-01-02T00:00:00.000Z"],
                    "end": ["2025-01-03T00:00:00.000Z"],
                    "legacy_cohort": ["start"],
                    "include_task_titles": ["true"],
                }
                assert calendar_read.value.status == 200
                assert report.json()["meta"]["physical_cohort_seconds"] == 1200
                assert work["id"] not in [row["id"] for row in calendar_read.value.json()["items"]]
                # Reports retain whole-interval, local-start-day ownership; Agenda
                # showing a carry-in does not credit it to its Stop day as well.
                stop_day_report = b.request.post(
                    origin + "/analytics/query",
                    data={
                        "query": {
                            "source": "recorded_work",
                            "measure": "elapsed_recorded_time",
                            "date_range": {"preset": "custom", "start_date": "2025-01-02", "end_date": "2025-01-02"},
                        }
                    },
                )
                assert stop_day_report.status == 200, stop_day_report.text()
                assert stop_day_report.json()["meta"]["cohort_count"] == 0
                clock_file.unlink()
                page.goto(origin + "/agenda-preview")
            # A second timer reviews an explicit same-task plan. Another online client
            # changes that plan after approval; the stale review must not save work.
            page.unroute("**/stop-commit")
            task = a.request.post(origin + "/api/tasks", data={"title": "Reviewed coast"}).json()
            now = datetime.now(UTC)
            plan = a.request.post(
                origin + "/scheduled-sessions",
                data={
                    "task_id": task["id"],
                    "start_time": (now - timedelta(hours=1)).isoformat(),
                    "end_time": (now + timedelta(hours=1)).isoformat(),
                },
            ).json()
            started = a.request.post(
                origin + "/timers", data={"operation_id": "linked-review-start", "task_id": task["id"]}
            ).json()
            page.reload()
            page.get_by_role("button", name="Stop & record", exact=True).click()
            dialog = page.get_by_role("dialog", name="Review Stop", exact=True)
            dialog.get_by_text("Schedule options", exact=False).click()
            dialog.get_by_label("Plan for optional Stop action", exact=True).select_option(plan["id"])
            pw.expect(dialog).to_contain_text("Original plan:")
            changed = b.request.put(
                origin + "/scheduled-sessions/" + plan["id"],
                data={
                    "expected_revision": plan["revision"],
                    "start_time": plan["start_time"],
                    "end_time": (now + timedelta(hours=2)).isoformat(),
                },
            )
            assert changed.status == 200
            with page.expect_response(lambda response: response.url.endswith("/stop-commit")) as rejected:
                dialog.get_by_role("button", name="Save work and fit schedule", exact=True).click()
            assert rejected.value.status == 409
            assert rejected.value.json()["code"] == "revision_stale"
            assert b.request.get(origin + "/timers/" + started["timer"]["id"]).json()["state"] == "paused"
            dialog.get_by_role("button", name="Close — inspect operation", exact=True).click()
            # Reopen the same paused cutoff, explicitly choose the new revision and approve.
            page.get_by_role("button", name="Stop & record", exact=True).click()
            dialog = page.get_by_role("dialog", name="Review Stop", exact=True)
            dialog.get_by_text("Schedule options", exact=False).click()
            dialog.get_by_label("Plan for optional Stop action", exact=True).select_option(plan["id"])
            pw.expect(dialog).to_contain_text("Original plan:")
            with page.expect_response(lambda response: response.url.endswith("/stop-commit")) as fitted:
                dialog.get_by_role("button", name="Save work and fit schedule", exact=True).click()
            assert fitted.value.status == 200
            fitted_result = fitted.value.json()
            pw.expect(dialog).not_to_be_visible()
            fitted_work = b.request.get(origin + "/recorded-work/" + fitted_result["recorded_work_ids"][0]).json()
            assert fitted_work["scheduled_session_id"] == plan["id"]
            current = b.request.get(origin + "/scheduled-sessions/" + plan["id"]).json()
            assert current["original_start"] == plan["original_start"]
            assert current["original_end"] == plan["original_end"]
            assert current["start_time"] == fitted_work["start_time"]
            assert current["end_time"] == fitted_work["end_time"]
            assert b.request.get(origin + "/recorded-work/" + work["id"]).json() == work
            assert errors == []
            a.close()
            b.close()
            browser.close()
            assert not (tmp_path / "unused.sqlite").exists()
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)
        log.close()
