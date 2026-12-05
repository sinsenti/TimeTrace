"""Built existing Calendar/Agenda editors against disposable PostgreSQL; no success fakes."""

import os
import re
import socket
import subprocess
import sys
import time
from datetime import datetime

import httpx
import pytest
from hosted_task_browser_support import hosted_task_browser
from sqlmodel import Session
from test_google_calendar_plan_sync import event, plans, setup_plans
from test_google_calendar_plan_sync import google_daemon as google_daemon
from test_hosted_all_day_events import event_runtime_url as event_runtime_url
from test_hosted_calendar_shell_162_browser import sqlite_calendar_browser
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_hosted_native_plans import seed_linked_work
from test_hosted_recurring_plans import recurring_runtime_url as recurring_runtime_url
from test_hosted_recurring_plans import seed_series
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import Session as Work


def drag_time_grid_hours(page, block, hours, *, resize=False):
    # Hover alone can leave the block at the viewport edge; the initial grid scroll
    # also varies with the current hour. Make room for the drop before pressing.
    block.evaluate('el => el.scrollIntoView({block: "center", behavior: "instant"})')
    block.hover()
    source = block.locator(".fc-event-resizer-end") if resize else block
    if resize:
        source.hover()
    dy = hours * hour_height(page)
    box = source.bounding_box()
    assert box is not None
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    hits = source.evaluate(
        """(el, [x, y, endY]) => {
            const grid = el.closest('.fc-timegrid-body');
            return [el.contains(document.elementFromPoint(x, y)),
                    !!grid && grid.contains(document.elementFromPoint(x, endY))];
        }""",
        [x, y, y + dy],
    )
    assert hits == [True, True], f"Calendar gesture misses source or time grid: {hits}, {(x, y, y + dy)}"
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x, y + dy, steps=12)
    page.mouse.up()


def hour_height(page):
    def top(time):
        return page.locator(f'.fc-timegrid-slot-lane[data-time="{time}:00:00"]').bounding_box()["y"]

    return top("10") - top("09")


@pytest.mark.parametrize("backend", ["sqlite", "postgres"])
def test_built_calendar_month_move_prefills_without_writing(request, tmp_path, backend):
    if os.getenv("TIMETRACE_PLAN_BROWSER") != "1":
        pytest.skip("set TIMETRACE_PLAN_BROWSER=1 after building React")
    pw = pytest.importorskip("playwright.sync_api")
    zone = "America/New_York"
    browser = (
        hosted_task_browser(request.getfixturevalue("plan_runtime_url"), tmp_path, timezone_id=zone)
        if backend == "postgres"
        else sqlite_calendar_browser(tmp_path, 1440, timezone_id=zone)
    )
    with browser as (page, origin, _restart):
        response = page.request.post(
            origin + "/scheduled-sessions",
            data={
                "title": "Month move native plan",
                "start_time": "2090-03-11T14:00:00Z",
                "end_time": "2090-03-11T15:00:00Z",
            },
        )
        assert response.status == 201, response.text()
        plan = response.json()
        path = origin + "/scheduled-sessions/" + plan["id"]
        page.goto(origin + "/calendar-preview?date=2090-03-11&view=dayGridMonth")
        block = page.get_by_role("region", name="Calendar grid", exact=True).get_by_role(
            "link", name=re.compile("Month move native plan")
        )
        pw.expect(block).to_be_visible()
        destination = page.locator('.fc-daygrid-day[data-date="2090-03-12"]')
        block.drag_to(destination)
        edit = page.get_by_role("dialog", name="Edit current schedule", exact=True)
        pw.expect(edit).to_be_visible(timeout=5000)
        if backend == "postgres":
            assert edit.get_by_label("Start", exact=True).input_value() == "2090-03-12T09:00"
            assert edit.get_by_label("End", exact=True).input_value() == "2090-03-12T10:00"
        else:
            assert edit.get_by_label("Start date", exact=True).input_value() == "2090-03-12"
            assert edit.get_by_label("Start time", exact=True).input_value() == "09:00"
        assert page.request.get(path).json() == plan
        edit.get_by_role("button", name="Cancel", exact=True).click()
        edit.get_by_role("button", name="Discard changes", exact=True).click()
        assert page.request.get(path).json() == plan
        block.drag_to(destination)
        with page.expect_response(
            lambda response: response.request.method == "PUT" and response.url.startswith(path)
        ) as moved:
            edit.get_by_role("button", name="Save current schedule", exact=True).click()
        assert moved.value.status == 200
        if backend == "postgres":
            edit.get_by_role("button", name="Done", exact=True).click()
        saved = page.request.get(path).json()
        # Only 23 elapsed hours passed; both endpoints kept their local wall time.
        assert saved["start_time"] == "2090-03-12T13:00:00Z"
        assert saved["end_time"] == "2090-03-12T14:00:00Z"
        assert saved["original_start"] == plan["original_start"] and saved["original_end"] == plan["original_end"]


