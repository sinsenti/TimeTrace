"""Calendar keyboard actions through the built UI and the real native plan interfaces."""

import os
import re
from datetime import UTC, datetime
from urllib.parse import unquote, urlparse

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_calendar_range_172_browser import assert_interval
from test_hosted_calendar_shell_162_browser import sqlite_calendar_browser
from test_hosted_calendar_unschedule_176_browser import DAY, block, calendar, create_plan, observe_writes
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_hosted_recurring_plans import recurring_runtime_url as recurring_runtime_url
from test_hosted_recurring_plans import seed_series
from test_postgres_spike import pg_engine as pg_engine


@pytest.fixture(params=["postgres", "sqlite"])
def keyboard_browser(request, tmp_path):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("opt in to built browser workflows")
    expect = pytest.importorskip("playwright.sync_api").expect
    browser = (
        hosted_task_browser(request.getfixturevalue("plan_runtime_url"), tmp_path)
        if request.param == "postgres"
        else sqlite_calendar_browser(tmp_path, 1440)
    )
    with browser as (page, origin, _restart):
        yield page, origin, expect


def set_vim(page, origin, enabled):
    page.goto(origin + "/settings-preview")
    page.get_by_role("checkbox", name="Enable Vim keyboard shortcuts", exact=True).set_checked(enabled, timeout=3000)
    save = page.get_by_role("button", name="Save browser preferences", exact=True)
    if save.count():
        save.click()
    page.goto(calendar(origin))


def test_calendar_respects_browser_vim_toggle_and_keeps_regular_controls(keyboard_browser):
    page, origin, expect = keyboard_browser
    plan = create_plan(page, origin)
    writes = observe_writes(page)
    grid = page.get_by_role("region", name="Calendar grid", exact=True)
    set_vim(page, origin, False)
    expect(grid).to_be_visible()
    page.keyboard.press("j")
    page.keyboard.press("i")
    page.keyboard.press("w")
    expect(page).to_have_url(calendar(origin))
    expect(page.get_by_role("dialog")).to_have_count(0)
    link = block(page, plan)
    expect(link).to_be_visible()
    assert link.evaluate("anchor => anchor.tabIndex") == 0
    link.press("Enter")
    details = page.get_by_role("dialog", name="Entry details", exact=True)
    expect(details).to_be_visible()
    page.keyboard.press("Escape")
    expect(details).not_to_be_visible()
    expect(link).to_be_focused()
    page.get_by_role("button", name="Today", exact=True).press("Enter")
    expect(page).not_to_have_url(calendar(origin))
    set_vim(page, origin, True)
    expect(grid).to_have_attribute("tabindex", "0")
    grid.press("j")
    expect(page.get_by_role("status").filter(has_text=re.compile(r"^Normal ·"))).to_be_visible()
    assert writes == []


def test_calendar_visual_and_adjacent_drafts_save_only_the_selected_range(keyboard_browser):
    page, origin, expect = keyboard_browser
    plan = create_plan(page, origin, notes="Adjacent plan")
    writes = observe_writes(page)
    page.goto(calendar(origin))
    grid = page.get_by_role("region", name="Calendar grid", exact=True)
    grid.press("v")
    page.keyboard.press("j")
    page.keyboard.press("j")
    expect(page.get_by_role("status").filter(has_text=re.compile(r"^Visual ·"))).to_be_visible()
    expect(grid.locator(".fc-highlight")).to_be_visible()
    assert writes == []
    page.keyboard.press("Enter")
    draft = page.get_by_role("dialog", name="Plan session", exact=True)
    assert_interval(expect, draft, f"{DAY}T09:00", f"{DAY}T09:45")
    draft.get_by_label("Plan notes").press("t")  # The editor owns typing and suppresses Today.
    expect(draft.get_by_label("Plan notes")).to_have_value("t")
    expect(page).to_have_url(calendar(origin))
    with page.expect_response(
        lambda res: urlparse(res.url).path == "/scheduled-sessions" and res.status == 201
    ) as saved:
        draft.get_by_role("button", name="Add to schedule", exact=True).press("Enter")
    created = saved.value.json()
    draft.get_by_role("button", name="Done", exact=True).press("Enter")
    expect(block(page, created)).to_be_visible()
    assert page.request.get(origin + f"/scheduled-sessions/{created['id']}").json() == created
    assert created["start_time"] == f"{DAY}T09:00:00Z"
    assert created["end_time"] == f"{DAY}T09:45:00Z"
    assert writes == [("POST", "/scheduled-sessions")]

    page.goto(calendar(origin))
    grid.press("j")
    for _ in range(3):
        page.keyboard.press("j")
    page.keyboard.press("o")
    assert_interval(expect, draft, f"{DAY}T11:00", f"{DAY}T11:15")
    page.keyboard.press("Escape")
    expect(draft).not_to_be_visible()
    assert page.request.get(origin + f"/scheduled-sessions/{plan['id']}").json() == plan
    assert writes == [("POST", "/scheduled-sessions")]


