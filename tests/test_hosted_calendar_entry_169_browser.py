"""Visible entry selection through the built Calendar on disposable databases."""

import os
from uuid import uuid4

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_agenda_layout_163_browser import sqlite_agenda_browser
from test_hosted_manual_recording import recording_runtime_url as recording_runtime_url
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


def seed_plan(page, origin):
    task = page.request.post(origin + "/api/tasks", data={"title": "Illustration project"})
    assert task.status == 201, task.text()
    plan = page.request.post(
        origin + "/scheduled-sessions",
        data={
            "task_id": task.json()["id"],
            "title": "Morning illustration block",
            "notes": "Synthetic plan notes: <em>ink study</em>",
            "start_time": "2025-01-02T09:00:00Z",
            "end_time": "2025-01-02T10:00:00Z",
        },
    )
    assert plan.status == 201, plan.text()
    return plan.json()


@pytest.mark.parametrize("backend", ["postgres", "sqlite"])
@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone"])
def test_calendar_entry_opens_in_viewport(tmp_path, request, width, backend):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 after building React")
    pw = pytest.importorskip("playwright.sync_api")
    hosted = backend == "postgres"
    workspace = (
        hosted_task_browser(request.getfixturevalue("plan_runtime_url"), tmp_path, width=width, has_touch=width == 390)
        if hosted
        else sqlite_agenda_browser(tmp_path, width)
    )
    with workspace as (page, origin, _restart):
        plan = seed_plan(page, origin)
        plan_path = origin + "/scheduled-sessions/" + plan["id"]
        calendar = origin + f"/calendar-preview?date=2025-01-02&view=timeGridDay&task={plan['task_id']}"
        writes, errors, requests = [], [], []
        page.on("pageerror", lambda error: errors.append(str(error)))

        def observe(req):
            requests.append(req.url)
            if req.method not in {"GET", "HEAD"}:
                writes.append((req.method, req.url))

        page.on("request", observe)
        page.set_viewport_size({"width": width, "height": 800})
        page.goto(calendar)
        entry = page.locator(".fc-event").filter(has_text="Morning illustration block")
        entry.scroll_into_view_if_needed()
        scroller = page.locator(".calendar-grid .fc-scroller-liquid-absolute")
        scroll = scroller.evaluate("el => el.scrollTop")
        window_scroll = page.evaluate("scrollY")
        assert scroll > 0
        held = []

        def hold(route):
            if route.request.method == "GET":
                held.append(route)
            else:
                route.continue_()

        if hosted:
            page.route(plan_path, hold)
            with page.expect_request(plan_path):
                if width == 390:
                    entry.tap()
                else:
                    entry.click()
        else:
            entry.click()
        link = calendar + "&entry=" + plan["id"]
        pw.expect(page).to_have_url(link)
        details = page.get_by_role("dialog", name="Entry details", exact=True)
        pw.expect(details).to_be_in_viewport(timeout=2000)
        if hosted:
            pw.expect(details.get_by_role("status").filter(has_text="Reading exact entry")).to_be_visible()
            assert held
            held.pop().fulfill(status=503, body="Synthetic transport failure")
            pw.expect(details.get_by_role("alert")).to_contain_text("This entry is unavailable")
            assert details.get_by_role("button", name="Edit current schedule", exact=True).count() == 0
            page.unroute(plan_path, hold)
            details.get_by_role("button", name="Retry exact entry", exact=True).click()
            pw.expect(details).to_contain_text(plan["id"])
            pw.expect(details).to_contain_text("Revision 1")
            pw.expect(details).to_contain_text("Original plan")
            pw.expect(details).to_contain_text("Synthetic plan notes: <em>ink study</em>")
        pw.expect(details).to_contain_text("Morning illustration block")
        pw.expect(details.get_by_role("button", name="Close details", exact=True)).to_be_in_viewport()
        if hosted:
            edit_button = details.get_by_role("button", name="Edit current schedule", exact=True)
            if width == 390:
                edit_button.tap()
            else:
                edit_button.click()
            edit = page.get_by_role("dialog", name="Edit current schedule", exact=True)
            pw.expect(edit).to_be_in_viewport()
            page.keyboard.press("Escape")
            pw.expect(edit).not_to_be_visible()
            pw.expect(edit_button).to_be_focused()
        page.keyboard.press("Escape")
        pw.expect(details).not_to_be_visible()
        pw.expect(page).to_have_url(calendar)
        pw.expect(entry).to_be_focused()
        assert scroller.evaluate("el => el.scrollTop") == scroll
        assert page.evaluate("scrollY") == window_scroll
        page.go_back()
        pw.expect(page).to_have_url(link)
        pw.expect(details).to_be_in_viewport()
        page.go_forward()
        pw.expect(page).to_have_url(calendar)
        pw.expect(details).not_to_be_visible()
        page.goto(link)
        page.reload()
        pw.expect(details).to_contain_text("Morning illustration block")
        details.get_by_role("button", name="Close details", exact=True).click()
        pw.expect(page).to_have_url(calendar)
        if hosted:
            page.goto(calendar + "&entry=" + str(uuid4()))
            pw.expect(details.get_by_role("alert")).to_contain_text("This entry is unavailable")
            details.get_by_role("button", name="Close details", exact=True).click()
            date_control = (
                page.get_by_role("button", name="Go to date:")
                if width == 390
                else page.get_by_label("Local date", exact=True)
            )
            pw.expect(date_control).to_be_focused()
            assert not [url for url in requests if "/api/ai/" in url or "google-calendar" in url]
        assert writes == []
        assert errors == []


