"""Actual Calendar browser regressions for the three #162 review findings."""

import json
import os
import re
from datetime import UTC, datetime

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_calendar_range_172_browser import drag
from test_hosted_calendar_range_172_browser import slot as time_slot
from test_hosted_calendar_shell_162_browser import sqlite_calendar_browser
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


@pytest.fixture(params=["sqlite", "postgres"])
def calendar_browser(request, tmp_path, width):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("opt in to built Calendar browser checks")
    backend = request.param
    if backend == "postgres":
        browser = hosted_task_browser(request.getfixturevalue("plan_runtime_url"), tmp_path, width=width)
    else:
        browser = sqlite_calendar_browser(tmp_path, width)
    with browser as (page, origin, _restart):
        page.set_default_timeout(10000)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        yield page, origin, backend
        assert errors == []


@pytest.mark.parametrize("width", [1440, 390])
def test_planning_typing_replaces_history(calendar_browser, tmp_path, width):
    page, origin, backend = calendar_browser
    expect = pytest.importorskip("playwright.sync_api").expect
    page.goto(origin + "/calendar-preview?date=2090-05-03&view=timeGridDay")
    expect(page.locator(".calendar-grid .fc")).to_be_visible()
    page.get_by_role("button", name="Next", exact=True).click()
    expect(page).to_have_url(re.compile("date=2090-05-04"))
    planning = page.locator("#calendar-planning")
    if width == 390:
        planning.locator(":scope > summary").click()
    before = page.evaluate("history.length")
    search = planning.get_by_label("Find a planning task", exact=True)
    search.press_sequentially("coast")
    expect(search).to_have_value("coast")
    assert json.loads(page.evaluate("new URL(location.href).searchParams.get('planning')"))["title"] == "coast"
    assert page.evaluate("history.length") == before
    page.go_back()
    expect(page).to_have_url(re.compile("date=2090-05-03"))
    (tmp_path / "history.json").write_text(json.dumps({"backend": backend, "width": width, "history_length": before}))


@pytest.mark.parametrize("width", [1440, 390])
def test_today_recenters_even_on_current_date(calendar_browser, tmp_path, width):
    page, origin, backend = calendar_browser
    expect = pytest.importorskip("playwright.sync_api").expect
    # A browser-only clock fixes the target scroll hour; no server clock or data is changed.
    page.clock.install(time=datetime(2090, 5, 4, 16, 0, tzinfo=UTC))
    page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
    scroller = page.locator(".calendar-grid .fc-scroller-liquid-absolute")
    expect(scroller).to_be_visible()
    original_url = page.url
    original_history = page.evaluate("history.length")
    positions = []
    for _ in range(2):
        scroller.evaluate("node => { node.scrollTop = 0; }")
        assert scroller.evaluate("node => node.scrollTop") == 0
        target = page.locator('.fc-timegrid-slot-lane[data-time="15:00:00"]').evaluate(
            "node => node.getBoundingClientRect().top"
        ) - scroller.evaluate("node => node.getBoundingClientRect().top")
        # scrollToTime is clamped by the real viewport near the end of the day.
        target = min(target, scroller.evaluate("node => node.scrollHeight - node.clientHeight"))
        if width == 390:
            page.get_by_role("button", name="Go to date:").click()
            page.get_by_role("dialog", name="Go to date", exact=True).get_by_role(
                "button", name="Today", exact=True
            ).click()
        else:
            page.get_by_role("button", name="Today", exact=True).click()
        page.wait_for_function(
            "target => Math.abs(document.querySelector('.calendar-grid .fc-scroller-liquid-absolute')"
            ".scrollTop - target) < 4",
            arg=target,
            timeout=5000,
        )
        positions.append(scroller.evaluate("node => node.scrollTop"))
        assert page.url == original_url
        assert page.evaluate("history.length") == original_history
    page.screenshot(path=str(tmp_path / "today-recenter.png"))
    (tmp_path / "today.json").write_text(
        json.dumps({"backend": backend, "width": width, "scroll_positions": positions})
    )


def drop_on_time(page, title, time):
    planning = page.locator("#calendar-planning")
    target = time_slot(page, time)
    target.scroll_into_view_if_needed()
    drag(page, planning.get_by_role("link", name=title, exact=True), target)


