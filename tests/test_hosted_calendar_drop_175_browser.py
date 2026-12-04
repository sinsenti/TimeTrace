"""Planning card drops through the built Calendar and native persistence APIs."""

from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_calendar_range_172_browser import assert_interval, drag
from test_hosted_calendar_review_162_browser import calendar_browser as calendar_browser
from test_hosted_calendar_review_162_browser import drop_on_time
from test_hosted_manual_recording import recording_runtime_url as recording_runtime_url
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


def planning_card(page, title):
    planning = page.locator("#calendar-planning")
    return planning.get_by_role("link", name=title, exact=True)


@pytest.mark.parametrize("width", [1440])
def test_future_card_drop_saves_one_exact_native_plan_then_updates_status(calendar_browser, request):
    page, origin, backend = calendar_browser
    expect = pytest.importorskip("playwright.sync_api").expect
    if backend == "postgres":
        url = request.getfixturevalue("plan_runtime_url")
        with request.getfixturevalue("pg_engine").begin() as conn:
            conn.exec_driver_sql(f"GRANT UPDATE ON task TO {url.username}")
    task = page.request.post(
        origin + "/api/tasks", data={"title": "Long session", "estimated_minutes": 150, "tags": "#synthetic"}
    )
    assert task.status == 201, task.text()
    task_url = origin + "/api/tasks/" + task.json()["id"]
    page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
    expect(planning_card(page, "Long session")).to_be_visible()
    writes = []
    page.on("request", lambda req: writes.append([req.method, req.url]) if req.method in {"POST", "PUT"} else None)
    drop_on_time(page, "Long session", "10:00")
    notice = page.get_by_role("status").filter(has_text="Scheduled session saved. Task status updated to Scheduled.")
    expect(notice).to_be_visible()
    if backend == "postgres":
        saved_id = page.url.split("entry=")[-1]
    else:
        saved_id = notice.get_by_role("link").get_attribute("href").split("entry=")[-1]
    result = page.request.get(origin + "/scheduled-sessions/" + saved_id)
    assert result.ok, result.text()
    plan = result.json()
    assert plan["task_id"] == task.json()["id"]
    assert plan["start_time"] == plan["original_start"] == "2090-05-04T10:00:00Z"
    assert plan["end_time"] == plan["original_end"] == "2090-05-04T10:30:00Z"
    assert plan["tags"] == "#synthetic"
    assert page.request.get(task_url).json()["status"] == "Scheduled"
    if backend == "postgres":
        page.get_by_role("button", name="Close details", exact=True).click()
    page.reload()
    expect(page.locator(f'.calendar-grid a[href*="entry={saved_id}"]')).to_be_visible()
    assert writes == [["POST", origin + "/scheduled-sessions"], ["PUT", task_url]]


@pytest.fixture
def hosted_drop_browser(recording_runtime_url, pg_engine, tmp_path):
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT UPDATE ON task, taskstatus TO {recording_runtime_url.username}")
    expect = pytest.importorskip("playwright.sync_api").expect
    with hosted_task_browser(recording_runtime_url, tmp_path, timezone_id="America/New_York") as (
        page,
        origin,
        restart,
    ):
        page.set_default_timeout(10000)
        writes, errors = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "request",
            lambda req: (
                writes.append((req.method, urlparse(req.url).path)) if req.method not in {"GET", "HEAD"} else None
            ),
        )
        yield page, origin, restart, expect, writes
        assert errors == []


def test_drop_does_not_transition_when_scheduled_becomes_completed_after_status_read(hosted_drop_browser):
    page, origin, _, expect, writes = hosted_drop_browser
    task = page.request.post(origin + "/api/tasks", data={"title": "Status race"})
    assert task.status == 201, task.text()
    exact = origin + f"/api/tasks/{task.json()['id']}"
    statuses = origin + "/api/tasks/statuses"
    page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
    expect(planning_card(page, "Status race")).to_be_visible()
    transitions = []

    def change_after_snapshot(route):
        if writes and not transitions:
            snapshot = route.fetch(max_retries=0)
            status = next(row for row in snapshot.json() if row["name"] == "Scheduled")
            assert not status["is_completed"]
            changed = page.request.put(
                f"{statuses}/{status['id']}",
                headers={"If-Match": snapshot.headers["etag"]},
                data={"is_completed": True},
            )
            assert changed.ok, changed.text()
            assert changed.headers["etag"] != snapshot.headers["etag"]
            transitions.append(changed.json()["is_completed"])
            route.fulfill(response=snapshot)
        else:
            route.continue_()

    page.route(statuses, change_after_snapshot)
    with page.expect_response(
        lambda res: res.url == origin + "/scheduled-sessions" and res.request.method == "POST"
    ) as res:
        drop_on_time(page, "Status race", "10:00")
    plan = res.value.json()
    notice = page.get_by_role("status").filter(has_text="Scheduled session saved.")
    expect(notice).to_contain_text("Task status was not updated. The workspace changed")
    assert transitions == [True]
    assert page.request.get(exact).json()["status"] == "To Do"
    assert page.request.get(origin + f"/scheduled-sessions/{plan['id']}").json() == plan
    assert writes == [("POST", "/scheduled-sessions")]


