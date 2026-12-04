"""Native Calendar selections through built React, real FastAPI and both stores."""

import os
from urllib.parse import urlparse

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_calendar_shell_162_browser import sqlite_calendar_browser
from test_hosted_manual_recording import recording_runtime_url as recording_runtime_url
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


@pytest.fixture
def range_width():
    return 1440


@pytest.fixture
def range_timezone():
    return "UTC"


@pytest.fixture(params=["sqlite", "postgres"])
def range_browser(request, tmp_path, range_width, range_timezone):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("opt in to built browser workflows")
    pw = pytest.importorskip("playwright.sync_api")
    backend = request.param
    if backend == "postgres":
        url = request.getfixturevalue("recording_runtime_url")
        schema = url.query["options"].split("search_path=")[1].split()[0]
        with request.getfixturevalue("pg_engine").begin() as conn:
            conn.exec_driver_sql(f"GRANT INSERT ON {schema}.local_all_day_event TO {url.username}")
        browser = hosted_task_browser(
            url, tmp_path, width=range_width, has_touch=range_width == 390, timezone_id=range_timezone
        )
    else:
        browser = sqlite_calendar_browser(tmp_path, range_width, timezone_id=range_timezone)
    with browser as (page, origin, restart):
        writes = []

        def observe(req):
            if req.method not in {"GET", "HEAD"}:
                writes.append((req.method, urlparse(req.url).path))

        page.on("request", observe)
        yield page, origin, restart, pw.expect, writes


def slot(page, time):
    return page.locator(f'.fc-timegrid-slot-lane[data-time="{time}:00"]')


def drag(page, source, destination):
    source.scroll_into_view_if_needed()
    end = destination.bounding_box()
    start = source.bounding_box()
    assert start and end
    fraction = 0.5
    page.mouse.move(start["x"] + start["width"] * fraction, start["y"] + start["height"] / 2)
    page.mouse.down()
    page.mouse.move(end["x"] + end["width"] * fraction, end["y"] + end["height"] / 2, steps=12)
    page.mouse.up()


def assert_interval(expect, dialog, start, end, *, recorded=False):
    labels = ("Recorded start", "Recorded end") if recorded else ("Start", "End")
    for label, value in zip(labels, (start, end), strict=True):
        day, time = value.split("T")
        expect(dialog.get_by_label(f"{label} date", exact=True)).to_have_value(day)
        expect(dialog.get_by_label(f"{label} time", exact=True)).to_have_value(time)


def test_future_timed_drag_opens_exact_unassigned_plan_draft_and_cancel_is_read_only(range_browser):
    page, origin, _, expect, writes = range_browser
    page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
    drag(page, slot(page, "10:00"), slot(page, "10:30"))
    draft = page.get_by_role("dialog", name="Plan session", exact=True)
    expect(draft).to_be_visible(timeout=3000)
    assert_interval(expect, draft, "2090-05-04T10:00", "2090-05-04T10:45")
    expect(draft).to_contain_text("No task")
    draft.get_by_role("button", name="Cancel", exact=True).click()
    expect(draft).not_to_be_visible()
    expect(page.get_by_role("button", name="Plan session", exact=True)).to_be_focused()
    assert writes == []