def test_calendar_keys_edit_and_confirm_exact_native_plan(keyboard_browser):
    page, origin, expect = keyboard_browser
    plan = create_plan(page, origin, start_time=f"{DAY}T09:00:00Z", end_time=f"{DAY}T10:00:00Z")
    path = f"/scheduled-sessions/{plan['id']}"
    writes = observe_writes(page)
    page.goto(calendar(origin))
    grid = page.get_by_role("region", name="Calendar grid", exact=True)
    grid.press("e")
    edit = page.get_by_role("dialog", name="Edit current schedule", exact=True)
    expect(edit).to_be_visible()
    edit.get_by_role("heading", name="Edit current schedule", exact=True).press("w")
    expect(page).to_have_url(calendar(origin))  # Modal suppresses shortcuts on non-input elements, too.
    assert writes == []
    hosted_editor = edit.get_by_label("Start time", exact=True).count() == 0
    if hosted_editor:
        edit.get_by_label("Start", exact=True).fill(f"{DAY}T09:15")
        edit.get_by_label("End", exact=True).fill(f"{DAY}T10:15")
    else:
        edit.get_by_label("Start time", exact=True).fill("09:15")
        edit.get_by_label("End time", exact=True).fill("10:15")
    with page.expect_response(lambda res: urlparse(res.url).path == path and res.request.method == "PUT") as changed:
        edit.get_by_role("button", name="Save current schedule", exact=True).press("Enter")
    assert changed.value.ok, changed.value.text()
    assert changed.value.request.post_data_json["expected_revision"] == plan["revision"]
    if hosted_editor:
        edit.get_by_role("button", name="Done", exact=True).press("Enter")
        expect(grid).to_be_focused()
    expect(edit).not_to_be_visible()
    updated = page.request.get(origin + path).json()
    assert updated["start_time"] == f"{DAY}T09:15:00Z"
    assert updated["end_time"] == f"{DAY}T10:15:00Z"
    assert updated["original_start"] == plan["original_start"]
    assert updated["original_end"] == plan["original_end"]
    page.reload()
    expect(block(page, updated)).to_be_visible()
    grid.press("j")
    page.keyboard.press("x")
    review = page.get_by_role("dialog", name=re.compile("Remove scheduled time|Review scheduled session actions"))
    expect(review.get_by_role("button", name="Remove scheduled time", exact=True)).to_be_enabled()
    assert writes == [("PUT", path)]
    with page.expect_response(lambda res: unquote(urlparse(res.url).path) == path + "/removal") as removed:
        review.get_by_role("button", name="Remove scheduled time", exact=True).press("Enter")
    assert removed.value.ok, removed.value.text()
    result = removed.value.json()
    assert removed.value.request.post_data_json["action"] == "remove_schedule"
    review.get_by_role("button", name="Done", exact=True).press("Enter")
    expect(block(page, updated)).to_have_count(0)
    assert page.request.get(origin + path).status == 404
    assert page.request.get(origin + f"/operations/{result['operation_id']}").json()["result"] == result
    assert writes == [("PUT", path), ("POST", path + "/removal")]