@pytest.mark.parametrize("equivalent", [False, True], ids=["different-microsecond", "equivalent-offset"])
def test_drop_requires_exact_current_and_original_plan_ack(hosted_drop_browser, equivalent):
    page, origin, _, expect, writes = hosted_drop_browser
    task = page.request.post(origin + "/api/tasks", data={"title": "Precision drop"})
    assert task.status == 201, task.text()
    task_path = f"/api/tasks/{task.json()['id']}"
    page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
    saved = {}

    def serialize_ack(route):
        actual = route.fetch(max_retries=0)
        assert actual.status == 201, actual.text()
        saved.update(actual.json())
        ack = dict(saved)
        if equivalent:
            for field in ("start_time", "end_time", "original_start", "original_end"):
                instant = datetime.fromisoformat(ack[field]).astimezone(timezone(timedelta(hours=5, minutes=30)))
                ack[field] = instant.isoformat(timespec="microseconds")
        else:
            # Keep current time exact, but shift the acknowledged original by one microsecond.
            ack["original_end"] = (datetime.fromisoformat(ack["original_end"]) + timedelta(microseconds=1)).isoformat()
        route.fulfill(response=actual, json=ack)

    page.route(origin + "/scheduled-sessions", serialize_ack)
    drop_on_time(page, "Precision drop", "10:00")
    if equivalent:
        expect(page.get_by_role("status").filter(has_text="Task status updated to Scheduled.")).to_be_visible()
        assert writes == [("POST", "/scheduled-sessions"), ("PUT", task_path)]
    else:
        expect(page.get_by_role("alert").filter(has_text="Plan save not confirmed.")).to_be_visible()
        drop_on_time(page, "Precision drop", "11:00")
        expect(page.get_by_role("alert").filter(has_text="Nothing was sent.")).to_be_visible()
        assert writes == [("POST", "/scheduled-sessions")]
    assert page.request.get(origin + task_path).json()["status"] == ("Scheduled" if equivalent else "To Do")
    assert page.request.get(origin + f"/scheduled-sessions/{saved['id']}").json() == saved


def test_elapsed_drop_opens_reviewed_assigned_recording_with_no_plan_or_status_write(hosted_drop_browser):
    page, origin, _, expect, writes = hosted_drop_browser
    task = page.request.post(origin + "/api/tasks", data={"title": "Elapsed fixture", "tags": "#elapsed"})
    assert task.status == 201, task.text()
    page.goto(origin + "/calendar-preview?date=2025-01-02&view=timeGridDay")
    draft = page.get_by_role("dialog", name="Record actual work", exact=True)
    for cancel in (True, False):
        drop_on_time(page, "Elapsed fixture", "10:00")
        assert_interval(expect, draft, "2025-01-02T10:00", "2025-01-02T10:15", recorded=True)
        expect(draft).to_contain_text("Elapsed fixture")
        if cancel:
            draft.get_by_role("button", name="Discard draft", exact=True).click()
            expect(draft).not_to_be_visible()
            expect(page.get_by_role("button", name="Schedule Elapsed fixture", exact=True)).to_be_focused()
        assert writes == []
    draft.get_by_role("button", name="Preview recording", exact=True).click()
    expect(draft.get_by_role("region", name="Recording preview", exact=True)).to_contain_text("No plan will be linked.")
    assert writes == [("POST", "/recorded-work/preview")]
    with page.expect_response(
        lambda response: response.url == origin + "/recorded-work" and response.request.method == "POST"
    ) as response:
        draft.get_by_role("button", name="Save recorded work", exact=True).click()
    assert response.value.status == 201, response.value.text()
    saved = response.value.json()
    exact = page.request.get(origin + f"/recorded-work/{saved['id']}").json()
    assert exact["task_id"] == task.json()["id"]
    assert exact["scheduled_session_id"] is None
    assert exact["start_time"] == "2025-01-02T15:00:00Z"
    assert exact["end_time"] == "2025-01-02T15:15:00Z"
    assert exact["tags"] == "#elapsed"
    assert page.request.get(origin + f"/api/tasks/{exact['task_id']}").json()["status"] == "To Do"
    assert writes == [("POST", "/recorded-work/preview"), ("POST", "/recorded-work")]


