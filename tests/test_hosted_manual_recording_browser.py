"""Built Calendar recording, real PostgreSQL and a dropped HTTP acknowledgment."""

from uuid import uuid4

from hosted_task_browser_support import hosted_task_browser
from test_hosted_manual_recording import draft_for
from test_hosted_manual_recording import recording_runtime_url as recording_runtime_url
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


def assert_visible_recorded_work(page, row):
    from playwright.sync_api import expect

    event = page.get_by_role("region", name="Calendar grid", exact=True).locator(f'a[href*="entry={row["id"]}"]')
    expect(event).to_be_visible()
    # FullCalendar permits side-by-side overlap: the center may be covered by
    # the next event, while each entry's leading edge remains pointer-accessible.
    event.click(position={"x": 5, "y": 10})
    dialog = page.get_by_role("dialog", name="Entry details", exact=True)
    expect(dialog).to_be_in_viewport()
    assert_exact_recorded_work(page, row)
    dialog.get_by_role("button", name="Close details", exact=True).click()
    expect(event).to_be_focused()


def assert_exact_recorded_work(page, row):
    from playwright.sync_api import expect

    inspector = page.get_by_role("region", name="Recorded work details", exact=True)
    expect(inspector).to_contain_text(row["id"])
    expect(inspector).to_contain_text(row["notes"])
    expect(inspector).to_contain_text(row["scheduled_session_id"] or "None")
    expect(inspector).to_contain_text("Saved interval · Revision")
    assert inspector.locator("time").nth(0).get_attribute("datetime") == row["start_time"]
    assert inspector.locator("time").nth(1).get_attribute("datetime") == row["end_time"]
    expect(inspector.get_by_role("button", name="Adjust saved actual time", exact=True)).to_be_visible()
    expect(inspector.get_by_role("button", name="Change scheduled-session association", exact=True)).to_be_visible()


def test_calendar_manual_recording_lost_ack_recovers_without_replay(recording_runtime_url, tmp_path):
    from playwright.sync_api import expect

    with hosted_task_browser(recording_runtime_url, tmp_path) as (page, origin, restart):
        page.set_default_timeout(7000)
        errors, writes = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "request",
            lambda request: (
                writes.append((request.method, request.url)) if request.method not in {"GET", "HEAD"} else None
            ),
        )
        # Public API fixtures: an existing past plan and deliberately unlinked overlapping work.
        task = page.request.post(origin + "/api/tasks", data={"title": "Synthetic past work"})
        assert task.status == 201
        planned = page.request.post(
            origin + "/scheduled-sessions",
            data={
                "task_id": task.json()["id"],
                "start_time": "2025-01-02T09:00:00.123456Z",
                "end_time": "2025-01-02T10:00:00.654321Z",
            },
        )
        assert planned.status == 201
        plan = planned.json()
        draft = draft_for(plan, linked=False)
        approval = page.request.post(origin + "/recorded-work/preview", data=draft)
        assert approval.status == 200
        existing = page.request.post(
            origin + "/recorded-work",
            data={
                **draft,
                "operation_id": "existing-overlap",
                "consent_token": approval.json()["consent_token"],
            },
        )
        assert existing.status == 201
        existing_id = existing.json()["id"]
        page.goto(origin + f"/calendar-preview?date=2025-01-02&view=timeGridDay&entry={plan['id']}")
        page.get_by_role("button", name="Record work from this plan", exact=True).click()
        dialog = page.get_by_role("dialog", name="Record actual work", exact=True)
        attachment = dialog.get_by_label("Attach the entire interval to this plan", exact=True)
        expect(attachment).not_to_be_checked()
        attachment.check()
        dialog.get_by_label("Recorded start", exact=True).fill("2025-01-02T08:59:37")
        dialog.get_by_label("Recorded end", exact=True).fill("2025-01-02T10:02:43")
        dialog.get_by_label("Entry note", exact=True).fill("Synthetic interrupted Calendar recording")
        dialog.get_by_role("button", name="Preview recording", exact=True).click()
        preview = dialog.get_by_role("region", name="Recording preview", exact=True)
        expect(preview).to_contain_text(existing_id[-8:])
        save = dialog.get_by_role("button", name="Save linked recorded work", exact=True)
        expect(save).to_be_disabled()
        dialog.get_by_label("I reviewed the existing work and want to add this interval.", exact=True).check()
        captured = {}

        def lose_reply(route):
            # Commit through the actual API, then lose only the response at the browser transport boundary.
            result = route.fetch()
            assert result.status == 201, result.text()
            captured.update(result.json())
            route.abort("failed")

        page.route(origin + "/recorded-work", lose_reply)
        before = len([row for row in writes if row == ("POST", origin + "/recorded-work")])
        save.click()
        expect(dialog.get_by_role("alert")).to_contain_text("Recording not confirmed")
        dialog.get_by_role("button", name="Close to check recording", exact=True).click()
        details = page.get_by_role("dialog", name="Entry details", exact=True)
        expect(details.get_by_role("button", name="Record work from this plan", exact=True)).to_be_disabled()
        details.get_by_role("button", name="Close details", exact=True).click()
        expect(page.get_by_role("button", name="Record actual work", exact=True)).to_be_disabled()
        assert captured["start_time"] == "2025-01-02T08:59:37Z"
        assert captured["end_time"] == "2025-01-02T10:02:43Z"
        assert captured["scheduled_session_id"] == plan["id"]
        page.unroute(origin + "/recorded-work", lose_reply)
        restart()
        page.reload()
        expect(page.get_by_role("button", name="Record actual work", exact=True)).to_be_disabled()
        page.get_by_role("button", name="Check recording operation (read only)", exact=True).click()
        expect(page.get_by_text("Recording confirmed from its saved receipt.", exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="Record actual work", exact=True)).to_be_enabled()
        assert (
            page.request.get(origin + "/recorded-work/" + captured["id"]).json()["start_time"] == "2025-01-02T08:59:37Z"
        )
        assert page.request.get(origin + "/scheduled-sessions/" + plan["id"]).json() == {**plan, "revision": 2}
        agenda = page.request.get(origin + "/agenda?start=2025-01-02T00:00:00Z&end=2025-01-03T00:00:00Z").json()
        assert sorted(row["id"] for row in agenda["items"] if row["kind"] == "recorded_work") == sorted(
            [existing_id, captured["id"]]
        )
        page.reload()
        assert_visible_recorded_work(page, captured)
        assert len([row for row in writes if row == ("POST", origin + "/recorded-work")]) == before + 1
        assert not any("google-calendar" in url for _, url in writes)
        assert errors == []


