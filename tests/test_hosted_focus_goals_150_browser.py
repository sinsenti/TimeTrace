"""Built Focus & goals -> real FastAPI -> restricted disposable PostgreSQL."""

import re
from datetime import UTC, datetime

import pytest
from hosted_task_browser_support import hosted_task_browser
from sqlmodel import Session
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import Session as Work


@pytest.fixture
def focus_runtime_url(pg_engine, task_runtime_url):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        for table in (
            "goal_definition",
            "goal_settings_version",
            "goal_settings_receipt",
            "goal_reporting_context",
            "mutation_operation",
            "timer_notification",
            "session",
        ):
            conn.exec_driver_sql(f"GRANT INSERT, UPDATE ON {schema}.{table} TO {task_runtime_url.username}")
    return task_runtime_url


def test_built_goals_cap_focus_actions_reload_restart(focus_runtime_url, pg_engine, tmp_path):
    from playwright.sync_api import expect

    with hosted_task_browser(focus_runtime_url, tmp_path) as (page, origin, restart):
        task = page.request.post(origin + "/api/tasks", data={"title": "Synthetic Focus evidence"}).json()["id"]
        day = datetime.now(UTC).date().isoformat()
        with Session(pg_engine) as db:
            for start, end in [("00:00", "01:00"), ("00:30", "01:30")]:
                db.add(
                    Work(
                        task_id=task,
                        kind="recorded_work",
                        provenance="manual",
                        start_time=datetime.fromisoformat(f"{day}T{start}"),
                        end_time=datetime.fromisoformat(f"{day}T{end}"),
                    )
                )
            db.commit()
        errors, failures, requests = [], [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "response",
            lambda response: failures.append((response.status, response.url)) if response.status >= 400 else None,
        )
        page.on("request", lambda request: requests.append(request.url))
        page.goto(origin + "/timer-settings-preview")
        page.get_by_role("button", name="Add goal", exact=True).click()
        page.get_by_role("combobox", name=re.compile("^Activity or task group")).select_option(task)
        page.get_by_label("Target hours", exact=True).fill("1")
        page.get_by_role("button", name="Save goal", exact=True).click()
        card = page.get_by_role("article", name="Synthetic Focus evidence goal · day", exact=True)
        expect(card.get_by_text("200.0%", exact=True)).to_be_visible()
        expect(card.get_by_text("2h 00m recorded ·", exact=True)).to_be_visible()
        card.get_by_role("button", name="Edit Synthetic Focus evidence goal · day", exact=True).click()
        page.get_by_label("Target hours", exact=True).fill("1.5")
        page.get_by_role("combobox", name=re.compile("^Direction")).select_option("at_most")
        page.get_by_role("button", name="Save goal", exact=True).click()
        expect(card.get_by_text("30m over", exact=True)).to_be_visible()
        page.get_by_role("button", name="Focus & breaks", exact=True).click()
        page.get_by_role("button", name="Edit routine", exact=True).click()
        page.get_by_label("Enable focus routine", exact=True).check()
        page.get_by_label("Work period (minutes)", exact=True).fill("1")
        page.get_by_role("button", name="Save routine", exact=True).click()
        expect(page.get_by_text("Future defaults saved. Existing timers are unchanged.", exact=True)).to_be_visible()
        started = page.request.post(
            origin + "/timers", data={"operation_id": "browser-focus-start", "task_id": task}
        ).json()["timer"]
        page.reload()
        page.get_by_role("combobox", name=re.compile("^Apply to")).select_option("timer")
        page.get_by_role("combobox", name=re.compile("^Timer")).select_option(started["id"])
        # Cross a focus boundary through the public HTTP seam using the system clock boundary.
        # The browser stays open; no background evaluator or automatic pause is promised.
        page.get_by_role("button", name="Take break", exact=True).wait_for(timeout=75000)
        notices_url = origin + "/timer-notifications"
        notices = page.request.get(notices_url)
        assert notices.ok
        (due,) = (
            notice
            for notice in notices.json()["notices"]
            if notice["timer_id"] == started["id"]
            and notice["kind"] == "work_due"
            and notice["status"] != "cancelled"
            and not notice["acknowledged"]
        )
        ack_url = f"{notices_url}/{due['id']}/ack"
        # The click dispatches an asynchronous write; the separate API client must wait for its receipt.
        with page.expect_response(
            lambda response: response.url == ack_url and response.request.method == "POST"
        ) as ack:
            page.get_by_role("button", name="Dismiss notice", exact=True).click()
        assert ack.value.ok
        receipt = ack.value.json()
        assert (receipt["id"], receipt["acknowledged"]) == (due["id"], True)
        saved = page.request.get(notices_url)
        assert saved.ok
        (acknowledged,) = (notice for notice in saved.json()["notices"] if notice["id"] == due["id"])
        assert acknowledged["acknowledged"] is True
        page.get_by_role("button", name="Take break", exact=True).click()
        expect(page.get_by_role("button", name="Resume work", exact=True)).to_be_visible()
        timer = page.request.get(origin + f"/timers/{started['id']}").json()
        assert timer["state"] == "paused"
        page.get_by_role("button", name="Resume work", exact=True).click()
        expect(page.get_by_role("button", name="Resume work", exact=True)).to_have_count(0)
        before = page.request.get(origin + f"/timers/{started['id']}").json()
        assert before["state"] == "running"
        for do_restart in (False, True):
            if do_restart:
                restart()
            page.reload()
            page.get_by_role("button", name="Goals", exact=True).click()
            expect(card.get_by_text("30m over", exact=True)).to_be_visible()
            after = page.request.get(origin + f"/timers/{started['id']}").json()
            assert (after["id"], after["state"], after["running_start"], after["segments"]) == (
                before["id"],
                "running",
                before["running_start"],
                before["segments"],
            )
        assert page.get_by_role("option", name="Pause this timer for a break", exact=True).count() == 0
        assert page.get_by_role("button", name=re.compile("Allow browser notifications")).count() == 0
        assert errors == []
        assert failures == []
        assert not any(
            any(part in url for part in ("/idle/", "/google-calendar", "/api/ai", "/claim", "/result"))
            for url in requests
        )
