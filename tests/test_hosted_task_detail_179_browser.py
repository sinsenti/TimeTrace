"""Task Details through built Chromium and an isolated, restricted PostgreSQL runtime."""

import re

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_agenda_layout_163_browser import sqlite_agenda_browser
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_hosted_task_management import runtime_url as runtime_url
from test_hosted_task_management import seed_schedule
from test_postgres_spike import pg_engine as pg_engine


def create_task(page, origin, title, **fields):
    response = page.request.post(origin + "/api/tasks", data={"title": title, **fields})
    assert response.status == 201, response.text()
    return response.json()["id"]


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone"])
def test_calendar_edit_opens_exact_task_properties_and_saves_parent(runtime_url, tmp_path, width):
    with hosted_task_browser(runtime_url, tmp_path, width=width, has_touch=width == 390) as (page, origin, restart):
        from playwright.sync_api import expect

        parent = create_task(page, origin, "Synthetic archive")
        task = create_task(page, origin, "Sketch179", tags="#keep")
        exact = f"{origin}/api/tasks/{task}"
        original = page.request.get(exact)
        calendar = origin + "/calendar-preview?date=2025-01-02&view=timeGridDay"
        page.goto(calendar)
        planning = page.locator("#calendar-planning")
        if width == 390:
            planning.locator(":scope > summary").click()
        planning.get_by_label("Find a planning task", exact=True).fill("Sketch179")
        expect(page).to_have_url(re.compile(r"&planning=.*Sketch179"))
        source = page.url
        planning.get_by_role("link", name="Edit Sketch179", exact=True).click()
        expect(page.get_by_role("heading", name="Sketch179", exact=True)).to_be_visible()
        expect(page.get_by_role("heading", name="Edit task properties", exact=True)).to_be_focused()
        expect(page.get_by_role("link", name="Return to source")).to_have_attribute("href", source.removeprefix(origin))
        properties = page.get_by_role("region", name="Edit task properties", exact=True)
        description = properties.get_by_role("textbox", name="Description", exact=True)
        description.fill("Synthetic <b>literal</b> notes")
        properties.get_by_role("combobox", name="Parent task", exact=True).select_option(parent)
        save = properties.get_by_role("button", name="Save task changes", exact=True)
        with page.expect_response(lambda response: response.url == exact and response.request.method == "PUT") as put:
            save.click()
        assert put.value.status == 200, put.value.text()
        assert put.value.request.headers["if-match"] == original.headers["etag"]
        assert put.value.request.post_data_json == {
            "parent_id": parent,
            "description": "Synthetic <b>literal</b> notes",
        }
        expect(save).to_be_disabled()
        restart()
        page.reload()
        expect(description).to_have_value("Synthetic <b>literal</b> notes")
        expect(properties.get_by_role("combobox", name="Parent task", exact=True)).to_have_value(parent)
        expect(page.get_by_role("link", name="Synthetic archive", exact=True)).to_be_visible()
        expect(page.get_by_role("heading", name="Own session history", exact=True)).to_be_visible()
        expect(page.get_by_role("heading", name="Task post-mortem", exact=True)).to_be_visible()
        saved = page.request.get(exact).json()
        assert saved["parent_id"] == parent and saved["tags"] == "#keep"
        page.get_by_role("link", name="Return to source").click()
        expect(page).to_have_url(source)


def test_stale_property_edit_retains_draft_and_requires_review(runtime_url, tmp_path):
    with hosted_task_browser(runtime_url, tmp_path) as (page, origin, _restart):
        from playwright.sync_api import expect

        task = create_task(page, origin, "Concurrent sketch", description="Original sketch")
        exact = f"{origin}/api/tasks/{task}"
        page.goto(f"{origin}/task-detail-preview?task={task}")
        properties = page.get_by_role("region", name="Edit task properties", exact=True)
        description = properties.get_by_role("textbox", name="Description", exact=True)
        save = properties.get_by_role("button", name="Save task changes", exact=True)
        expect(description).to_have_value("Original sketch")
        description.fill("My unsaved sketch")
        before = page.request.get(exact)
        other = page.request.put(
            exact, headers={"If-Match": before.headers["etag"]}, data={"description": "Other client"}
        )
        assert other.ok, other.text()
        writes = []
        page.on("request", lambda req: writes.append(req.method) if req.method not in {"GET", "HEAD"} else None)
        with page.expect_response(lambda response: response.url == exact and response.request.method == "PUT") as put:
            save.click()
        assert put.value.status == 409
        assert put.value.request.headers["if-match"] == before.headers["etag"]
        expect(page.get_by_role("status").filter(has_text="Saved workspace changed")).to_be_visible()
        expect(save).to_be_disabled()
        expect(description).to_have_value("My unsaved sketch")
        page.get_by_role("button", name="Refresh task", exact=True).click()
        expect(properties.get_by_text("Other client", exact=True)).to_be_visible()
        expect(description).to_have_value("My unsaved sketch")
        expect(save).to_be_disabled()
        assert writes == ["PUT"]
        assert page.request.get(exact).json()["description"] == "Other client"
        properties.get_by_role("button", name="Keep my edits", exact=True).click()
        expect(save).to_be_enabled()
        with page.expect_response(lambda response: response.url == exact and response.request.method == "PUT") as put:
            save.click()
        assert put.value.ok
        assert put.value.request.headers["if-match"] == other.headers["etag"]
        assert page.request.get(exact).json()["description"] == "My unsaved sketch"
        assert writes == ["PUT", "PUT"]