def test_elapsed_drag_reviews_overlap_and_recovers_exact_saved_work_without_replay(range_browser):
    page, origin, restart, expect, writes = range_browser
    task = page.request.post(origin + "/api/tasks", data={"title": "Selection overlap fixture"})
    assert task.ok, task.text()
    task_id = task.json()["id"]
    existing = {
        "task_id": task_id,
        "start_time": "2025-01-02T10:16:00Z",
        "end_time": "2025-01-02T10:21:00Z",
        "notes": "Earlier interval",
    }
    preview = page.request.post(origin + "/recorded-work/preview", data=existing)
    assert preview.ok, preview.text()
    work = page.request.post(
        origin + "/recorded-work",
        data={**existing, "consent_token": preview.json()["consent_token"], "operation_id": "earlier-172"},
    )
    assert work.status == 201, work.text()
    plan = page.request.post(origin + "/scheduled-sessions", data={**existing, "notes": "Separate plan"})
    assert plan.status == 201, plan.text()
    path = origin + "/calendar-preview?date=2025-01-02&view=timeGridDay"
    page.goto(path)
    for cancel in (True, False):
        drag(page, slot(page, "10:00"), slot(page, "10:30"))
        draft = page.get_by_role("dialog", name="Record actual work", exact=True)
        expect(draft).to_be_visible(timeout=3000)
        assert_interval(expect, draft, "2025-01-02T10:00", "2025-01-02T10:45", recorded=True)
        expect(draft).to_contain_text("Unassigned")
        expect(draft.get_by_label("Attach the entire interval to this plan")).to_have_count(0)
        if cancel:
            page.keyboard.press("Escape")
            expect(draft).not_to_be_visible()
            expect(page.get_by_role("button", name="Plan session", exact=True)).to_be_focused()
            assert writes == []
    suggestions = draft.get_by_role("list", name="Suggested tasks", exact=True)
    suggestions.get_by_role("button", name="Selection overlap fixture").click()
    # SQLite's compact draft previews on Save work; hosted explicitly reviews even clean ranges.
    draft.get_by_role("button", name="Preview recording" if restart else "Save work", exact=True).click()
    review = draft.get_by_role("region", name="Recording preview", exact=True)
    expect(review).to_contain_text("Earlier interval")
    expect(review).to_contain_text("No plan will be linked.")
    save = draft.get_by_role("button", name="Save recorded work", exact=True)
    expect(save).to_be_disabled()
    assert writes == [("POST", "/recorded-work/preview")]
    review.get_by_label("I reviewed the existing work and want to add this interval.", exact=True).check()
    captured = {}

    def lose_ack(route):
        result = route.fetch()
        assert result.status == 201, result.text()
        captured.update(result.json())
        route.abort("failed")

    page.route(origin + "/recorded-work", lose_ack)
    save.click()
    expect(draft.get_by_role("alert")).to_contain_text("Recording not confirmed")
    draft.get_by_role("button", name="Close to check recording", exact=True).click()
    expect(draft).not_to_be_visible()
    assert captured["task_id"] == task_id
    assert captured["scheduled_session_id"] is None
    assert captured["start_time"] == "2025-01-02T10:00:00Z"
    assert captured["end_time"] == "2025-01-02T10:45:00Z"
    # Neither backend allows another save before recovery. SQLite shows a held draft;
    # hosted leaves the visible recovery panel unobstructed.
    slot(page, "11:00").click()
    if restart:
        expect(draft).not_to_be_visible()
    else:
        expect(draft.get_by_role("button", name="Save work", exact=True)).to_be_disabled()
        draft.get_by_role("button", name="Close to check recording", exact=True).click()
    page.unroute(origin + "/recorded-work", lose_ack)
    if restart:
        restart()
    page.reload()
    page.get_by_role("button", name="Check recording operation (read only)", exact=True).click()
    expect(page.get_by_text("Recording confirmed from its saved receipt.", exact=True)).to_be_visible()
    exact = page.request.get(origin + f"/recorded-work/{captured['id']}")
    assert exact.ok, exact.text()
    assert exact.json()["scheduled_session_id"] is None
    assert exact.json()["start_time"] == captured["start_time"]
    assert exact.json()["end_time"] == captured["end_time"]
    assert page.request.get(origin + f"/scheduled-sessions/{plan.json()['id']}").json() == plan.json()
    assert page.request.get(origin + f"/api/tasks/{task_id}").json()["status"] == task.json()["status"]
    page.reload()
    expect(page.locator(f'.calendar-grid a[href*="entry={captured["id"]}"]')).to_be_visible()
    assert writes == [("POST", "/recorded-work/preview"), ("POST", "/recorded-work")]


