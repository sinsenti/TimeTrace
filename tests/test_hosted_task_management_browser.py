"""Built React -> real FastAPI -> disposable PostgreSQL, desktop and phone."""

import re

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_task_management import (
    pg_engine as pg_engine,
)
from test_hosted_task_management import (
    runtime_url as runtime_url,
)
from test_hosted_task_management import (
    seed_schedule,
)
from test_hosted_task_management import (
    task_runtime_url as task_runtime_url,
)

expect = pytest.importorskip("playwright.sync_api").expect


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone"])
def test_task_controls_keep_context_and_expose_hosted_guidance(runtime_url, tmp_path, width):
    with hosted_task_browser(runtime_url, tmp_path, width=width, has_touch=width == 390) as (page, origin, _):
        page.goto(origin + "/tasks-preview?view=kanban&q=field")
        toolbar = page.get_by_role("region", name="Task controls", exact=True)
        timers = page.locator(".calendar-timer-panel")
        expect(timers.locator("summary")).to_have_text("Timers")
        expect(timers).not_to_have_attribute("open", "")
        expect(toolbar.locator("summary").filter(has_text="Timers")).to_have_count(0)
        card = toolbar.bounding_box()
        timer_box = timers.bounding_box()
        board = page.get_by_role("region", name="Kanban board", exact=True)
        expect(board).to_be_visible()
        board_box = board.bounding_box()
        assert card and timer_box and board_box
        assert card["x"] == timer_box["x"] == board_box["x"] > 0
        assert card["width"] == timer_box["width"] == board_box["width"]
        assert card["y"] > timer_box["y"] + timer_box["height"]
        assert card["y"] + card["height"] < board_box["y"]

        create = toolbar.get_by_role("button", name="Create task", exact=True)
        view = toolbar.get_by_role("combobox", name="View", exact=True)
        search = toolbar.get_by_role("searchbox", name="Search tasks", exact=True)
        filters = toolbar.get_by_role("button", name="Filter", exact=True)
        statuses = toolbar.get_by_role("button", name="Statuses Config", exact=True)
        manage = toolbar.get_by_text("Manage tasks", exact=True)
        guide = toolbar.get_by_text("Recurrence & deletion", exact=True)
        sequence = (
            [create, manage, view, search, filters, guide]
            if width == 390
            else [view, search, filters, statuses, create, guide]
        )
        sequence[0].focus()
        for control in sequence[1:]:
            page.keyboard.press("Tab")
            expect(control).to_be_focused()

        restriction = toolbar.get_by_text("Tasks with saved history or unfinished work can’t be deleted.")
        expect(restriction).to_be_hidden()
        guide.press("Enter")
        expect(restriction).to_be_visible()
        expect(toolbar.get_by_text("Edit individual occurrences in Calendar or Agenda.", exact=False)).to_be_visible()
        expect(timers).not_to_have_attribute("open", "")
        assert "Local PostgreSQL qualification" not in toolbar.inner_text()
        guide.press("Space")
        expect(restriction).to_be_hidden()

        if width == 390:
            manage.click()
        statuses.click()
        expect(page.get_by_role("dialog", name="Task statuses", exact=True)).to_be_visible()
        page.get_by_role("button", name="Close / discard unsaved edits", exact=True).click()
        filters.click()
        page.get_by_label("Title, description or tags").fill("coastal")
        page.get_by_role("button", name="Apply filter", exact=True).click()
        expect(toolbar.get_by_role("button", name="Filter · ON", exact=True)).to_be_visible()
        views = [("grouped", "Grouped task list"), ("outline", "Task hierarchy"), ("kanban", "Kanban board")]
        for mode, region in views:
            view.select_option(mode)
            expect(page.get_by_role("region", name=region, exact=True)).to_be_visible()
            expect(search).to_have_value("field")
            expect(toolbar.get_by_role("button", name="Filter · ON", exact=True)).to_be_visible()
            assert toolbar.evaluate("el => el.scrollWidth <= el.clientWidth")


