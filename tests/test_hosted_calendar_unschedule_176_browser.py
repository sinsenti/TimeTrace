"""Drop real built Calendar blocks onto Planning; observe only public reads and writes."""

import os
from urllib.parse import quote, unquote, urlparse

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_calendar_shell_162_browser import sqlite_calendar_browser
from test_hosted_manual_recording import recording_runtime_url as recording_runtime_url
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_hosted_recurring_plans import recurring_runtime_url as recurring_runtime_url
from test_hosted_recurring_plans import seed_series
from test_postgres_spike import pg_engine as pg_engine

DAY = "2090-05-04"


def calendar(origin, day=DAY):
    return f"{origin}/calendar-preview?date={day}&view=timeGridDay"


def create_plan(page, origin, **fields):
    response = page.request.post(
        origin + "/scheduled-sessions",
        data={
            "notes": "Plain synthetic plan",
            "start_time": f"{DAY}T10:00:00Z",
            "end_time": f"{DAY}T11:00:00Z",
            **fields,
        },
    )
    assert response.status == 201, response.text()
    return response.json()


def block(page, plan):
    entry = quote(plan["id"], safe="")
    return page.locator(f'.calendar-grid a.fc-event[href*="entry={entry}"]')


def drop_on_planning(page, source, expect):
    rail = page.locator("#calendar-planning")
    source.scroll_into_view_if_needed()
    start, target = source.bounding_box(), rail.bounding_box()
    assert start and target
    x, y = start["x"] + start["width"] / 2, start["y"] + min(12, start["height"] / 2)
    page.mouse.move(x, y)
    page.mouse.down()
    try:
        page.mouse.move(x - 20, y, steps=4)
        expect(rail).to_have_attribute("data-schedule-drop", "", timeout=3000)
        page.mouse.move(target["x"] + target["width"] / 2, target["y"] + 45, steps=12)
    finally:
        page.mouse.up()
    expect(rail).not_to_have_attribute("data-schedule-drop", "")


def observe_writes(page):
    writes = []
    page.on(
        "request",
        lambda req: (
            writes.append((req.method, unquote(urlparse(req.url).path))) if req.method not in {"GET", "HEAD"} else None
        ),
    )
    return writes


@pytest.mark.parametrize("backend", ["postgres", "sqlite"])
def test_plain_block_drop_removes_only_the_exact_plan(request, tmp_path, backend):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("opt in to built browser workflows")
    expect = pytest.importorskip("playwright.sync_api").expect
    browser = (
        hosted_task_browser(request.getfixturevalue("plan_runtime_url"), tmp_path)
        if backend == "postgres"
        else sqlite_calendar_browser(tmp_path, 1440)
    )
    with browser as (page, origin, _restart):
        task = page.request.post(origin + "/api/tasks", data={"title": "Keep this task"})
        assert task.ok, task.text()
        task_id = task.json()["id"]
        plan = create_plan(page, origin, task_id=task_id)
        plan_path = f"/scheduled-sessions/{plan['id']}"
        task_before = page.request.get(origin + f"/api/tasks/{task_id}").json()
        writes = observe_writes(page)
        page.goto(calendar(origin))
        with page.expect_response(lambda res: urlparse(res.url).path == plan_path + "/removal") as removed:
            drop_on_planning(page, block(page, plan), expect)
        assert removed.value.ok, removed.value.text()
        result = removed.value.json()
        assert removed.value.request.post_data_json["action"] == "remove_schedule"
        expect(block(page, plan)).to_have_count(0)
        expect(page.get_by_role("dialog")).to_have_count(0)
        assert page.request.get(origin + plan_path).status == 404
        assert page.request.get(origin + f"/operations/{result['operation_id']}").json()["result"] == result
        assert page.request.get(origin + f"/api/tasks/{task_id}").json() == task_before
        assert writes == [("POST", plan_path + "/removal")]


