"""Built React native Task recurrence on real disposable PostgreSQL (#159)."""

import re

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_task_recurrence import pg_engine as pg_engine
from test_hosted_task_recurrence import recurrence_runtime_url as recurrence_runtime_url
from test_hosted_task_recurrence import runtime_url as runtime_url
from test_hosted_task_recurrence import task_runtime_url as task_runtime_url

expect = pytest.importorskip("playwright.sync_api").expect


def plan_entries(page, view, title):
    if view == "calendar":
        return page.get_by_role("region", name="Calendar grid", exact=True).get_by_role("link", name=re.compile(title))
    return page.get_by_role("list", name=re.compile("^Day (timeline|entries)$")).get_by_role(
        "button", name=re.compile(title)
    )


@pytest.mark.parametrize("width", [1440, 390])
def test_create_revise_and_reopen_native_task_recurrence(recurrence_runtime_url, tmp_path, width):
    with hosted_task_browser(recurrence_runtime_url, tmp_path, width=width) as (page, origin, restart):
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(origin + "/tasks-preview?view=grouped")
        page.get_by_role("button", name="Create task", exact=True).click()
        editor = page.get_by_role("dialog", name="Create task", exact=True)
        editor.get_by_label("Task title", exact=True).fill("Survey159")
        editor.get_by_label("Estimated duration", exact=True).fill("60m")
        editor.get_by_text("More task details", exact=True).click()
        editor.get_by_label("Target day", exact=True).fill("2090-05-04")
        editor.get_by_text("Recurrence", exact=True).click()
        editor.get_by_label("Recurring", exact=True).check()
        editor.get_by_role("combobox", name=re.compile("^Recurrence frequency")).select_option("daily")
        editor.get_by_role("button", name="Save task", exact=True).click()
        expect(editor).to_have_count(0)
        task = page.request.get(origin + "/api/tasks?status=all").json()[0]
        assert task["recurrence_rrule"] == "FREQ=DAILY"
        path = origin + "/api/tasks/" + task["id"]

        def edit():
            card = page.get_by_role("article", name="Survey159", exact=True)
            expect(card).to_be_visible()
            button = card.get_by_role("button", name="Edit Survey159", exact=True)
            if not button.is_visible():
                card.get_by_role("button", name="More about Survey159", exact=True).click()
            button.click()
            dialog = page.get_by_role("dialog", name="Edit task", exact=True)
            dialog.get_by_text("Recurrence", exact=True).click()
            return dialog

        page.reload()
        editor = edit()
        expect(editor.get_by_role("combobox", name=re.compile("^Recurrence frequency"))).to_have_value("daily")
        editor.get_by_role("combobox", name=re.compile("^Recurrence frequency")).select_option("weekly")
        save = editor.get_by_role("button", name="Save task", exact=True)
        expect(save).to_be_disabled()
        editor.get_by_label("Apply to future projections only", exact=True).check()
        save.click()
        expect(editor).to_have_count(0)
        saved = page.request.get(path).json()
        assert saved["recurrence_rrule"] == "FREQ=WEEKLY"
        assert saved["recurrence_dtstart"] == task["recurrence_dtstart"]
        restart()
        page.reload()
        editor = edit()
        expect(editor.get_by_role("combobox", name=re.compile("^Recurrence frequency"))).to_have_value("weekly")
        expect(editor.get_by_text(re.compile("FREQ=WEEKLY"))).to_be_visible()
        editor.get_by_role("button", name="Cancel", exact=True).click()
        for view in ("calendar", "agenda"):
            page.goto(origin + f"/{view}-preview?date=2090-05-04&view=timeGridDay")
            expect(plan_entries(page, view, "Survey159")).to_be_visible()
        assert page.request.get(path).json() == saved
        rows = page.request.get(origin + "/agenda?start=2090-05-04T00:00:00Z&end=2090-05-08T00:00:00Z").json()["items"]
        assert len(rows) == 1 and rows[0]["is_virtual"]
        assert page.request.get(path + "/stats").json()["total_sessions"] == 0
        assert errors == []