@pytest.mark.parametrize("width", [1440, 390])
def test_manage_tasks_subtasks_statuses_completion_and_recovery(runtime_url, pg_engine, tmp_path, width):
    with hosted_task_browser(runtime_url, tmp_path, width=width) as (page, origin, restart):
        errors, writes, failures = [], [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "request", lambda req: writes.append((req.method, req.url)) if req.method not in {"GET", "HEAD"} else None
        )
        page.on("response", lambda res: failures.append((res.status, res.url)) if res.status >= 400 else None)

        def edit_task(title):
            card = page.get_by_role("article", name=title, exact=True)
            expect(card).to_be_visible()
            button = card.get_by_role("button", name=f"Edit {title}", exact=True)
            if not button.is_visible():
                card.get_by_role("button", name=f"More about {title}", exact=True).click()
            button.click()

        page.goto(origin + "/tasks-preview?view=grouped")
        page.get_by_role("button", name="Create task", exact=True).click()
        dialog = page.get_by_role("dialog", name="Create task", exact=True)
        dialog.get_by_label("Task title", exact=True).fill("Parent140 [50m] #family")
        dialog.get_by_text("Subtasks", exact=True).click()
        dialog.get_by_label("Subtask title", exact=True).fill("Child140")
        dialog.get_by_role("button", name="Add subtask", exact=True).click()
        dialog.get_by_role("button", name="Save task", exact=True).click()
        expect(dialog).to_have_count(0)
        rows = page.request.get(origin + "/api/tasks?status=all").json()
        parent = next(row for row in rows if row["title"] == "Parent140")
        child = next(row for row in rows if row["title"] == "Child140")
        assert child["parent_id"] == parent["id"] and child["tags"] == "#family"
        assert parent["estimated_minutes"] == 50

        edit_task("Child140")
        editor = page.get_by_role("dialog", name="Edit task", exact=True)
        editor.get_by_label("Task title", exact=True).fill("Child140 edited")
        editor.get_by_label("Default tags", exact=True).fill("#child #verified")
        editor.get_by_role("textbox", name=re.compile("^Description")).fill("Synthetic <b>literal</b> notes")
        editor.get_by_role("button", name="Save task", exact=True).click()
        expect(editor).to_have_count(0)
        read = page.request.get(origin + f"/api/tasks/{child['id']}").json()
        assert read["tags"] == "#child #verified" and read["title"] == "Child140 edited"
        assert read["parent_id"] == parent["id"]

        # Existing hierarchy can be explicitly detached and restored without rewriting child tags.
        for parent_id in ("", parent["id"]):
            edit_task("Child140 edited")
            editor.get_by_role("combobox", name=re.compile("^Parent task")).select_option(parent_id)
            editor.get_by_role("button", name="Save task", exact=True).click()
            expect(editor).to_have_count(0)
            hierarchy = page.request.get(origin + f"/api/tasks/{child['id']}").json()
            assert hierarchy["parent_id"] == (parent_id or None)
            assert hierarchy["tags"] == "#child #verified"

        # A second client saves after this draft opened. The stale editor must not overwrite it.
        edit_task("Child140 edited")
        expect(editor.get_by_label("Task title", exact=True)).to_have_value("Child140 edited")
        snapshot = page.request.get(origin + "/api/tasks?status=all")
        changed = page.request.put(
            origin + f"/api/tasks/{child['id']}",
            data={"description": "Other client"},
            headers={"If-Match": snapshot.headers["etag"]},
        )
        assert changed.status == 200
        editor.get_by_role("textbox", name=re.compile("^Description")).fill("Stale draft")
        editor.get_by_role("button", name="Save task", exact=True).click()
        expect(editor.get_by_role("alert")).to_contain_text("workspace changed")
        assert page.request.get(origin + f"/api/tasks/{child['id']}").json()["description"] == "Other client"
        editor.get_by_role("button", name="Cancel", exact=True).click()
        page.reload()

        if width == 390:
            page.get_by_text("Manage tasks", exact=True).click()
        page.get_by_role("button", name="Statuses Config", exact=True).click()
        manager = page.get_by_role("dialog", name="Task statuses", exact=True)
        add = manager.get_by_role("form", name="Add status", exact=True)
        add.get_by_label("Status name", exact=True).fill("Review140")
        add.get_by_role("button", name="Add status", exact=True).click()
        status = manager.get_by_role("form", name="Review140", exact=True)
        expect(status).to_be_visible()
        status.get_by_label(re.compile("^Color")).fill("#123456")
        status.get_by_role("button", name="Save status", exact=True).click()
        expect(manager.get_by_role("status")).to_have_text("Status saved.")
        manager.get_by_role("button", name="Close / discard unsaved edits", exact=True).click()
        page.get_by_role("button", name="Move Child140 edited", exact=True).click()
        move = page.get_by_role("dialog", name="Move task", exact=True)
        statuses = page.request.get(origin + "/api/tasks/statuses").json()
        review = next(row for row in statuses if row["name"] == "Review140")
        move.get_by_role("combobox", name=re.compile("^Destination status")).select_option(review["id"])
        move.get_by_role("button", name="Move task", exact=True).click()
        expect(move).to_have_count(0)
        assert page.request.get(origin + f"/api/tasks/{child['id']}").json()["status_id"] == review["id"]

        own, sub, plan, work = seed_schedule(pg_engine, parent["id"], child["id"])
        plan_before = page.request.get(origin + f"/scheduled-sessions/{plan}").json()
        work_before = page.request.get(origin + f"/recorded-work/{work}").json()
        page.reload()
        page.get_by_role("button", name="Move Parent140", exact=True).click()
        move.get_by_role("combobox", name=re.compile("^Destination status")).select_option(
            next(row["id"] for row in statuses if row["name"] == "Done")
        )
        move.get_by_role("button", name="Move task", exact=True).click()
        policy = page.get_by_role("dialog", name="Task completed", exact=True)
        expect(policy).to_be_visible()
        expect(policy.get_by_label(re.compile("Plan \\(clear unavailable\\)"))).to_be_disabled()
        # Deselect the own legacy row, independently consent to subtree-only clear.
        policy.get_by_role("checkbox").nth(0).uncheck()
        policy.get_by_label(re.compile("Also clear 1 scheduled sessions on subtasks")).check()
        policy.get_by_role("button", name="Clear selected schedules", exact=True).click()
        expect(policy).to_have_count(0)
        assert page.request.get(origin + f"/scheduled-sessions/{plan}").json() == plan_before
        assert page.request.get(origin + f"/recorded-work/{work}").json() == work_before
        from sqlmodel import Session

        from timetrace.db.models import Session as Work

        with Session(pg_engine) as db:
            assert db.get(Work, own) is not None and db.get(Work, sub) is None

        # The child has no history after its explicit schedule clear; delete is deliberate.
        edit_task("Child140 edited")
        editor.get_by_role("button", name="Delete task", exact=True).filter(visible=True).click()
        deletion = page.get_by_role("dialog", name="Delete task?", exact=True)
        deletion.get_by_role("button", name="Confirm delete", exact=True).click()
        expect(deletion).to_have_count(0)
        restart()
        page.reload()
        persisted = page.request.get(origin + "/api/tasks?status=all").json()
        assert [row["id"] for row in persisted] == [parent["id"]]
        assert persisted[0]["status"] == "Done"
        assert page.request.get(origin + f"/scheduled-sessions/{plan}").json() == plan_before
        assert page.request.get(origin + f"/recorded-work/{work}").json() == work_before
        assert errors == []
        assert failures == [(409, origin + f"/api/tasks/{child['id']}")]
        assert len([item for item in writes if item == ("POST", origin + "/api/tasks")]) == 2
        for name in ("Clear Completed", "Assistant", "Schedule session"):
            assert page.get_by_role("button", name=name, exact=True).count() == 0