@pytest.mark.parametrize("range_timezone", ["America/New_York"])
def test_month_click_and_drag_keep_local_boundaries_and_attach_task_only_to_draft(range_browser):
    page, origin, restart, expect, writes = range_browser
    page.goto(origin + "/calendar-preview?date=2090-05-04&view=dayGridMonth")
    first = page.locator('.fc-daygrid-day[data-date="2090-05-04"]')
    last = page.locator('.fc-daygrid-day[data-date="2090-05-05"]')
    first.click()
    draft = page.get_by_role("dialog", name="Plan session", exact=True)
    assert_interval(expect, draft, "2090-05-04T09:00", "2090-05-04T09:15")
    page.keyboard.press("Escape")
    expect(draft).not_to_be_visible()
    assert writes == []

    drag(page, first, last)
    assert_interval(expect, draft, "2090-05-04T00:00", "2090-05-06T00:00")
    expect(draft).to_contain_text("No task")
    draft.get_by_role("button", name="Create and attach task", exact=True).click()
    nested = page.get_by_role("dialog", name="Create planning task", exact=True)
    nested.get_by_label("Task title", exact=True).fill("Synthetic range task")
    nested.get_by_role("button", name="Create task", exact=True).click()
    expect(nested).to_contain_text("The selected time is not saved yet.")
    nested.get_by_role("button", name="Done", exact=True).click()
    expect(draft).to_contain_text("Task: Synthetic range task")
    assert writes == [("POST", "/api/tasks")]
    with page.expect_response(
        lambda response: response.request.method == "POST" and response.url == origin + "/scheduled-sessions"
    ) as created:
        draft.get_by_role("button", name="Add to schedule", exact=True).click()
    response = created.value
    assert response.status == 201, response.text()
    saved = response.json()
    draft.get_by_role("button", name="Done", exact=True).click()
    expect(draft).not_to_be_visible()
    page.reload()
    if restart:
        details = page.get_by_role("dialog", name="Entry details", exact=True)
        expect(details).to_contain_text(saved["id"])
        details.get_by_role("button", name="Close details", exact=True).click()
    expect(page.locator(f'.calendar-grid a[href*="entry={saved["id"]}"]').first).to_be_visible()
    exact = page.request.get(origin + f"/scheduled-sessions/{saved['id']}")
    assert exact.ok, exact.text()
    saved = exact.json()
    assert saved["start_time"] == saved["original_start"] == "2090-05-04T04:00:00Z"
    assert saved["end_time"] == saved["original_end"] == "2090-05-06T04:00:00Z"
    task = page.request.get(origin + f"/api/tasks/{saved['task_id']}").json()
    assert (task["title"], task["status"]) == ("Synthetic range task", "To Do")
    assert writes == [("POST", "/api/tasks"), ("POST", "/scheduled-sessions")]


@pytest.mark.parametrize("range_width", [390])
def test_phone_list_and_manual_drafts_stay_available_and_date_only_stays_separate(range_browser):
    page, origin, restart, expect, writes = range_browser
    created = page.request.post(
        origin + "/all-day-events",
        data={"title": "Synthetic date-only entry", "start_date": "2090-05-04", "end_date": "2090-05-05"},
    )
    assert created.status == 201, created.text()
    page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
    slot(page, "10:00").click()
    draft = page.get_by_role("dialog", name="Plan session", exact=True)
    expect(draft.get_by_label("Start", exact=True)).to_have_value("2090-05-04T10:00")
    expect(draft.get_by_label("End", exact=True)).to_have_value("2090-05-04T10:15")
    draft.get_by_role("button", name="Cancel", exact=True).click()
    expect(page.get_by_role("button", name="Go to date:")).to_be_focused()
    all_day = page.get_by_role("link", name="Synthetic date-only entry, TimeTrace · All day")
    if restart:
        all_day.tap()
    else:
        all_day.click()
    event = page.get_by_role("dialog", name="Synthetic date-only entry", exact=True)
    expect(event).to_contain_text("TimeTrace · All day · 2090-05-04")
    event.get_by_role("button", name="Close", exact=True).click()
    options_button = page.get_by_role("button", name="Calendar options", exact=True)
    options_button.click()
    options = page.get_by_role("dialog", name="Calendar options", exact=True)
    options.get_by_role("button", name="Show as list", exact=True).click()
    if restart:
        options.get_by_role("button", name="Close Calendar options", exact=True).click()
    expect(page.locator(".calendar-list").get_by_role("button", name="Synthetic date-only entry")).to_be_visible()
    options_button.click()
    options.get_by_role("button", name="Plan session", exact=True).click()
    expect(draft).to_be_visible()
    draft.get_by_role("button", name="Cancel", exact=True).click()
    options.get_by_role("button", name="Record actual work", exact=True).click()
    recording = page.get_by_role("dialog", name="Record actual work", exact=True)
    expect(recording).to_be_visible()
    recording.get_by_role("button", name="Discard draft", exact=True).click()
    expect(options.get_by_role("button", name="Record actual work", exact=True)).to_be_focused()
    assert writes == []