def test_built_local_calendar_accepts_detached_google_originals_following_resize(google_daemon):
    if os.getenv("TIMETRACE_PLAN_BROWSER") != "1":
        pytest.skip("set TIMETRACE_PLAN_BROWSER=1 after building React")
    pw = pytest.importorskip("playwright.sync_api")
    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = [event()]
    assert client.post("/google-calendar/sync").status_code == 200
    (original,) = plans(client)
    google.events[source["calendar_id"]][0].update(
        start={"date": "2099-03-08"}, end={"date": "2099-03-09"}, etag="date-v2"
    )
    assert client.post("/google-calendar/sync").status_code == 200
    (review,) = client.get("/google-calendar/plan-reviews").json()["reviews"]
    assert client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={"consent_token": review["consent_token"], "choice": "local", "consent": True},
    ).is_success
    (publication,) = client.get("/google-calendar/publications").json()["publications"]
    assert publication["state"] == "detached"
    path = "/scheduled-sessions/" + original["id"]
    before = client.get(path).json()
    writes = []
    provider_before = len(google.traffic)

    def to_daemon(route):
        # Bridge the browser's same-origin HTTP to the real SQLite ASGI app in the existing
        # fixture. Only the external Google provider is fake; no plan response is fabricated.
        request = route.request
        assert request.url.startswith(str(client.base_url) + "/")
        if request.method == "PUT":
            writes.append(request.url)
        response = client.request(
            request.method, request.url, content=request.post_data_buffer, headers=request.headers
        )
        route.fulfill(
            status=response.status_code,
            body=response.content,
            headers={
                key: value
                for key, value in response.headers.items()
                if key not in {"content-encoding", "content-length"}
            },
        )

    with pw.sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=os.getenv("TIMETRACE_TEST_CHROME", "/opt/google/chrome/chrome")
        )
        page = browser.new_page(timezone_id="UTC", viewport={"width": 1440, "height": 1000})
        page.route("**/*", to_daemon)
        page.goto(str(client.base_url) + "/calendar-preview?date=2099-03-08&view=timeGridDay")
        block = page.get_by_role("region", name="Calendar grid", exact=True).get_by_role(
            "link", name=re.compile("Google plan")
        )
        with page.expect_response(lambda response: response.request.method == "PUT" and path in response.url) as edited:
            drag_time_grid_hours(page, block, 1, resize=True)
        assert edited.value.status == 200
        saved = edited.value.json()
        assert saved["original_start"] == saved["start_time"] == before["start_time"]
        assert saved["original_end"] == saved["end_time"] == "2099-03-08T15:00:00Z"
        assert saved["original_end"] != before["original_end"]
        # HTTP success alone does not prove that the Calendar accepted the committed resize.
        pw.expect(page.get_by_role("status").filter(has_text="Current schedule saved.")).to_be_visible(timeout=5000)
        pw.expect(page.get_by_role("region", name="Review unconfirmed Calendar change", exact=True)).to_have_count(0)
        browser.close()
    assert client.get(path).json() == saved
    assert len(writes) == 1 and len(google.traffic) == provider_before


