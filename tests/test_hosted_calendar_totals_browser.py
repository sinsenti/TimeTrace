"""Built Calendar Totals against real SQLite and disposable PostgreSQL (#174)."""

import os
import re
from datetime import datetime
from urllib.parse import parse_qs, urlsplit

import pytest
from hosted_task_browser_support import hosted_task_browser
from sqlalchemy import create_engine
from test_hosted_calendar_shell_162_browser import sqlite_calendar_browser
from test_hosted_calendar_totals import TOTALS_PATH, WINDOW, seed_totals
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


@pytest.mark.parametrize("backend", ["sqlite", "postgres"])
@pytest.mark.parametrize("width", [1440, 390])
def test_calendar_totals_survive_filter_reload_and_failed_read(request, tmp_path, backend, width):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("opt in to built Calendar browser checks")
    expect = pytest.importorskip("playwright.sync_api").expect
    hosted = backend == "postgres"
    timezone_id = "America/New_York"
    if hosted:
        url = request.getfixturevalue("plan_runtime_url")
        engine = request.getfixturevalue("pg_engine")
        with engine.begin() as conn:
            conn.exec_driver_sql(f"GRANT UPDATE ON workspace_preferences TO {url.username}")
            conn.exec_driver_sql(f"GRANT INSERT ON local_all_day_event TO {url.username}")
        browser = hosted_task_browser(url, tmp_path, width=width, timezone_id=timezone_id)
    else:
        engine = create_engine(f"sqlite:///{tmp_path / 'calendar.sqlite'}")
        browser = sqlite_calendar_browser(tmp_path, width, timezone_id=timezone_id)
    try:
        with browser as (page, origin, restart):
            page.set_default_timeout(7000)
            task_id, _ = seed_totals(engine)
            page.add_init_script("""if (!localStorage.getItem('timetrace_user_settings')) {
                localStorage.setItem('timetrace_user_settings', JSON.stringify({firstDayOfWeek: 0}));
            }""")
            if hosted:
                prefs_url = origin + "/api/workspace/preferences"
                saved = page.request.get(prefs_url).json()
                saved["preferences"]["firstDayOfWeek"] = 0
                response = page.request.put(prefs_url, data=saved)
                assert response.ok, response.text()
            event = page.request.post(
                origin + "/all-day-events",
                data={
                    "title": "Date-only notice",
                    "start_date": "2090-03-13",
                    "end_date": "2090-03-14",
                },
            )
            assert event.ok, event.text()
            traffic, errors = [], []
            page.on("request", lambda req: traffic.append((req.method, urlsplit(req.url))))
            page.on("pageerror", lambda error: errors.append(str(error)))
            endpoint = TOTALS_PATH if hosted else "/sessions"
            nav = origin + "/calendar-preview?date=2090-03-12&view=timeGridWeek"
            page.goto(nav)
            totals = page.locator("#calendar-totals")
            summary = totals.locator(":scope > summary")
            expect(summary).to_contain_text(re.compile(r"Week total:?\s*5\.0h"))
            expect(totals).not_to_have_attribute("open", "")
            summary.click()
            expect(totals).to_have_attribute("open", "")
            expect(totals.get_by_role("button", name=re.compile(r"#Shared\s+3\.0h\s+\(60\.0%\)"))).to_be_visible()
            expect(totals.get_by_role("button", name=re.compile(r"#Coast\s+1\.0h\s+\(20\.0%\)"))).to_be_visible()
            expect(totals.get_by_role("button", name=re.compile(r"#general\s+0\.5h\s+\(10\.0%\)"))).to_be_visible()
            expect(totals.get_by_role("button", name=re.compile(r"#Survey\s+1\.5h\s+\(30\.0%\)"))).to_be_visible()
            expect(totals.get_by_role("button", name=re.compile(r"Direct Session Log\s+2\.5h"))).to_be_visible()
            expect(totals).not_to_contain_text(re.compile(r"#Outside|#PlanOnly"))
            separator = page.get_by_role("separator", name="Resize totals")
            if width == 1440:
                grid = page.locator(".calendar-grid .fc").bounding_box()
                assert grid and totals.bounding_box()["x"] > grid["x"] + grid["width"]
                separator.press("Home")
                separator.press("ArrowLeft")
                saved_width = separator.get_attribute("aria-valuenow")
            else:
                expect(separator).to_be_hidden()
            grid_events = page.locator(".calendar-grid")
            notice = grid_events.get_by_text("Date-only notice", exact=True)
            plan = grid_events.get_by_text("Standalone native plan", exact=True)
            expect(notice).to_be_visible()
            expect(plan).to_be_visible()
            tag = totals.get_by_role("button", name=re.compile(r"#Shared\s+3\.0h"))
            task = totals.get_by_role("button", name=re.compile(r"Synthetic coastline\s+1\.0h"))
            initial_reads = [url for method, url in traffic if method == "GET" and url.path == endpoint]
            assert len(initial_reads) == 1
            bounds = parse_qs(initial_reads[0].query)
            assert {key: datetime.fromisoformat(bounds[key][0]) for key in WINDOW} == {
                key: datetime.fromisoformat(value) for key, value in WINDOW.items()
            }
            tag.click()
            expect(page).to_have_url(re.compile(r"tag=%23Shared"))
            expect(tag).to_have_attribute("aria-pressed", "true")
            expect(summary).to_contain_text("5.0h")
            task.click()
            expect(page).to_have_url(re.compile(f"task={task_id}"))
            expect(task).to_have_attribute("aria-pressed", "true")
            expect(summary).to_contain_text("5.0h")
            expect(plan).to_have_count(0)
            expect(notice).to_be_visible()
            assert [url for method, url in traffic if method == "GET" and url.path == endpoint] == initial_reads
            if restart:
                restart()
            page.route(f"**{endpoint}?*", lambda route: route.abort(), times=1)
            page.reload()
            retry = page.get_by_role("button", name="Retry totals", exact=True)
            expect(retry).to_be_visible()
            expect(page.locator(".calendar-grid .fc")).to_be_visible()
            retry.click()
            expect(summary).to_contain_text("5.0h")
            expect(totals).to_have_attribute("open", "")
            expect(task).to_have_attribute("aria-pressed", "true")
            if width == 1440:
                expect(separator).to_have_attribute("aria-valuenow", saved_width)
            task.click()
            expect(task).to_have_attribute("aria-pressed", "false")
            expect(summary).to_contain_text("5.0h")
            assert errors == []
            assert all(method == "GET" for method, _ in traffic)
            if hosted:
                assert not any(url.path == "/sessions" for _, url in traffic)

            # A real active timer owns unpublished time today, not a compatibility row.
            started = page.request.post(origin + "/timers", data={"operation_id": "totals-live", "tags": "#Live"})
            assert started.ok, started.text()
            assert len(page.request.get(origin + "/timers").json()["timers"]) == 1
            today = page.evaluate("new Date().toLocaleDateString('sv-SE')")
            page.goto(f"{origin}/calendar-preview?date={today}&view=timeGridDay")
            expect(summary).to_contain_text(re.compile(r"Day total:?\s*0\.0h"))
            expect(totals).not_to_contain_text("#Live")
            expect(totals.get_by_role("region", name="Tag breakdown")).to_contain_text("No activities in this range.")

            if hosted:
                prefs_before = page.request.get(prefs_url).json()
                page.goto(origin + "/settings-preview")
                policy = page.get_by_label("Range Totals sidebar", exact=True)
                remembered = page.get_by_label("Remember Totals as visible", exact=True)
                policy.select_option("true")
                expect(remembered).not_to_be_checked()
                page.reload()
                expect(policy).to_have_value("true")
                remembered.check()
                expect(policy).to_have_value("auto")
                assert page.request.get(prefs_url).json() == prefs_before
                page.goto(nav)
                expect(summary).to_contain_text("5.0h")
                expect(totals).to_have_attribute("open", "")
    finally:
        if not hosted:
            engine.dispose()