def test_lost_edit_acknowledgment_blocks_replay_and_recovers_by_read(runtime_url, tmp_path):
    with hosted_task_browser(runtime_url, tmp_path) as (page, origin, restart):
        page.goto(origin + "/tasks-preview?view=grouped")
        page.get_by_role("button", name="Create task", exact=True).click()
        dialog = page.get_by_role("dialog", name="Create task", exact=True)
        dialog.get_by_label("Task title", exact=True).fill("Ack140")
        dialog.get_by_role("button", name="Save task", exact=True).click()
        expect(dialog).to_have_count(0)
        saved = page.request.get(origin + "/api/tasks?status=all").json()[0]
        writes, acknowledgments = [], []

        def lose_ack(route):
            if route.request.method != "PUT":
                route.continue_()
                return
            writes.append(route.request.post_data_json)
            result = route.fetch()
            acknowledgments.append(result.status)
            assert result.status == 200
            route.abort("failed")

        page.route(origin + f"/api/tasks/{saved['id']}", lose_ack)
        page.get_by_role("button", name="Edit Ack140", exact=True).click()
        editor = page.get_by_role("dialog", name="Edit task", exact=True)
        editor.get_by_label("Task title", exact=True).fill("Ack140 saved")
        editor.get_by_role("button", name="Save task", exact=True).click()
        expect(editor.get_by_role("alert")).to_contain_text("write was not confirmed")
        expect(editor.get_by_role("button", name="Save task", exact=True)).to_be_disabled()
        editor.press("Control+Enter")
        assert writes == [{"title": "Ack140 saved"}] and acknowledgments == [200]
        assert page.request.get(origin + f"/api/tasks/{saved['id']}").json()["title"] == "Ack140 saved"
        editor.get_by_role("button", name="Close", exact=True).click()
        restart()
        page.reload()
        page.get_by_role("button", name="Edit Ack140 saved", exact=True).click()
        expect(editor.get_by_label("Task title", exact=True)).to_have_value("Ack140 saved")
        assert len(page.request.get(origin + "/api/tasks?status=all").json()) == 1
        assert len(writes) == 1


