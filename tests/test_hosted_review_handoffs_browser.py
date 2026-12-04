"""Read-only Review handoffs through built Chromium and real persistence (#178)."""

import os
import re
from datetime import datetime
from functools import partial
from urllib.parse import parse_qs, urlsplit

import pytest
from hosted_task_browser_support import hosted_task_browser
from sqlalchemy import create_engine
from sqlmodel import Session
from test_hosted_calendar_shell_162_browser import sqlite_calendar_browser
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import Session as HistoryRow
from timetrace.db.models import Task

ZONE = "America/New_York"
DAY = "2025-01-01"
WORK_NOTE = "Synthetic midnight fieldwork"


def seed_history(engine):
    with Session(engine) as db:
        task = Task(title="Midnight survey")
        db.add(task)
        db.flush()
        work = HistoryRow(
            task_id=task.id,
            kind="recorded_work",
            provenance="manual",
            notes=WORK_NOTE,
            tags="#Fieldwork",
            start_time=datetime(2025, 1, 2, 4, 45, 0, 123456),
            end_time=datetime(2025, 1, 2, 5, 15, 0, 123456),
            duration_seconds=1800,
        )
        db.add(work)
        db.flush()
        result = task.id, work.id
        db.commit()
        return result


@pytest.fixture(params=["sqlite", "postgres"])
def workspace(request, tmp_path, monkeypatch):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 after building React")
    hosted = request.param == "postgres"
    monkeypatch.setenv("TZ", ZONE)
    if hosted:
        url = request.getfixturevalue("task_runtime_url")
        engine = request.getfixturevalue("pg_engine")
        with engine.begin() as conn:
            conn.exec_driver_sql(f"GRANT UPDATE ON workspace_preferences TO {url.username}")
        launch = partial(hosted_task_browser, url, tmp_path)
    else:
        engine = create_engine(f"sqlite:///{tmp_path / 'calendar.sqlite'}")
        request.addfinalizer(engine.dispose)
        launch = partial(sqlite_calendar_browser, tmp_path)
    return hosted, engine, launch


def get_json(page, url):
    response = page.request.get(url)
    assert response.ok, response.text()
    return response.json()


def set_reporting_zone(page, origin):
    url = origin + "/api/workspace/preferences"
    prefs = get_json(page, url)
    prefs["preferences"]["reportingTimezone"] = ZONE
    response = page.request.put(url, data=prefs)
    assert response.ok, response.text()


def open_handoff(page, link, path, query):
    href = urlsplit(link.get_attribute("href"))
    assert href.path == path and parse_qs(href.query) == query
    with page.expect_popup() as popup:
        link.click()
    return popup.value