@pytest.mark.parametrize(("width", "gesture"), [(1440, False), (390, False), (1440, True)])
@pytest.mark.parametrize("fault", ["missing-revision", "stale", "unconfirmed"])
def test_saved_schedule_status_warning_is_visible_without_replay(
    plan_runtime_url, pg_engine, tmp_path, width, gesture, fault
):
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT UPDATE ON task TO {plan_runtime_url.username}")
    expect = pytest.importorskip("playwright.sync_api").expect
    with hosted_task_browser(plan_runtime_url, tmp_path, width=width) as (page, origin, _restart):
        page.set_default_timeout(10000)
        task = page.request.post(origin + "/api/tasks", data={"title": "Review coast", "estimated_minutes": 30})
        assert task.status == 201
        task_url = origin + "/api/tasks/" + task.json()["id"]
        page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
        planning = page.locator("#calendar-planning")
        expect(page.locator(".calendar-grid .fc")).to_be_visible()
        if width == 390:
            planning.locator(":scope > summary").click()
        if not gesture:
            planning.get_by_role("button", name="Schedule Review coast", exact=True).click()
        slot = page.get_by_role("dialog", name="Choose Calendar slot", exact=True)
        writes, errors, status_results = [], [], []
        page.on("request", lambda req: writes.append([req.method, req.url]) if req.method in {"POST", "PUT"} else None)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "response",
            lambda response: (
                status_results.append(response.status)
                if response.url == task_url and response.request.method == "PUT"
                else None
            ),
        )
        interference = []

        def status_boundary(route):
            if route.request.method == "GET" and fault == "missing-revision":
                actual = route.fetch()
                assert actual.status == 200
                headers = {key: value for key, value in actual.headers.items() if key.lower() != "etag"}
                route.fulfill(response=actual, headers=headers)
            elif route.request.method == "PUT" and fault == "stale":
                latest = page.request.get(task_url)
                changed = page.request.put(
                    task_url, data={"description": "Concurrent review"}, headers={"If-Match": latest.headers["etag"]}
                )
                assert changed.status == 200
                interference.append(changed.json()["id"])
                route.continue_()  # The real server rejects the original stale If-Match.
            elif route.request.method == "PUT" and fault == "unconfirmed":
                actual = route.fetch()
                assert actual.status == 200
                status_results.append(actual.status)
                route.abort("failed")  # The real status write committed; only its acknowledgment is lost.
            else:
                route.continue_()

        page.route(task_url, status_boundary)
        with page.expect_response(
            lambda response: response.request.method == "POST" and response.url.endswith("/scheduled-sessions")
        ) as created:
            if gesture:
                drop_on_time(page, "Review coast", "10:00")
            else:
                slot.get_by_role("button", name="Schedule task in this slot", exact=True).click()
        assert created.value.status == 201
        saved = created.value.json()
        expect(slot).not_to_be_visible()
        warning = {
            "missing-revision": "Task status was not updated. The workspace revision is unavailable.",
            "stale": "Task status was not updated. The plan remains saved.",
            "unconfirmed": (
                "Task status update was not confirmed. The plan remains saved; "
                "refresh the task list to check status. No retry was sent."
            ),
        }[fault]
        notice = page.get_by_role("status").filter(has_text="Scheduled session saved.")
        expect(notice).to_have_text("Scheduled session saved. " + warning)
        expect(notice).to_be_visible()
        page.screenshot(path=str(tmp_path / "saved-schedule-warning.png"), full_page=True)
        assert status_results == ([] if fault == "missing-revision" else [409 if fault == "stale" else 200])
        # Retry only display reads. Neither a stale nor a lost status ACK replays either write.
        entry_link = page.url
        page.get_by_role("button", name="Close details", exact=True).click()
        if width == 390:
            page.get_by_role("button", name="Calendar options", exact=True).click()
        page.get_by_role("button", name="Refresh plans", exact=True).click()
        if width == 390:
            page.get_by_role("button", name="Close Calendar options", exact=True).click()
        expect(notice).to_have_text("Scheduled session saved. " + warning)
        page.unroute(task_url, status_boundary)
        page.goto(entry_link)
        expect(page.get_by_role("region", name="Native plan details", exact=True)).to_contain_text(saved["id"])
        assert (
            page.request.get(origin + "/scheduled-sessions/" + saved["id"]).json()["original_start"]
            == saved["original_start"]
        )
        assert page.request.get(task_url).json()["status"] == ("Scheduled" if fault == "unconfirmed" else "To Do")
        assert writes == [["POST", origin + "/scheduled-sessions"]] + (
            [] if fault == "missing-revision" else [["PUT", task_url]]
        )
        assert errors == []
        (tmp_path / "outcome.json").write_text(
            json.dumps(
                {
                    "width": width,
                    "gesture": gesture,
                    "fault": fault,
                    "warning": warning,
                    "writes": writes,
                    "status_results": status_results,
                    "concurrent_task_changes": interference,
                    "plan": saved["id"],
                }
            )
        )