def test_linked_block_drop_requires_review_and_keeps_whole_work_and_task(recording_runtime_url, tmp_path):
    with hosted_task_browser(recording_runtime_url, tmp_path) as (page, origin, _restart):
        expect = pytest.importorskip("playwright.sync_api").expect
        task = page.request.post(origin + "/api/tasks", data={"title": "Keep coastal fieldwork"})
        assert task.ok, task.text()
        task_path = origin + f"/api/tasks/{task.json()['id']}"
        plan = create_plan(
            page, origin, task_id=task.json()["id"], start_time="2025-01-02T10:00:00Z", end_time="2025-01-02T11:00:00Z"
        )
        plan_path = f"/scheduled-sessions/{plan['id']}"
        draft = {
            "task_id": plan["task_id"],
            "scheduled_session_id": plan["id"],
            "expected_plan_revision": plan["revision"],
            "start_time": "2025-01-02T09:50:00Z",
            "end_time": "2025-01-02T10:15:00Z",
            "notes": "Keep the whole interval",
        }
        preview = page.request.post(origin + "/recorded-work/preview", data=draft)
        assert preview.ok, preview.text()
        saved = page.request.post(
            origin + "/recorded-work",
            data={
                **draft,
                "operation_id": "seed-linked-work-176",
                "consent_token": preview.json()["consent_token"],
            },
        )
        assert saved.status == 201, saved.text()
        work_url = origin + f"/recorded-work/{saved.json()['id']}"
        work = page.request.get(work_url).json()
        current = page.request.get(origin + plan_path).json()
        task_before = page.request.get(task_path).json()
        page.goto(calendar(origin, "2025-01-02"))
        writes = observe_writes(page)
        review = page.get_by_role("dialog", name="Remove scheduled time?", exact=True)
        drop_on_planning(page, block(page, plan), expect)
        expect(review).to_contain_text(work["id"])
        expect(review).to_contain_text("Keep the whole interval")
        expect(review.get_by_role("button", name="Delete everything")).to_have_count(0)
        expect(review.get_by_role("button", name="Fit schedule to recorded work")).to_have_count(0)
        review.get_by_role("button", name="Cancel", exact=True).click()
        expect(review).not_to_be_visible()
        expect(block(page, plan)).to_be_focused()
        assert page.request.get(origin + plan_path).json() == current
        assert page.request.get(work_url).json() == work
        assert writes == []

        drop_on_planning(page, block(page, plan), expect)
        with page.expect_response(lambda res: urlparse(res.url).path == plan_path + "/removal") as removed:
            review.get_by_role("button", name="Remove schedule only — keep recorded work", exact=True).click()
        assert removed.value.ok, removed.value.text()
        assert removed.value.json()["preserved_work_ids"] == [work["id"]]
        review.get_by_role("button", name="Done", exact=True).click()
        expect(block(page, plan)).to_have_count(0)
        assert page.request.get(origin + plan_path).status == 404
        assert page.request.get(task_path).json() == task_before
        assert page.request.get(work_url).json() == {
            **work,
            "scheduled_session_id": None,
            "revision": work["revision"] + 1,
        }
        assert writes == [("POST", plan_path + "/removal")]


@pytest.mark.parametrize("materialize", [False, True])
def test_recurring_block_drop_reviews_exact_occurrence_and_leaves_next_projection(
    recurring_runtime_url, pg_engine, tmp_path, materialize
):
    task_id = seed_series(pg_engine)
    with hosted_task_browser(recurring_runtime_url, tmp_path) as (page, origin, _restart):
        expect = pytest.importorskip("playwright.sync_api").expect
        window = origin + "/agenda?start=2090-05-04T00:00:00Z&end=2090-05-06T00:00:00Z"
        first, next_plan = page.request.get(window).json()["items"]
        assert first["is_virtual"] and next_plan["is_virtual"]
        if materialize:
            saved = page.request.put(
                origin + f"/scheduled-sessions/{first['id']}",
                data={
                    "expected_projection_revision": first["projection_revision"],
                    "start_time": f"{DAY}T10:00:00Z",
                    "end_time": f"{DAY}T11:00:00Z",
                },
            )
            assert saved.ok, saved.text()
            plan = saved.json()
            assert plan["occurrence_start"] == first["occurrence_start"]
        else:
            plan = first
        path = f"/scheduled-sessions/{plan['id']}"
        task_path = origin + f"/api/tasks/{task_id}"
        series = page.request.get(task_path).json()
        page.goto(calendar(origin))
        writes = observe_writes(page)
        review = page.get_by_role("dialog", name="Remove scheduled time?", exact=True)
        drop_on_planning(page, block(page, plan), expect)
        expect(review).to_be_visible()
        expect(review).to_contain_text("skips only this occurrence")
        review.get_by_role("button", name="Cancel", exact=True).click()
        expect(review).not_to_be_visible()
        expect(block(page, plan)).to_be_visible()
        assert page.request.get(origin + path).json() == plan
        assert writes == []
        drop_on_planning(page, block(page, plan), expect)
        review.get_by_role("button", name="Remove scheduled time", exact=True).click()
        review.get_by_role("button", name="Done", exact=True).click()
        expect(block(page, plan)).to_have_count(0)
        assert page.request.get(origin + path).status == 404
        assert page.request.get(window).json()["items"] == [next_plan]
        assert page.request.get(task_path).json() == series
        assert writes == [("POST", path + "/removal")]