def observe_read_only(context, origin):
    # The source fixtures scope their pages; also keep new tabs on this loopback origin.
    context.route(
        "**/*", lambda route: route.continue_() if route.request.url.startswith(origin + "/") else route.abort()
    )
    writes = []

    def observe(request):
        if request.url.startswith(origin + "/") and request.method not in {"GET", "HEAD"}:
            writes.append((request.method, request.url))

    context.on("request", observe)
    return writes


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone"])
def test_revision_day_opens_calendar_with_the_same_date_and_filter(workspace, width):
    expect = pytest.importorskip("playwright.sync_api").expect
    hosted, engine, launch = workspace
    with launch(width=width, timezone_id=ZONE) as (page, origin, _restart):
        page.set_default_timeout(5000)
        _, work_id = seed_history(engine)
        if hosted:
            set_reporting_zone(page, origin)
        exact = origin + f"/recorded-work/{work_id}"
        before = get_json(page, exact)
        writes = observe_read_only(page.context, origin)
        revision = origin + f"/revision-preview?date={DAY}"
        page.goto(revision)
        day = page.get_by_role("article", name=f"Day review {DAY}", exact=True)
        expect(day.get_by_role("button", name="Save day review", exact=True)).to_be_visible()
        if width == 390:
            day.get_by_role("button", name="Show evidence", exact=True).click()
        day.get_by_role("button", name=re.compile(r"^#Fieldwork\b")).click()
        calendar = open_handoff(
            page,
            day.get_by_role("link", name="Open in Calendar", exact=True),
            "/calendar-preview",
            {"date": [DAY], "view": ["timeGridDay"], "tag": ["#Fieldwork"]},
        )
        destination = calendar.url
        entry = calendar.locator(f'.calendar-grid a[href*="entry={work_id}"]')
        expect(entry).to_be_visible()
        entry.click()
        details = calendar.get_by_role("dialog", name="Entry details", exact=True)
        expect(details).to_contain_text(WORK_NOTE)
        assert parse_qs(urlsplit(calendar.url).query)["entry"] == [work_id]
        calendar.reload()
        expect(details).to_contain_text(WORK_NOTE)
        calendar.go_back()
        expect(calendar).to_have_url(destination)
        expect(details).not_to_be_visible()
        calendar.close()
        expect(page).to_have_url(revision)
        expect(day.get_by_role("link", name="Open in Calendar", exact=True)).to_have_count(1)
        assert get_json(page, exact) == before
        assert writes == []


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone"])
def test_task_history_opens_exact_entries_or_the_start_day(workspace, width):
    expect = pytest.importorskip("playwright.sync_api").expect
    hosted, engine, launch = workspace
    # Intentionally disagree with the saved reporting zone on hosted.
    with launch(width=width, timezone_id="UTC" if hosted else ZONE) as (page, origin, _restart):
        page.set_default_timeout(5000)
        task_id, work_id = seed_history(engine)
        with Session(engine) as db:
            legacy = HistoryRow(
                task_id=task_id,
                notes="Synthetic uncertain history at the same time",
                start_time=datetime(2025, 1, 2, 4, 45, 0, 123456),
                end_time=datetime(2025, 1, 2, 5, 15, 0, 123456),
                duration_seconds=1800,
            )
            midnight = datetime(2025, 1, 3, 5)
            point = HistoryRow(
                task_id=task_id,
                notes="Synthetic midnight point",
                start_time=midnight,
                end_time=midnight,
                duration_seconds=0,
            )
            db.add_all([legacy, point])
            db.flush()
            legacy_id = legacy.id
            db.commit()
        if hosted:
            set_reporting_zone(page, origin)
        source = origin + f"/task-detail-preview?task={task_id}"
        stats_url = origin + f"/api/tasks/{task_id}/stats"
        before = get_json(page, stats_url)["sessions"]
        work_url = origin + f"/recorded-work/{work_id}"
        legacy_url = origin + (f"/agenda/legacy/{legacy_id}" if hosted else f"/sessions/{legacy_id}")
        work_before = get_json(page, work_url)
        legacy_before = get_json(page, legacy_url)
        writes = observe_read_only(page.context, origin)
        page.goto(source)
        history = page.get_by_role("region", name="Own session history", exact=True)
        for saved_id, exact_url, payload in ((work_id, work_url, work_before), (legacy_id, legacy_url, legacy_before)):
            row = history.get_by_role("listitem").filter(has_text=payload["notes"])
            link = row.get_by_role("link", name=re.compile(r"^Open exact entry in Agenda"))
            agenda = open_handoff(page, link, "/agenda-preview", {"date": [DAY], "entry": [saved_id]})
            inspector = agenda.locator("#entry-details")
            expect(inspector).to_contain_text(payload["notes"])
            if hosted:
                expect(inspector).to_contain_text(saved_id)
                with agenda.expect_response(exact_url, timeout=5000) as readback:
                    agenda.reload()
                assert readback.value.ok
                assert readback.value.json() == payload
            else:
                agenda.reload()
            expect(inspector).to_contain_text(payload["notes"])
            assert parse_qs(urlsplit(agenda.url).query) == {"date": [DAY], "entry": [saved_id]}
            agenda.close()
            expect(page).to_have_url(source)

        row = history.get_by_role("listitem").filter(has_text="Synthetic midnight point")
        link = row.get_by_role("link", name=re.compile(r"^Open Agenda day"))
        agenda = open_handoff(page, link, "/agenda-preview", {"date": ["2025-01-03"]})
        inspector = agenda.locator("#entry-details")
        expect(inspector).to_contain_text("Select an entry to inspect it.")
        destination = agenda.url
        # The real Agenda/Calendar nav establishes a history entry in the new tab.
        agenda.get_by_role("link", name="Calendar", exact=True).click()
        expect(agenda).to_have_url(re.compile(r"/calendar-preview\?date=2025-01-03(?:&|$)"))
        agenda.go_back()
        expect(agenda).to_have_url(destination)
        agenda.reload()
        expect(inspector).to_contain_text("Select an entry to inspect it.")
        agenda.close()
        page.reload()
        expect(history.get_by_role("link", name=re.compile(r"^Open exact entry in Agenda"))).to_have_count(2)
        assert get_json(page, stats_url)["sessions"] == before
        assert get_json(page, work_url) == work_before
        assert get_json(page, legacy_url) == legacy_before
        assert writes == []


def test_task_history_preserves_selectable_submillisecond_entries(workspace):
    expect = pytest.importorskip("playwright.sync_api").expect
    hosted, engine, launch = workspace
    day = "2025-01-03"
    midnight = datetime(2025, 1, 3, 5)
    later = midnight.replace(microsecond=700)
    with launch(width=1440, timezone_id=ZONE) as (page, origin, _restart):
        page.set_default_timeout(5000)
        if hosted:
            set_reporting_zone(page, origin)
        with Session(engine) as db:
            task = Task(title="Synthetic precision witness")
            db.add(task)
            db.flush()
            entries = [
                HistoryRow(task_id=task.id, notes=note, start_time=start, end_time=later, duration_seconds=0)
                for note, start in (("Midnight 700µs interval", midnight), ("Point 700µs after midnight", later))
            ]
            db.add_all(entries)
            db.flush()
            task_id = task.id
            saved = {row.id: row.notes for row in entries}
            db.commit()
        # The same public Agenda window shows both entries, not just an exact-GET fallback.
        window = origin + "/agenda?start=2025-01-03T05:00:00Z&end=2025-01-04T05:00:00Z"
        before = {row["id"]: row for row in get_json(page, window)["items"]}
        assert before.keys() == saved.keys()
        writes = observe_read_only(page.context, origin)
        page.goto(origin + f"/task-detail-preview?task={task_id}")
        history = page.get_by_role("region", name="Own session history", exact=True)
        for saved_id, note in saved.items():
            row = history.get_by_role("listitem").filter(has_text=note)
            agenda = open_handoff(
                page, row.get_by_role("link"), "/agenda-preview", {"date": [day], "entry": [saved_id]}
            )
            expect(agenda.locator("#entry-details")).to_contain_text(note)
            agenda.close()
        assert {row["id"]: row for row in get_json(page, window)["items"]} == before
        assert writes == []