def test_lost_acknowledgment_reads_back_without_repeating_task_write(runtime_url, tmp_path):
    with hosted_task_browser(runtime_url, tmp_path) as (page, origin, _restart):
        from playwright.sync_api import expect

        task = create_task(page, origin, "Receipt sketch", description="Before")
        exact = f"{origin}/api/tasks/{task}"
        page.goto(f"{origin}/task-detail-preview?task={task}")
        properties = page.get_by_role("region", name="Edit task properties", exact=True)
        description = properties.get_by_role("textbox", name="Description", exact=True)
        save = properties.get_by_role("button", name="Save task changes", exact=True)
        expect(description).to_have_value("Before")
        description.fill("Saved before losing the response")
        writes, reads = [], []

        def drop_ack_and_fail_first_read(route):
            if route.request.method == "PUT":
                response = route.fetch(max_retries=0)
                writes.append(response.status)
                route.abort("failed")
            elif route.request.method == "GET":
                reads.append(route.request.url)
                if len(reads) == 1:
                    route.fulfill(status=503, body="Synthetic readback unavailable")
                else:
                    route.continue_()
            else:
                route.continue_()

        page.route(exact, drop_ack_and_fail_first_read)
        save.click()
        expect(page.get_by_role("status").filter(has_text="Write not confirmed")).to_be_visible()
        expect(save).to_be_disabled()
        expect(description).to_have_value("Saved before losing the response")
        assert writes == [200]
        readback = page.get_by_role("button", name="Check saved task", exact=True)
        expect(readback).to_be_visible()
        readback.click()
        expect(page.get_by_role("alert").filter(has_text="Refresh unavailable")).to_be_visible()
        expect(save).to_be_disabled()
        expect(page.get_by_role("button", name="Allow new actions", exact=True)).to_have_count(0)
        expect(description).to_have_value("Saved before losing the response")
        readback.click()
        expect(page.get_by_role("status").filter(has_text="Saved task read back")).to_be_visible()
        expect(save).to_be_disabled()
        page.get_by_role("button", name="Allow new actions", exact=True).click()
        expect(save).to_be_disabled()  # The observed saved value is now the clean baseline.
        assert writes == [200] and reads == [exact, exact]
        assert page.request.get(exact).json()["description"] == "Saved before losing the response"
        page.reload()
        expect(description).to_have_value("Saved before losing the response")
        expect(save).to_be_disabled()
        assert writes == [200]