@pytest.mark.parametrize("backend", ["sqlite", "postgres"])
def test_built_calendar_end_resize_saves_directly(request, tmp_path, backend):
    if os.getenv("TIMETRACE_PLAN_BROWSER") != "1":
        pytest.skip("set TIMETRACE_PLAN_BROWSER=1 after building React")
    pw = pytest.importorskip("playwright.sync_api")
    browser = (
        hosted_task_browser(request.getfixturevalue("plan_runtime_url"), tmp_path, width=1440)
        if backend == "postgres"
        else sqlite_calendar_browser(tmp_path, 1440)
    )
    with browser as (page, origin, _restart):
        response = page.request.post(
            origin + "/scheduled-sessions",
            data={
                "title": "Resize native plan",
                "start_time": "2090-05-04T09:00:00.123456Z",
                "end_time": "2090-05-04T10:00:00Z",
            },
        )
        assert response.status == 201, response.text()
        plan = response.json()
        path = origin + "/scheduled-sessions/" + plan["id"]
        page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
        block = page.get_by_role("region", name="Calendar grid", exact=True).get_by_role(
            "link", name=re.compile("Resize native plan")
        )
        with page.expect_response(
            lambda response: response.request.method == "PUT" and response.url.startswith(path), timeout=6000
        ) as resize:
            drag_time_grid_hours(page, block, 1, resize=True)
        assert resize.value.status == 200
        pw.expect(page.get_by_role("dialog")).to_have_count(0)
        saved = page.request.get(path).json()
        assert saved["start_time"] == plan["start_time"]
        assert saved["end_time"] == "2090-05-04T11:00:00Z"
        assert saved["revision"] == plan["revision"] + 1
        assert saved["original_start"] == plan["original_start"] and saved["original_end"] == plan["original_end"]


@pytest.mark.parametrize(
    "fault",
    [
        "changed-before-read",
        "race",
        "lost-ack",
        "changed-selection",
        "wrong-original",
        "fractional-ack",
        "equivalent-ack",
    ],
)
def test_built_calendar_resize_never_retargets_or_replays(plan_runtime_url, pg_engine, tmp_path, fault):
    if os.getenv("TIMETRACE_PLAN_BROWSER") != "1":
        pytest.skip("set TIMETRACE_PLAN_BROWSER=1 after building React")
    pw = pytest.importorskip("playwright.sync_api")
    with hosted_task_browser(plan_runtime_url, tmp_path, width=1440) as (page, origin, restart):

        def create(title, start, end):
            res = page.request.post(
                origin + "/scheduled-sessions", data={"title": title, "start_time": start, "end_time": end}
            )
            assert res.status == 201, res.text()
            return res.json()

        plan = create("Resize target", "2090-05-04T09:00:00.123456Z", "2090-05-04T10:00:00Z")
        other = create("Other plan", "2090-05-04T12:00:00Z", "2090-05-04T13:00:00Z")
        path = origin + "/scheduled-sessions/" + plan["id"]
        grid = page.get_by_role("region", name="Calendar grid", exact=True)
        block = grid.get_by_role("link", name=re.compile("Resize target"))
        details = page.get_by_role("dialog", name="Entry details", exact=True)
        calendar = origin + "/calendar-preview?date=2090-05-04&view=timeGridDay"
        page.goto(calendar)
        block.hover()
        original_height = block.bounding_box()["height"]
        reads, writes = [], []

        def competing_edit():
            competed = page.request.put(
                path,
                data={
                    "expected_revision": plan["revision"],
                    "start_time": plan["start_time"],
                    "end_time": "2090-05-04T10:30:00Z",
                },
            )
            assert competed.status == 200, competed.text()

        def boundary(route):
            if route.request.method == "GET":
                reads.append(route.request.url)
                if fault == "changed-selection":
                    actual = route.fetch()
                    assert actual.status == 200
                    grid.get_by_role("link", name=re.compile("Other plan")).click()
                    route.fulfill(response=actual)
                    return
            if route.request.method == "PUT":
                assert reads, "A range response alone cannot authorize a resize"
                assert route.request.post_data_json["expected_revision"] == plan["revision"]
                if fault == "race":
                    competing_edit()
                actual = route.fetch()
                writes.append(actual.status)
                if fault == "lost-ack":
                    assert actual.status == 200
                    grid.get_by_role("link", name=re.compile("Other plan")).click()
                    route.abort("failed")
                elif fault == "wrong-original":
                    # Corrupt only the acknowledgment; PostgreSQL's saved original remains intact.
                    result = actual.json()
                    route.fulfill(response=actual, json={**result, "original_end": result["end_time"]})
                elif fault in {"fractional-ack", "equivalent-ack"}:
                    result = actual.json()
                    assert result["start_time"] == "2090-05-04T09:00:00.123456Z"
                    result["start_time"] = "2090-05-04T14:30:00.123456+05:30"
                    if fault == "fractional-ack":
                        result["start_time"] = "2090-05-04T14:30:00.123457+05:30"
                    else:
                        result["original_start"] = "2090-05-04T14:30:00.123456+05:30"
                        result["original_end"] = "2090-05-04T10:00:00.000000+00:00"
                    route.fulfill(response=actual, json=result)
                else:
                    route.fulfill(response=actual)
                return
            route.continue_()

        page.route(re.compile(re.escape(path) + r"(?:\?.*)?$"), boundary)
        if fault == "changed-before-read":
            competing_edit()
        drag_time_grid_hours(page, block, 1, resize=True)
        if fault in {"changed-selection", "lost-ack"}:
            pw.expect(details).to_contain_text(other["id"])
            pw.expect(page).to_have_url(re.compile("entry=" + other["id"]))
            details.get_by_role("button", name="Close details", exact=True).click()
        if fault in {"race", "lost-ack", "wrong-original", "fractional-ack"}:
            recovery = page.get_by_role("region", name="Review unconfirmed Calendar change", exact=True)
            pw.expect(recovery).to_be_visible()
            assert abs(block.bounding_box()["height"] - original_height) < 1  # Never leave optimistic geometry behind.
            if fault in {"lost-ack", "wrong-original", "fractional-ack"}:
                pw.expect(recovery).to_contain_text("Resize not confirmed")
            if fault == "lost-ack":
                restart()
            recovery.get_by_role("button", name="Read latest entry (read only)", exact=True).click()
            pw.expect(recovery).to_contain_text("This read does not confirm the attempted write.")
            recovery.get_by_role("button", name="Reviewed — discard attempt", exact=True).click()
        elif fault == "changed-before-read":
            pw.expect(page.get_by_text("The selected schedule changed.", exact=False)).to_be_visible()
        elif fault == "equivalent-ack":
            pw.expect(page.get_by_text("Current schedule saved.", exact=True)).to_be_visible()
        pw.expect(page.get_by_role("dialog", name="Edit current schedule", exact=True)).to_have_count(0)
        assert (
            writes
            == {
                "changed-before-read": [],
                "race": [409],
                "lost-ack": [200],
                "changed-selection": [],
                "wrong-original": [200],
                "fractional-ack": [200],
                "equivalent-ack": [200],
            }[fault]
        )
        if fault == "changed-selection":
            assert page.request.get(path).json() == plan
        else:
            saved = page.request.get(path).json()
            assert saved["revision"] == plan["revision"] + 1
            assert saved["original_end"] == plan["original_end"]
            assert saved["end_time"] == (
                "2090-05-04T11:00:00Z"
                if fault in {"lost-ack", "wrong-original", "fractional-ack", "equivalent-ack"}
                else "2090-05-04T10:30:00Z"
            )
        assert page.request.get(origin + "/scheduled-sessions/" + other["id"]).json() == other