def test_calendar_keys_preserve_navigation_and_focus_owners(keyboard_browser):
    page, origin, expect = keyboard_browser
    writes = observe_writes(page)
    grid = page.get_by_role("region", name="Calendar grid", exact=True)
    page.goto(calendar(origin))
    field = page.get_by_role("searchbox", name="Find a planning task", exact=True)
    field.press("w")
    expect(field).to_have_value("w")
    unchanged = page.url
    separator = page.get_by_role("separator", name="Resize planning tasks", exact=True)
    separator.press("t")
    separator.press("i")
    width = separator.get_attribute("aria-valuenow")
    separator.press("ArrowRight")
    expect(separator).not_to_have_attribute("aria-valuenow", width)
    expect(separator).to_be_focused()
    expect(page).to_have_url(unchanged)
    expect(page.get_by_role("dialog")).to_have_count(0)

    grid.press("w")
    expect(page.get_by_role("button", name="Week", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(grid).to_be_visible()
    page.keyboard.press("l")
    expect(page.get_by_label("Local date", exact=True)).to_have_value("2090-05-05")
    expect(grid).to_be_visible()
    page.keyboard.press("m")
    expect(page.get_by_role("button", name="Month", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(grid).to_be_visible()
    page.keyboard.press("d")
    expect(page.get_by_role("button", name="Day", exact=True)).to_have_attribute("aria-pressed", "true")
    expect(grid).to_be_visible()
    page.keyboard.press("t")
    expect(page.get_by_label("Local date", exact=True)).to_have_value(datetime.now(UTC).date().isoformat())
    expect(grid).to_be_visible()
    grid.press("a")
    creator = page.get_by_role("dialog").filter(has_text=re.compile("New task|Create task", re.I))
    expect(creator).to_be_visible()
    creator.get_by_role("button", name="Cancel", exact=True).press("Enter")
    expect(creator).not_to_be_visible()
    assert writes == []


def test_calendar_keys_materialize_and_skip_only_the_selected_projection(recurring_runtime_url, pg_engine, tmp_path):
    seed_series(pg_engine)
    with hosted_task_browser(recurring_runtime_url, tmp_path) as (page, origin, _restart):
        expect = pytest.importorskip("playwright.sync_api").expect
        window = origin + f"/agenda?start={DAY}T00:00:00Z&end=2090-05-06T00:00:00Z"
        projected, following = page.request.get(window).json()["items"]
        assert projected["is_virtual"] and following["is_virtual"]
        task_url = origin + f"/api/tasks/{projected['task_id']}"
        task = page.request.get(task_url).json()
        writes = observe_writes(page)
        page.goto(calendar(origin))
        grid = page.get_by_role("region", name="Calendar grid", exact=True)
        grid.press("c")
        edit = page.get_by_role("dialog", name="Edit current schedule", exact=True)
        expect(edit).to_be_visible()
        edit.get_by_label("Start", exact=True).fill(f"{DAY}T09:15")
        edit.get_by_label("End", exact=True).fill(f"{DAY}T10:15")
        path = f"/scheduled-sessions/{projected['id']}"
        with page.expect_response(
            lambda res: unquote(urlparse(res.url).path) == path and res.request.method == "PUT"
        ) as saved:
            edit.get_by_role("button", name="Save current schedule", exact=True).press("Enter")
        assert saved.value.ok, saved.value.text()
        materialized = saved.value.json()
        assert saved.value.request.post_data_json["expected_projection_revision"] == projected["projection_revision"]
        assert materialized["id"] != projected["id"]
        assert materialized["occurrence_start"] == projected["occurrence_start"]
        assert page.request.get(window).json()["items"] == [materialized, following]
        edit.get_by_role("button", name="Done", exact=True).press("Enter")
        expect(grid).to_be_focused()
        expect(block(page, materialized)).to_be_visible()
        page.keyboard.press("j")
        page.keyboard.press("x")
        review = page.get_by_role("dialog", name="Remove scheduled time?", exact=True)
        expect(review).to_contain_text("skips only this occurrence")
        assert writes == [("PUT", path)]
        removal = f"/scheduled-sessions/{materialized['id']}/removal"
        with page.expect_response(lambda res: urlparse(res.url).path == removal) as removed:
            review.get_by_role("button", name="Remove scheduled time", exact=True).press("Enter")
        assert removed.value.ok, removed.value.text()
        review.get_by_role("button", name="Done", exact=True).press("Enter")
        expect(block(page, materialized)).to_have_count(0)
        assert page.request.get(window).json()["items"] == [following]
        assert page.request.get(task_url).json() == task
        assert writes == [("PUT", path), ("POST", removal)]


def test_calendar_keyboard_removal_does_not_confirm_a_new_revision(plan_runtime_url, tmp_path):
    with hosted_task_browser(plan_runtime_url, tmp_path) as (page, origin, _restart):
        expect = pytest.importorskip("playwright.sync_api").expect
        plan = create_plan(page, origin, start_time=f"{DAY}T09:00:00Z")
        path = f"/scheduled-sessions/{plan['id']}"
        updates = []

        def revise_before_preview(route):
            edited = page.request.put(
                origin + path,
                data={
                    "expected_revision": plan["revision"],
                    "start_time": plan["start_time"],
                    "end_time": f"{DAY}T10:45:00Z",
                },
            )
            assert edited.ok, edited.text()
            updates.append(edited.json())
            route.continue_()

        page.goto(calendar(origin))
        writes = observe_writes(page)
        page.route(origin + path + "/removal-preview", revise_before_preview, times=1)
        page.get_by_role("region", name="Calendar grid", exact=True).press("x")
        expect(page.get_by_role("status").filter(has_text="selected schedule changed before removal")).to_be_visible()
        expect(page.get_by_role("dialog")).to_have_count(0)
        assert len(updates) == 1
        assert page.request.get(origin + path).json() == updates[0]
        assert writes == []