def test_phone_can_review_and_save_recorded_work_from_exact_plan(recording_runtime_url, tmp_path):
    with hosted_task_browser(recording_runtime_url, tmp_path, width=390, has_touch=True) as (page, origin, _restart):
        from playwright.sync_api import expect

        plan = seed_plan(page, origin)
        plan_path = origin + "/scheduled-sessions/" + plan["id"]
        calendar = origin + "/calendar-preview?date=2025-01-02&view=timeGridDay"
        page.set_viewport_size({"width": 390, "height": 800})
        page.goto(calendar)
        page.locator(".fc-event").filter(has_text="Morning illustration block").tap()
        details = page.get_by_role("dialog", name="Entry details", exact=True)
        expect(details).to_be_in_viewport()
        record = details.get_by_role("button", name="Record work from this plan", exact=True)
        record.tap()
        recording = page.get_by_role("dialog", name="Record actual work", exact=True)
        expect(recording).to_be_in_viewport()
        expect(recording).to_contain_text("Selected plan: Morning illustration block")
        page.keyboard.press("Escape")
        expect(recording).not_to_be_visible()
        expect(record).to_be_focused()
        record.tap()
        recording.get_by_label("Attach the entire interval to this plan", exact=True).check()
        recording.get_by_label("Recorded start", exact=True).fill("2025-01-02T10:15:03")
        recording.get_by_label("Recorded end", exact=True).fill("2025-01-02T10:45:23")
        recording.get_by_label("Entry note", exact=True).fill("Finished ink study")
        recording.get_by_role("button", name="Preview recording", exact=True).tap()
        preview = recording.get_by_role("region", name="Recording preview", exact=True)
        expect(preview).to_contain_text("Explicitly linked to the selected plan")
        with page.expect_response(lambda response: response.url == origin + "/recorded-work") as created:
            recording.get_by_role("button", name="Save linked recorded work", exact=True).tap()
        assert created.value.status == 201, created.value.text()
        sent = created.value.request.post_data_json
        assert sent["expected_plan_revision"] == plan["revision"]
        saved = created.value.json()
        receipt = page.request.get(origin + "/operations/recorded-work:" + sent["operation_id"])
        assert receipt.status == 200, receipt.text()
        assert receipt.json()["result"] == saved
        expect(recording).not_to_be_visible()
        saved_status = details.get_by_role("status").filter(has_text="Recorded work saved")
        expect(saved_status).to_contain_text("Recorded work saved")
        expect(details).to_contain_text("Revision 2")
        assert page.request.get(plan_path).json() == {**plan, "revision": 2}
        details.get_by_role("button", name="Close details", exact=True).tap()

        interval = page.locator(f'.calendar-grid a[href*="entry={saved["id"]}"]')
        interval.tap()
        expect(details).to_be_in_viewport()
        expect(details).to_contain_text("Finished ink study")
        expect(details).to_contain_text(plan["id"])
        assert details.locator("time").nth(0).get_attribute("datetime") == "2025-01-02T10:15:03Z"
        assert details.locator("time").nth(1).get_attribute("datetime") == "2025-01-02T10:45:23Z"
        expect(details.get_by_role("button", name="Adjust saved actual time", exact=True)).to_be_enabled()
        expect(details.get_by_role("button", name="Change scheduled-session association", exact=True)).to_be_enabled()
        page.reload()
        expect(details).to_contain_text(saved["id"])
        details.get_by_role("button", name="Close details", exact=True).tap()
        expect(interval).to_be_focused()