def test_task_details_completion_and_deletion_preserve_plan_and_work(runtime_url, pg_engine, tmp_path):
    with hosted_task_browser(runtime_url, tmp_path) as (page, origin, _restart):
        from playwright.sync_api import expect

        task = create_task(page, origin, "Protected sketch", tags="#inherited")
        path = f"{origin}/api/tasks/{task}"
        page.goto(f"{origin}/task-detail-preview?task={task}")
        page.get_by_role("button", name="Add subtask", exact=True).click()
        add = page.get_by_role("dialog", name="Add subtask", exact=True)
        add.get_by_role("textbox", name="Subtask title", exact=True).fill("Protected detail")
        with page.expect_response(
            lambda res: res.url == origin + "/api/tasks" and res.request.method == "POST"
        ) as post:
            add.get_by_role("button", name="Save subtask", exact=True).click()
        assert post.value.status == 201 and post.value.request.headers.get("if-match")
        child = post.value.json()
        assert child["parent_id"] == task and child["tags"] == "#inherited"
        expect(page.get_by_role("link", name="Protected detail", exact=True)).to_be_visible()
        own, sub, plan, work = seed_schedule(pg_engine, task, child["id"])
        plan_path, work_path = f"{origin}/scheduled-sessions/{plan}", f"{origin}/recorded-work/{work}"
        plan_before, work_before = page.request.get(plan_path), page.request.get(work_path)
        assert plan_before.ok and work_before.ok
        page.reload()
        props = page.get_by_role("region", name="Edit task properties", exact=True)
        props.get_by_role("combobox", name="Status", exact=True).select_option("Done")
        with page.expect_response(lambda res: res.url == path and res.request.method == "PUT") as put:
            props.get_by_role("button", name="Save task changes", exact=True).click()
        assert put.value.ok
        policy = page.get_by_role("dialog", name="Task completed", exact=True)
        expect(policy.get_by_role("checkbox", name="Plan (clear unavailable)")).to_be_disabled()
        with page.expect_response(path + "/clear-scheduled-sessions") as cleared:
            policy.get_by_role("button", name="Clear selected schedules", exact=True).click()
        assert cleared.value.ok, cleared.value.text()
        assert cleared.value.request.headers["if-match"] == put.value.headers["etag"]
        assert cleared.value.json()["deleted_session_ids"] == [own]
        assert page.request.get(f"{origin}/api/tasks/{child['id']}/stats").json()["sessions"][0]["id"] == sub
        delete = page.get_by_role("region", name="Delete task", exact=True).get_by_role(
            "button", name="Delete task", exact=True
        )
        delete.click()
        dialog = page.get_by_role("dialog", name="Delete task?", exact=True)
        expect(dialog).to_contain_text("No history or links will be detached")
        with page.expect_response(lambda res: res.url == path and res.request.method == "DELETE") as rejected:
            dialog.get_by_role("button", name="Delete task", exact=True).click()
        assert rejected.value.status == 409 and rejected.value.request.headers.get("if-match")
        assert rejected.value.json()["code"] == "task_history_protected"
        assert page.request.get(plan_path).json() == plan_before.json()
        assert page.request.get(work_path).json() == work_before.json()
        assert page.request.get(path).json()["status"] == "Done"


def test_sqlite_task_details_keeps_review_draft_and_local_update_contract(tmp_path):
    import os

    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 after building React")
    pw = pytest.importorskip("playwright.sync_api")
    with sqlite_agenda_browser(tmp_path, 1440) as (page, origin, _restart):
        task = create_task(page, origin, "Local sketch")
        exact = f"{origin}/api/tasks/{task}"
        page.goto(f"{origin}/task-detail-preview?task={task}")
        properties = page.get_by_role("region", name="Edit task properties", exact=True)
        pw.expect(properties.get_by_role("checkbox", name="Require session review", exact=True)).to_be_visible()
        pw.expect(page.get_by_role("button", name="Schedule session", exact=True)).to_be_visible()
        review = page.get_by_role("textbox", name="What went well", exact=True)
        review.fill("Independent review draft")
        properties.get_by_role("textbox", name="Description", exact=True).fill("Local description")
        with page.expect_response(lambda res: res.url == exact and res.request.method == "PUT") as put:
            properties.get_by_role("button", name="Save task changes", exact=True).click()
        assert put.value.ok and "if-match" not in put.value.request.headers
        pw.expect(review).to_have_value("Independent review draft")
        assert page.request.get(exact).json()["description"] == "Local description"
        assert page.request.get(exact + "/stats").json()["task_review"] is None


def test_confirmed_property_write_keeps_typing_that_happened_while_pending(runtime_url, tmp_path):
    with hosted_task_browser(runtime_url, tmp_path) as (page, origin, _restart):
        from playwright.sync_api import expect

        task = create_task(page, origin, "Initial sketch")
        exact = f"{origin}/api/tasks/{task}"
        page.goto(f"{origin}/task-detail-preview?task={task}")
        properties = page.get_by_role("region", name="Edit task properties", exact=True)
        title = properties.get_by_role("textbox", name="Task title (quick syntax supported)", exact=True)
        tags = properties.get_by_role("textbox", name="Tags", exact=True)
        save = properties.get_by_role("button", name="Save task changes", exact=True)
        title.fill("Canonical sketch [45m] #canon")
        held = []

        def hold_put(route):
            if route.request.method == "PUT":
                held.append(route)
            else:
                route.continue_()

        page.route(exact, hold_put)
        with page.expect_request(lambda req: req.url == exact and req.method == "PUT"):
            save.click()
        expect(save).to_be_disabled()
        tags.fill("#still-drafting")
        assert len(held) == 1
        response = held[0].fetch(max_retries=0)
        assert response.ok, response.text()
        held[0].fulfill(response=response)
        expect(title).to_have_value("Canonical sketch")
        expect(tags).to_have_value("#still-drafting")
        expect(save).to_be_enabled()
        saved = page.request.get(exact).json()
        assert saved["title"] == "Canonical sketch" and saved["estimated_minutes"] == 45 and saved["tags"] == "#canon"
        properties.get_by_role("button", name="Cancel property edits", exact=True).click()
        expect(tags).to_have_value("#canon")
        expect(save).to_be_disabled()
        assert len(held) == 1