def test_month_drop_uses_target_day_at_nine_local_and_recurring_cards_are_ineligible(hosted_drop_browser):
    page, origin, _, expect, writes = hosted_drop_browser
    task = page.request.post(origin + "/api/tasks", data={"title": "Month fixture", "estimated_minutes": 45})
    assert task.status == 201, task.text()
    series = page.request.post(
        origin + "/api/tasks",
        data={
            "title": "Recurring fixture",
            "is_recurring": True,
            "recurrence_rule": "daily",
            "assigned_date": "2090-05-04",
            "estimated_minutes": 60,
            "recurrence_timezone": "UTC",
        },
    )
    assert series.status == 201, series.text()
    page.goto(origin + "/calendar-preview?date=2090-05-04&view=dayGridMonth")
    target = page.locator('.fc-daygrid-day[data-date="2090-05-06"]')
    recurring_card = planning_card(page, "Recurring fixture")
    expect(page.get_by_role("button", name="Schedule Recurring fixture", exact=True)).to_be_disabled()
    expect(recurring_card.locator("xpath=ancestor::li").locator("[data-calendar-drag]")).to_have_count(0)
    drag(page, recurring_card, target)
    assert writes == []
    with page.expect_response(
        lambda response: response.url == origin + "/scheduled-sessions" and response.request.method == "POST"
    ) as response:
        drag(page, planning_card(page, "Month fixture"), target)
    assert response.value.status == 201, response.value.text()
    saved = response.value.json()
    expect(page.get_by_role("dialog", name="Entry details")).to_contain_text(saved["id"])
    assert saved["start_time"] == saved["original_start"] == "2090-05-06T13:00:00Z"
    assert saved["end_time"] == saved["original_end"] == "2090-05-06T13:45:00Z"
    assert saved["task_id"] == task.json()["id"]
    assert writes == [("POST", "/scheduled-sessions"), ("PUT", f"/api/tasks/{saved['task_id']}")]


def test_drop_of_card_made_recurring_concurrently_is_refused_without_persisting_plan(hosted_drop_browser):
    page, origin, _, expect, writes = hosted_drop_browser
    task = page.request.post(origin + "/api/tasks", data={"title": "Refused fixture", "estimated_minutes": 45})
    assert task.status == 201, task.text()
    task_id = task.json()["id"]
    task_url = origin + f"/api/tasks/{task_id}"
    page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
    expect(planning_card(page, "Refused fixture")).to_be_visible()
    latest = page.request.get(task_url)
    changed = page.request.put(
        task_url,
        headers={"If-Match": latest.headers["etag"]},
        data={
            "is_recurring": True,
            "recurrence_rule": "daily",
            "assigned_date": "2090-05-04",
            "recurrence_timezone": "UTC",
        },
    )
    assert changed.status == 200, changed.text()
    day = origin + "/agenda?start=2090-05-04T00:00:00Z&end=2090-05-05T00:00:00Z"
    before = page.request.get(day).json()["items"]
    with page.expect_response(
        lambda response: response.url == origin + "/scheduled-sessions" and response.request.method == "POST"
    ) as response:
        drop_on_time(page, "Refused fixture", "10:00")
    assert response.value.status == 400, response.value.text()
    warning = page.get_by_role("alert").filter(has_text="Hosted native planning does not yet support recurrence.")
    expect(warning).to_be_visible()
    page.get_by_role("button", name="Refresh plans", exact=True).click()
    page.reload()
    assert page.request.get(day).json()["items"] == before
    assert page.request.get(task_url).json()["status"] == "To Do"
    assert writes == [("POST", "/scheduled-sessions")]


def test_dropped_plan_lost_ack_keeps_status_untouched_and_recovers_without_replay(hosted_drop_browser):
    page, origin, restart, expect, writes = hosted_drop_browser
    task = page.request.post(origin + "/api/tasks", data={"title": "Lost fixture"})
    assert task.status == 201, task.text()
    page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
    captured = {}

    def lose_ack(route):
        response = route.fetch()
        assert response.status == 201, response.text()
        captured.update(response.json())
        route.abort("failed")

    page.route(origin + "/scheduled-sessions", lose_ack)
    drop_on_time(page, "Lost fixture", "10:00")
    warning = page.get_by_role("alert").filter(has_text="Plan save not confirmed.")
    expect(warning).to_have_text(
        "Plan save not confirmed. Use Plan session to check the saved day. Task status was not changed."
    )
    expect(warning).to_be_visible()
    page.unroute(origin + "/scheduled-sessions", lose_ack)
    drop_on_time(page, "Lost fixture", "11:00")
    expect(page.get_by_role("alert").filter(has_text="Nothing was sent.")).to_be_visible()
    assert writes == [("POST", "/scheduled-sessions")]
    restart()
    page.reload()
    page.get_by_role("button", name="Plan session", exact=True).click()
    recovery = page.get_by_role("dialog", name="Plan session", exact=True)
    recovery.get_by_role("button", name="Check scheduled day (read only)", exact=True).click()
    expect(recovery).to_contain_text("Review possible matches before planning again.")
    expect(recovery).to_contain_text(captured["id"])
    recovery.get_by_role("button", name="Close and allow a new plan, not a retry", exact=True).click()
    assert page.request.get(origin + f"/scheduled-sessions/{captured['id']}").json() == captured
    assert page.request.get(origin + f"/api/tasks/{task.json()['id']}").json()["status"] == "To Do"
    assert writes == [("POST", "/scheduled-sessions")]