def test_paused_custom_rule_reactivation_preserves_saved_rule_and_stale_draft_is_not_applied(
    recurrence_runtime_url, tmp_path
):
    with hosted_task_browser(recurrence_runtime_url, tmp_path) as (page, origin, restart):
        created = page.request.post(
            origin + "/api/tasks",
            data={
                "title": "Custom159",
                "is_recurring": False,
                "recurrence_rrule": "FREQ=DAILY;INTERVAL=2",
                "recurrence_dtstart": "2090-05-04T09:00:00Z",
                "recurrence_timezone": "UTC",
                "recurrence_duration_minutes": 60,
            },
        )
        assert created.status == 201
        task = created.json()
        path = origin + "/api/tasks/" + task["id"]
        page.goto(origin + "/tasks-preview?view=grouped")
        card = page.get_by_role("article", name="Custom159", exact=True)
        card.get_by_role("button", name="Edit Custom159", exact=True).click()
        editor = page.get_by_role("dialog", name="Edit task", exact=True)
        editor.get_by_text("Recurrence", exact=True).click()
        editor.get_by_label("Recurring", exact=True).check()
        expect(editor.get_by_role("combobox", name=re.compile("^Recurrence frequency"))).to_have_value("custom")
        editor.get_by_label("Apply to future projections only", exact=True).check()
        editor.get_by_role("button", name="Save task", exact=True).click()
        expect(editor).to_have_count(0)
        assert page.request.get(path).json()["recurrence_rrule"] == "FREQ=DAILY;INTERVAL=2"
        card.get_by_role("button", name="Edit Custom159", exact=True).click()
        editor.get_by_text("Recurrence", exact=True).click()
        editor.get_by_role("combobox", name=re.compile("^Recurrence frequency")).select_option("weekly")
        editor.get_by_label("Apply to future projections only", exact=True).check()
        other = page.request.get(path)
        changed = page.request.put(
            path, data={"description": "Other client"}, headers={"If-Match": other.headers["etag"]}
        )
        assert changed.status == 200
        editor.get_by_role("button", name="Save task", exact=True).click()
        expect(editor.get_by_role("alert")).to_contain_text("workspace changed")
        expect(editor.get_by_role("combobox", name=re.compile("^Recurrence frequency"))).to_have_value("weekly")
        assert page.request.get(path).json()["recurrence_rrule"] == "FREQ=DAILY;INTERVAL=2"
        restart()
        page.reload()
        card.get_by_role("button", name="Edit Custom159", exact=True).click()
        editor.get_by_text("Recurrence", exact=True).click()
        expect(editor.get_by_role("combobox", name=re.compile("^Recurrence frequency"))).to_have_value("custom")
        expect(editor.get_by_text(re.compile("FREQ=DAILY;INTERVAL=2"))).to_be_visible()


def test_rule_revision_and_restore_preserve_moved_skip_and_linked_history_after_process_replacement(
    recurrence_runtime_url, pg_engine, tmp_path
):
    from datetime import datetime
    from uuid import uuid4

    from sqlmodel import Session

    from timetrace.db.models import Session as Work

    with hosted_task_browser(recurrence_runtime_url, tmp_path) as (page, origin, restart):
        created = page.request.post(
            origin + "/api/tasks",
            data={
                "title": "Anchors159",
                "is_recurring": True,
                "recurrence_rule": "daily",
                "assigned_date": "2090-05-04",
                "estimated_minutes": 60,
                "recurrence_timezone": "UTC",
            },
        )
        assert created.status == 201
        task = created.json()
        path = origin + "/api/tasks/" + task["id"]
        agenda = origin + "/agenda?start=2090-05-04T00:00:00Z&end=2090-05-08T00:00:00Z"
        first, second, third, fourth = page.request.get(agenda).json()["items"]
        moved = page.request.put(
            origin + "/scheduled-sessions/" + first["id"],
            data={
                "start_time": "2090-05-04T11:00:00Z",
                "end_time": "2090-05-04T12:00:00Z",
                "expected_projection_revision": first["projection_revision"],
            },
        )
        assert moved.status == 200
        moved = moved.json()
        skip = origin + "/scheduled-sessions/" + second["id"]
        preview = page.request.get(skip + "/removal-preview").json()
        assert (
            page.request.post(
                skip + "/removal",
                data={
                    "action": "remove_schedule",
                    "consent_token": preview["consent_token"],
                    "operation_id": str(uuid4()),
                },
            ).status
            == 200
        )
        with Session(pg_engine) as db:
            work = Work(
                task_id=task["id"],
                scheduled_session_id=moved["id"],
                kind="recorded_work",
                provenance="manual",
                start_time=datetime(2020, 5, 4, 9),
                end_time=datetime(2020, 5, 4, 9, 20),
                duration_seconds=1200,
                notes="Retained history159",
            )
            db.add(work)
            db.commit()
            work_path = origin + "/recorded-work/" + work.id
        before_work = page.request.get(work_path).json()
        for rule in ("weekly", "daily"):
            page.goto(origin + "/tasks-preview?view=grouped")
            page.get_by_role("article", name="Anchors159", exact=True).get_by_role(
                "button", name="Edit Anchors159", exact=True
            ).click()
            editor = page.get_by_role("dialog", name="Edit task", exact=True)
            editor.get_by_text("Recurrence", exact=True).click()
            editor.get_by_role("combobox", name=re.compile("^Recurrence frequency")).select_option(rule)
            expect(editor.get_by_role("button", name="Save task", exact=True)).to_be_disabled()
            editor.get_by_label("Apply to future projections only", exact=True).check()
            editor.get_by_role("button", name="Save task", exact=True).click()
            expect(editor).to_have_count(0)
        restart()
        page.reload()
        assert page.request.get(path).json()["recurrence_dtstart"] == task["recurrence_dtstart"]
        rows = page.request.get(agenda).json()["items"]
        assert [row["id"] for row in rows] == [moved["id"], third["id"], fourth["id"]]
        assert rows[1]["is_virtual"] and rows[2]["is_virtual"]
        for view in ("calendar", "agenda"):
            page.goto(origin + f"/{view}-preview?date=2090-05-04&view=timeGridDay&entry=" + first["id"])
            inspector = page.get_by_role("region", name="Native plan details", exact=True)
            expect(inspector).to_contain_text(moved["id"])
            current = page.request.get(origin + "/agenda/occurrences/" + first["id"]).json()
            for field in ("original_start", "original_end", "start_time", "end_time", "occurrence_start"):
                assert current[field] == moved[field]
            page.goto(origin + f"/{view}-preview?date=2090-05-05&view=timeGridDay")
            assert "entry=" not in page.url
            if view == "calendar":
                expect(page.get_by_role("dialog", name="Entry details", exact=True)).to_have_count(0)
            else:
                expect(inspector).to_be_visible()
                expect(inspector.get_by_role("heading")).to_have_text(["Entry details"])
                expect(inspector.get_by_role("button")).to_have_count(0)
            expect(plan_entries(page, view, "Anchors159")).to_have_count(0)
        assert page.request.get(work_path).json() == before_work