def test_calendar_records_unassigned_and_completed_task_without_inferred_links(recording_runtime_url, tmp_path):
    from playwright.sync_api import expect

    with hosted_task_browser(recording_runtime_url, tmp_path) as (page, origin, restart):
        page.set_default_timeout(7000)
        writes, errors = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "request", lambda request: writes.append(request.url) if request.method not in {"GET", "HEAD"} else None
        )
        task = page.request.post(origin + "/api/tasks", data={"title": "Finished fieldwork", "status": "Done"})
        assert task.status == 201
        saved = []
        page.goto(origin + "/calendar-preview?date=2025-01-02&view=timeGridDay")
        for assigned in (False, True):
            page.get_by_role("button", name="Record actual work", exact=True).click()
            dialog = page.get_by_role("dialog", name="Record actual work", exact=True)
            if assigned:
                dialog.get_by_label("Find a task for this entry", exact=True).fill("Finished fieldwork")
                dialog.get_by_role("button", name="Finished fieldwork", exact=False).click()
            dialog.get_by_label("Recorded start", exact=True).fill("2025-01-02T09:13:27")
            dialog.get_by_label("Recorded end", exact=True).fill("2025-01-02T09:47:53")
            dialog.get_by_label("Entry note", exact=True).fill("Assigned entry" if assigned else "Taskless entry")
            dialog.get_by_role("button", name="Preview recording", exact=True).click()
            expect(dialog.get_by_role("region", name="Recording preview")).to_contain_text("No plan will be linked.")
            with page.expect_response(
                lambda response: response.request.method == "POST" and response.url == origin + "/recorded-work"
            ) as created:
                dialog.get_by_role("button", name="Save recorded work", exact=True).click()
            assert created.value.status == 201
            row = created.value.json()
            saved.append(row)
            expect(dialog).not_to_be_visible()
            expect(page.get_by_text(row["id"], exact=True)).to_be_visible()
            assert row["task_id"] == (task.json()["id"] if assigned else None)
            assert row["scheduled_session_id"] is None
            assert row["start_time"] == "2025-01-02T09:13:27Z"
            assert row["end_time"] == "2025-01-02T09:47:53Z"
        restart()
        page.reload()
        expect(page.get_by_role("button", name="Record actual work", exact=True)).to_be_enabled()
        for row in saved:
            assert_visible_recorded_work(page, row)
            read = page.request.get(origin + "/recorded-work/" + row["id"]).json()
            assert {
                key: read[key] for key in ("id", "start_time", "end_time", "task_id", "scheduled_session_id", "notes")
            } == {key: row[key] for key in ("id", "start_time", "end_time", "task_id", "scheduled_session_id", "notes")}
        # Exact work selection remains available outside both read cohorts without
        # inserting the interval into Calendar's start-window data or writing anything.
        writes_before = list(writes)
        for mode in ("calendar", "agenda"):
            page.goto(origin + f"/{mode}-preview?date=2025-01-03&view=timeGridDay&entry={saved[0]['id']}")
            assert_exact_recorded_work(page, saved[0])
            if mode == "calendar":
                expect(page.get_by_role("dialog", name="Entry details", exact=True)).to_be_in_viewport()
                expect(page.locator(".calendar-grid .calendar-event-recorded_work")).to_have_count(0)
            page.reload()
            assert_exact_recorded_work(page, saved[0])
        page.goto(origin + f"/calendar-preview?date=2025-01-03&entry={uuid4()}")
        expect(page.get_by_role("alert")).to_contain_text("This entry is unavailable")
        expect(page.get_by_role("region", name="Recorded work details", exact=True)).to_have_count(0)
        assert writes == writes_before
        assert errors == []
        assert page.request.get(origin + "/api/tasks/" + task.json()["id"]).json()["status"] == "Done"