def test_second_client_status_rename_refuses_mixed_editor_snapshot(runtime_url, pg_engine, tmp_path):
    with hosted_task_browser(runtime_url, tmp_path) as (page, origin, restart):
        parent = page.request.post(origin + "/api/tasks", data={"title": "Rename140", "status": "To Do"}).json()
        snapshot = page.request.get(origin + "/api/tasks?status=all")
        child = page.request.post(
            origin + "/api/tasks",
            data={"title": "Rename child", "parent_id": parent["id"]},
            headers={"If-Match": snapshot.headers["etag"]},
        ).json()
        _, _, plan, work = seed_schedule(pg_engine, parent["id"], child["id"])
        plan_before = page.request.get(origin + f"/scheduled-sessions/{plan}").json()
        work_before = page.request.get(origin + f"/recorded-work/{work}").json()
        writes, errors = [], []
        page.on(
            "request", lambda req: writes.append((req.method, req.url)) if req.method not in {"GET", "HEAD"} else None
        )
        page.on("pageerror", lambda error: errors.append(str(error)))
        with page.expect_response(origin + "/api/tasks?status=all&sort=smart_gap_filler") as board:
            page.goto(origin + "/tasks-preview?view=grouped")
        edit = page.get_by_role("button", name="Edit Rename140", exact=True)
        expect(edit).to_be_enabled()
        # A genuinely separate online client renames the board's old Done choice.
        other = page.context.browser.new_context()
        try:
            statuses = other.request.get(origin + "/api/tasks/statuses")
            assert statuses.headers["etag"] == board.value.headers["etag"]
            done = next(row for row in statuses.json() if row["name"] == "Done")
            renamed = other.request.put(
                origin + f"/api/tasks/statuses/{done['id']}",
                data={"name": "Closed"},
                headers={"If-Match": statuses.headers["etag"]},
            )
            assert renamed.status == 200
        finally:
            other.close()
        with page.expect_response(origin + f"/api/tasks/{parent['id']}") as latest:
            edit.click()
        assert latest.value.status == 200
        assert latest.value.headers["etag"] != board.value.headers["etag"]
        editor = page.get_by_role("dialog", name="Edit task", exact=True)
        expect(editor.get_by_role("alert")).to_contain_text("Saved workspace changed")
        assert editor.get_by_role("button", name="Save task", exact=True).count() == 0
        assert editor.get_by_role("combobox").count() == 0
        editor.press("Control+Enter")
        assert writes == []
        assert page.request.get(origin + f"/api/tasks/{parent['id']}").json()["status"] == "To Do"
        editor.get_by_role("button", name="Close and refresh tasks", exact=True).click()
        expect(editor).to_have_count(0)
        expect(edit).to_be_enabled()
        edit.click()
        editor.get_by_role("combobox", name=re.compile("^Status")).select_option("Closed")
        editor.get_by_role("button", name="Save task", exact=True).click()
        policy = page.get_by_role("dialog", name="Task completed", exact=True)
        expect(policy).to_be_visible()
        policy.get_by_role("button", name="Keep them", exact=True).click()
        assert writes == [("PUT", origin + f"/api/tasks/{parent['id']}")]
        assert page.request.get(origin + f"/api/tasks/{parent['id']}").json()["status_id"] == done["id"]
        assert page.request.get(origin + f"/scheduled-sessions/{plan}").json() == plan_before
        assert page.request.get(origin + f"/recorded-work/{work}").json() == work_before
        assert errors == []