@pytest.mark.parametrize("width", [1440, 390])
def test_negative_effective_recurrence_duration_is_refused_without_losing_editor_draft(
    recurrence_runtime_url, tmp_path, width
):
    with hosted_task_browser(recurrence_runtime_url, tmp_path, width=width) as (page, origin, restart):
        page.goto(origin + "/tasks-preview?view=grouped")
        page.get_by_role("button", name="Create task", exact=True).click()
        editor = page.get_by_role("dialog", name="Create task", exact=True)
        editor.get_by_label("Task title", exact=True).fill("Invalid duration159")
        editor.get_by_label("Estimated duration", exact=True).fill("-5m")
        editor.get_by_text("More task details", exact=True).click()
        editor.get_by_label("Target day", exact=True).fill("2090-05-04")
        editor.get_by_text("Recurrence", exact=True).click()
        editor.get_by_label("Recurring", exact=True).check()
        with page.expect_response(
            lambda response: response.request.method == "POST" and response.url == origin + "/api/tasks"
        ) as refused:
            editor.get_by_role("button", name="Save task", exact=True).click()
        assert refused.value.status == 400
        expect(editor.get_by_role("alert")).to_contain_text("Recurrence duration must be positive")
        expect(editor.get_by_label("Estimated duration", exact=True)).to_have_value("-5m")
        expect(editor.get_by_label("Recurring", exact=True)).to_be_checked()
        assert page.request.get(origin + "/api/tasks?status=all").json() == []
        assert (
            page.request.get(origin + "/agenda?start=2090-05-04T00:00:00Z&end=2090-05-08T00:00:00Z").json()["items"]
            == []
        )
        editor.get_by_label("Estimated duration", exact=True).fill("60m")
        editor.get_by_role("button", name="Save task", exact=True).click()
        expect(editor).to_have_count(0)
        saved = page.request.get(origin + "/api/tasks?status=all").json()
        assert len(saved) == 1 and saved[0]["recurrence_duration_minutes"] == 60
        restart()
        page.reload()
        expect(page.get_by_role("article", name="Invalid duration159", exact=True)).to_be_visible()
        rows = page.request.get(origin + "/agenda?start=2090-05-04T00:00:00Z&end=2090-05-08T00:00:00Z").json()["items"]
        assert len(rows) == 4 and all(row["is_virtual"] for row in rows)
