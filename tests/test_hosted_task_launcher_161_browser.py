"""Built shared Task to time → FastAPI → restricted PostgreSQL, never mocked search."""

import re
from datetime import UTC, datetime, timedelta

import pytest
from hosted_task_browser_support import hosted_task_browser
from sqlmodel import Session
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_hosted_timer_workspace import timer_runtime_url as timer_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import ScheduledSession, Task
from timetrace.db.models import Session as Work


@pytest.mark.parametrize("width", [1440, 390])
def test_fuzzy_requires_explicit_choice_and_exact_timer_receipts_survive_replacement(
    timer_runtime_url, pg_engine, tmp_path, width
):
    now = datetime.now(UTC).replace(tzinfo=None)
    with Session(pg_engine) as seed:
        reading = Task(title="Reading", priority="low")
        other = Task(title="Reading notes", priority="high")
        worked = Task(title="Beta worked", priority="high")
        seed.add_all([reading, other, worked, Task(title="Alpha no work", priority="high")])
        seed.flush()
        reading_id, other_id = reading.id, other.id
        seed.add(
            Work(
                task_id=worked.id,
                kind="recorded_work",
                provenance="manual",
                start_time=now - timedelta(days=1, hours=1),
                end_time=now - timedelta(days=1),
                duration_seconds=3600,
            )
        )
        seed.add(
            ScheduledSession(
                task_id=reading_id,
                start_time=now - timedelta(minutes=10),
                end_time=now + timedelta(minutes=30),
                original_start=now - timedelta(minutes=10),
                original_end=now + timedelta(minutes=30),
            )
        )
        seed.commit()
    with hosted_task_browser(timer_runtime_url, tmp_path, width=width) as (page, origin, restart):
        from playwright.sync_api import expect

        posts = []
        searches = []
        page.on("request", lambda request: posts.append(request) if request.method == "POST" else None)
        page.on(
            "response",
            lambda response: (
                searches.append(response.json())
                if "/api/tasks/launcher?" in response.url and response.status == 200
                else None
            ),
        )
        page.goto(origin + "/tasks-preview")
        summary = page.locator(".calendar-timer-panel > summary")
        summary.click()
        launcher = page.get_by_role("region", name="Task to time", exact=True)
        field = launcher.get_by_label("Search by task title", exact=True)
        expect(launcher.get_by_role("button", name="Start timer for Reading", exact=True)).to_be_visible()
        expect(launcher.locator("li").first).to_contain_text("Reading")
        expect(launcher.locator("li").first).to_contain_text("Scheduled now")
        expect(launcher.locator("li").nth(1)).to_contain_text("Beta worked")
        expect(launcher.locator("li").nth(2)).to_contain_text("Alpha no work")
        # Typing is only a read. No fuzzy choice is selected by default, even with one result.
        field.fill("raeding")
        expect(launcher.get_by_text("Close match", exact=True).first).to_be_visible()
        before = len(posts)
        field.press("Enter")
        no_selection = "No task selected."
        if width == 1440:
            no_selection += " Choose a close match with an arrow key or its Start button."
        expect(launcher.get_by_text(no_selection, exact=True)).to_be_visible()
        assert len(posts) == before
        assert page.request.get(origin + "/timers").json()["timers"] == []
        with page.expect_response(
            lambda response: response.url == origin + "/timers" and response.request.method == "POST"
        ) as response:
            launcher.get_by_role("button", name="Start timer for Reading", exact=True).click()
        started = response.value.json()
        assert started["timer"]["task_id"] == reading_id
        operation = response.value.request.post_data_json["operation_id"]
        receipt = page.request.get(origin + "/operations/" + operation).json()
        assert receipt["result"] == started
        selected = page.get_by_role("group", name="Selected timer", exact=True)
        selected.get_by_role("button", name="Pause", exact=True).click()
        expect(selected.get_by_role("button", name="Resume", exact=True)).to_be_visible()
        paused = page.request.get(origin + "/timers/" + started["timer"]["id"]).json()
        field.fill("Reading notes")
        with page.expect_response(
            lambda response: response.url == origin + "/timers" and response.request.method == "POST"
        ) as response:
            launcher.get_by_role("button", name="Start timer for Reading notes", exact=True).click()
        second = response.value.json()["timer"]
        assert second["task_id"] == other_id and second["id"] != paused["id"]
        before = len(posts)
        page.get_by_role("button", name=re.compile("^Select Reading ·")).click()
        expect(selected.get_by_role("button", name="Resume", exact=True)).to_be_visible()
        assert len(posts) == before  # active selection remains independent, no implicit Resume.
        assert page.request.get(origin + "/timers/" + paused["id"]).json() == paused
        restart()
        page.reload()
        expect(summary).to_have_text("Timers (2)")
        summary.click()
        expect(page.get_by_role("button", name=re.compile("^Select Reading ·"))).to_be_visible()
        assert page.request.get(origin + "/operations/" + operation).json() == receipt
        assert page.request.get(origin + "/timers/" + paused["id"]).json() == paused
        assert any(
            row["match_kind"] == "fuzzy" and row["id"] == reading_id
            for response in searches
            for row in response["suggestions"]
        )