@pytest.mark.parametrize("phase", ["before-exact-read", "before-preview", "after-preview"])
def test_concurrent_schedule_change_never_removes_the_changed_plan(plan_runtime_url, tmp_path, phase):
    with hosted_task_browser(plan_runtime_url, tmp_path) as (page, origin, _restart):
        expect = pytest.importorskip("playwright.sync_api").expect
        plan = create_plan(page, origin)
        plan_path = f"/scheduled-sessions/{plan['id']}"
        removal = plan_path + "/removal"
        exact = origin + plan_path
        boundary = {
            "before-exact-read": exact,
            "before-preview": exact + "/removal-preview",
            "after-preview": origin + removal,
        }[phase]
        competing = []
        rejections = []

        def edit_at_boundary(route):
            response = page.request.put(
                exact,
                data={
                    "expected_revision": plan["revision"],
                    "start_time": plan["start_time"],
                    "end_time": f"{DAY}T11:30:00Z",
                },
            )
            assert response.ok, response.text()
            competing.append(response.json())
            if phase == "after-preview":
                rejected = route.fetch(max_redirects=0)
                rejections.append((rejected.status, rejected.json()["code"]))
                route.fulfill(response=rejected)
            else:
                route.continue_()

        page.goto(calendar(origin))
        page.route(boundary, edit_at_boundary, times=1)
        writes = observe_writes(page)
        drop_on_planning(page, block(page, plan), expect)
        if phase == "after-preview":
            expect(page.get_by_role("status").filter(has_text="Action not confirmed:")).to_contain_text(
                "Preview again. No automatic retry."
            )
            assert writes == [("POST", removal)]
            assert rejections == [(409, "stale_plan_manifest")]
        else:
            expect(page.get_by_role("status").filter(has_text="selected schedule changed")).to_be_visible()
            assert writes == []
        expect(page.get_by_role("dialog")).to_have_count(0)
        assert len(competing) == 1
        expect(block(page, plan)).to_be_visible()
        assert page.request.get(exact).json() == competing[0]


def test_lost_rail_removal_ack_recovers_by_receipt_after_reload_and_replacement(plan_runtime_url, tmp_path):
    with hosted_task_browser(plan_runtime_url, tmp_path) as (page, origin, restart):
        expect = pytest.importorskip("playwright.sync_api").expect
        plan = create_plan(page, origin)
        other = create_plan(
            page, origin, notes="Different retained plan", start_time=f"{DAY}T12:00:00Z", end_time=f"{DAY}T13:00:00Z"
        )
        plan_path = f"/scheduled-sessions/{plan['id']}"
        removal = plan_path + "/removal"
        results = []

        def lose_ack(route):
            response = route.fetch(max_redirects=0)
            assert response.ok, response.text()
            results.append(response.json())
            route.abort()

        page.goto(calendar(origin))
        writes = observe_writes(page)
        page.route(origin + removal, lose_ack, times=1)
        drop_on_planning(page, block(page, plan), expect)
        expect(page.get_by_role("status").filter(has_text="Action not confirmed:")).to_contain_text(
            "No automatic retry"
        )
        recovery = page.get_by_role("region", name="Scheduled session recovery", exact=True)
        expect(recovery).to_contain_text("An earlier plan action is unconfirmed")
        assert len(results) == 1 and results[0]["plan_id"] == plan["id"]
        assert writes == [("POST", removal)]
        expect(page.get_by_role("button", name="Plan session", exact=True)).to_be_disabled()
        expect(block(page, other)).to_be_visible()
        expect(page.locator(".fc-event-draggable")).to_have_count(0)

        restart()
        page.reload()
        expect(recovery).to_contain_text("An earlier plan action is unconfirmed")
        expect(block(page, plan)).to_have_count(0)
        receipt_url = origin + "/operations/" + quote(results[0]["operation_id"], safe="")
        with page.expect_response(lambda res: unquote(res.url) == unquote(receipt_url)) as receipt:
            recovery.get_by_role("button", name="Check plan action (read only)", exact=True).click()
        assert receipt.value.json()["result"] == results[0]
        expect(recovery.get_by_role("status")).to_have_text("Schedule removed.")
        expect(page.get_by_role("button", name="Plan session", exact=True)).to_be_enabled()
        assert page.request.get(origin + plan_path).status == 404
        assert page.request.get(origin + f"/scheduled-sessions/{other['id']}").json() == other
        assert writes == [("POST", removal)]