def test_built_calendar_gestures_leave_work_and_nonnative_entries_read_only(event_runtime_url, pg_engine, tmp_path):
    if os.getenv("TIMETRACE_PLAN_BROWSER") != "1":
        pytest.skip("set TIMETRACE_PLAN_BROWSER=1 after building React")
    pw = pytest.importorskip("playwright.sync_api")
    with Session(pg_engine) as db:
        db.add_all(
            [
                Work(
                    kind="recorded_work",
                    provenance="manual",
                    start_time=datetime(2090, 5, 4, 9),
                    end_time=datetime(2090, 5, 4, 10),
                    duration_seconds=3600,
                    notes="Saved interval",
                ),
                Work(
                    kind="legacy_uncertain",
                    start_time=datetime(2090, 5, 4, 12),
                    end_time=datetime(2090, 5, 4, 13),
                    duration_seconds=3600,
                    notes="Imported history",
                ),
            ]
        )
        db.commit()
    with hosted_task_browser(event_runtime_url, tmp_path, width=1440) as (page, origin, _restart):
        event = page.request.post(
            origin + "/all-day-events",
            data={
                "title": "Date-only notice",
                "start_date": "2090-05-04",
                "end_date": "2090-05-05",
            },
        )
        assert event.status == 201, event.text()
        writes = []
        page.on(
            "request", lambda req: writes.append(req.url) if req.method in {"POST", "PUT", "PATCH", "DELETE"} else None
        )
        page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridWeek")
        grid = page.get_by_role("region", name="Calendar grid", exact=True)
        for name in ("Recorded interval", "Uncertain legacy", "Date-only notice"):
            block = grid.get_by_role("link", name=re.compile(name, re.IGNORECASE))
            block.hover()
            pw.expect(block).not_to_have_class(re.compile("fc-event-draggable"))
            pw.expect(block.locator(".fc-event-resizer")).to_have_count(0)
            if name != "Date-only notice":
                drag_time_grid_hours(page, block, 1)
                pw.expect(page.get_by_role("dialog")).to_have_count(0)
        assert writes == []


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
            rows = page.request.get(origin + "/agenda?start=2090-05-04T00:00:00Z&end=2090-05-10T00:00:00Z").json()[
                "items"
            ]
            first, second, third, fourth, fifth, sixth = rows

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
            edit = page.get_by_role("dialog", name="Edit current schedule", exact=True)
            if mode == "calendar":
                block = plan_entries(mode)
                drag_time_grid_hours(page, block, 2)
                pw.expect(edit.get_by_label("Start", exact=True)).to_have_value("2090-05-04T11:00")
                pw.expect(edit.get_by_label("End", exact=True)).to_have_value("2090-05-04T12:00")
                assert page.request.get(origin + "/agenda/occurrences/" + first["id"]).json() == first
            else:
                plan_entries(mode).click()
                page.get_by_role("button", name="Edit current schedule", exact=True).click()
                edit.get_by_label("Start", exact=True).fill("2090-05-04T11:00:00")
                edit.get_by_label("End", exact=True).fill("2090-05-04T12:00:00")
            with page.expect_response(lambda response: response.request.method == "PUT") as moved:
                edit.get_by_role("button", name="Save current schedule", exact=True).click()
            assert moved.value.status == 200
            saved = moved.value.json()
            assert saved["id"] != first["id"] and saved["series_task_id"] == task_id
            assert saved["occurrence_start"] == "2090-05-04T09:00:00Z"
            edit.get_by_role("button", name="Done", exact=True).click()
            if mode == "calendar":
                assert "entry=" not in page.url  # Gesture ACK does not replace a selection.
                plan_entries(mode).click()
            pw.expect(inspector).to_contain_text(saved["id"])
            assert "entry=" + saved["id"] in page.url
            linked, unrelated, _rating = seed_linked_work(pg_engine, saved)
            before_work = page.request.get(origin + "/recorded-work/" + linked["id"]).json()
            before_unrelated = page.request.get(origin + "/recorded-work/" + unrelated["id"]).json()
            inspector = open_plan(second, "2090-05-05")
            if mode == "calendar":
                details.get_by_role("button", name="Close details", exact=True).click()
                block = plan_entries(mode)
                drag_time_grid_hours(page, block, 0.5, resize=True)
                pw.expect(edit.get_by_label("End", exact=True)).to_have_value("2090-05-05T10:30")
                pw.expect(edit.get_by_role("button", name="Save current schedule", exact=True)).to_be_disabled()
                pw.expect(edit.get_by_label("This occurrence", exact=True)).not_to_be_checked()
                assert page.request.get(origin + "/agenda/occurrences/" + second["id"]).json() == second
            else:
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
            if mode == "calendar":
                # Explicit local scope saves only the hit occurrence, not the next projection.
                open_plan(fifth, "2090-05-08")
                details.get_by_role("button", name="Close details", exact=True).click()
                block = plan_entries(mode)
                drag_time_grid_hours(page, block, 0.5, resize=True)
                edit.get_by_label("This occurrence", exact=True).check()
                edit.get_by_role("button", name="Save current schedule", exact=True).click()
                edit.get_by_role("button", name="Done", exact=True).click()
                exact = page.request.get(origin + "/agenda/occurrences/" + fifth["id"]).json()
                assert exact["id"] != fifth["id"] and exact["occurrence_start"] == fifth["occurrence_start"]
                assert exact["end_time"] == "2090-05-08T11:00:00Z"
                assert (
                    page.request.get(origin + "/agenda/occurrences/" + sixth["id"]).json()["end_time"]
                    == "2090-05-09T10:30:00Z"
                )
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
            if mode == "calendar":
                details.get_by_role("button", name="Close details", exact=True).click()
                block = plan_entries(mode)
                drag_time_grid_hours(page, block, 0.5, resize=True)
                pw.expect(edit.get_by_label("End", exact=True)).to_have_value("2090-05-07T11:00")
                edit.get_by_label("This occurrence", exact=True).check()
            else:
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
