"""Imported uncertain history stays visible/read-only without entering performed-work reports."""

import re
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, create_engine, select
from test_hosted_rehearsal_155 import read_only_runtime, sqlite_source
from test_postgres_spike import pg_engine as pg_engine

from timetrace.core.recurrence import format_occurrence_id
from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.hosted_rehearsal import import_snapshot, snapshot_sqlite
from timetrace.db.models import RecurrenceException, Task
from timetrace.db.models import Session as History
from timetrace.db.session import get_session
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app


@pytest.fixture
def legacy_source(tmp_path):
    source, timer = sqlite_source(tmp_path)
    engine = create_engine(f"sqlite:///{source}")
    start = datetime(2025, 5, 4, 9, 0, 0, 123456)
    anchor = (start - timedelta(days=2)).replace(microsecond=0)
    with Session(engine) as db:
        task = Task(
            title="Imported coastal history",
            is_recurring=True,
            recurrence_rrule="FREQ=DAILY;COUNT=3",
            recurrence_dtstart=anchor,
            recurrence_duration_minutes=30,
            recurrence_timezone="UTC",
        )
        db.add(task)
        db.flush()
        ordinary = History(
            task_id=task.id,
            start_time=start,
            end_time=start + timedelta(minutes=20),
            duration_seconds=1200,
            notes="Ordinary uncertain import",
        )
        override = History(
            task_id=task.id,
            start_time=start + timedelta(hours=2),
            end_time=start + timedelta(hours=3),
            duration_seconds=3600,
            notes="Moved uncertain recurrence import",
        )
        work = History(
            task_id=task.id,
            start_time=start + timedelta(hours=4),
            end_time=start + timedelta(hours=4, minutes=10),
            duration_seconds=600,
            kind="recorded_work",
            provenance="manual",
        )
        db.add_all([ordinary, override, work])
        db.flush()
        db.add(RecurrenceException(task_id=task.id, occurrence_start=anchor, kind="override", session_id=override.id))
        db.commit()
        values = {
            "ordinary": ordinary.id,
            "override": override.id,
            "work": work.id,
            "task": task.id,
            "occurrence": format_occurrence_id(task.id, anchor),
        }
    yield engine, source, timer, values
    engine.dispose()


@pytest.fixture
def imported_legacy(pg_engine, legacy_source, tmp_path):
    _, source, timer, values = legacy_source
    archive = snapshot_sqlite(source, timer, tmp_path / "archive", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    report = import_snapshot(
        archive,
        pg_engine.url,
        preferences={
            "appearance": "light",
            "lightTheme": "refined",
            "theme": "midnight",
            "defaultView": "timeGridDay",
            "firstDayOfWeek": 1,
            "slotDuration": 30,
            "calendarDensity": 72,
            "autoScrollNow": False,
            "reportingTimezone": "UTC",
        },
        stopped_synthetic=True,
    )
    assert report["imported"]["session"]["count"] == 3
    with read_only_runtime(pg_engine) as url:
        yield url, values


@pytest.mark.parametrize("backend", ["sqlite", "postgres"])
def test_legacy_exact_reads_keep_identity_metadata_and_report_exclusion(backend, request, legacy_source):
    engine, _, _, values = legacy_source
    if backend == "postgres":
        url, values = request.getfixturevalue("imported_legacy")
        app = create_hosted_app(url, workspace_ui=True)
        engine = request.getfixturevalue("pg_engine")
    else:
        app = create_daemon_app()

        def session():
            with Session(engine) as db:
                yield db

        app.dependency_overrides[get_session] = session
    client = TestClient(app)
    try:
        for name in ("ordinary", "override"):
            response = client.get("/agenda/legacy/" + values[name])
            assert response.status_code == 200, response.text
            row = response.json()
            assert row["id"] == values[name] and row["kind"] == "legacy_uncertain"
            assert row["start_time"].endswith(".123456Z")
            assert row["end_time"].endswith(".123456Z")
            assert row["revision"] == 1 and not row["is_virtual"]
            assert client.get("/recorded-work/" + values[name]).status_code == 404
            assert client.get("/scheduled-sessions/" + values[name]).status_code == 404
            assert client.put("/agenda/legacy/" + values[name], json={}).status_code == 405
        exact = client.get("/agenda/legacy/" + values["override"]).json()
        assert exact["series_task_id"] == values["task"]
        assert exact["occurrence_start"] == "2025-05-02T09:00:00Z"
        assert client.get("/agenda/occurrences/" + values["occurrence"]).json() == exact
        assert client.get("/agenda/legacy/" + values["work"]).status_code == 404
        assert client.get("/agenda/legacy/missing").status_code == 404
        for cohort in ("start", "overlap"):
            response = client.get(
                "/agenda",
                params={"start": "2025-05-04T00:00:00Z", "end": "2025-05-05T00:00:00Z", "legacy_cohort": cohort},
            )
            assert response.status_code == 200, response.text
            rows = {row["id"]: row for row in response.json()["items"]}
            assert rows[values["ordinary"]]["kind"] == rows[values["override"]]["kind"] == "legacy_uncertain"
            assert rows[values["work"]]["kind"] == "recorded_work"
        report = client.post(
            "/analytics/query",
            json={
                "timezone": "UTC",
                "query": {
                    "source": "recorded_work",
                    "measure": "recorded_task_time",
                    "group_by": [],
                    "date_range": {"preset": "custom", "start_date": "2025-05-04", "end_date": "2025-05-04"},
                },
            },
        )
        assert report.status_code == 200, report.text
        assert report.json()["total"] == pytest.approx(1 / 6)
        with Session(engine) as db:
            assert len(db.exec(select(History)).all()) == 3
            assert len(db.exec(select(RecurrenceException)).all()) == 1
    finally:
        client.close()


def test_legacy_read_not_added_to_default_api_only(imported_legacy):
    url, values = imported_legacy
    with TestClient(create_hosted_app(url)) as app:
        assert app.get("/agenda/legacy/" + values["ordinary"]).status_code == 404


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone"])
def test_built_imported_uncertain_history_exact_links_survive_process_replacement(imported_legacy, tmp_path, width):
    from hosted_task_browser_support import hosted_task_browser

    url, values = imported_legacy
    with hosted_task_browser(url, tmp_path, width=width, has_touch=width == 390) as (page, origin, restart):
        from playwright.sync_api import expect

        errors, writes = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda req: writes.append(req.url) if req.method not in {"GET", "HEAD"} else None)
        for mode in ("calendar", "agenda"):
            page.goto(origin + f"/{mode}-preview?date=2025-05-04&view=timeGridDay")
            for name in ("ordinary", "override"):
                # Both compositions must render the retained row, not just support a hidden exact URL.
                if mode == "calendar":
                    events = page.locator(".calendar-event-legacy_uncertain")
                    expect(events).to_have_count(2)
                    event = events.nth(0 if name == "ordinary" else 1)
                else:
                    if width == 1440:
                        expect(page.locator(".ledger-group")).to_have_count(2)
                        for group in page.locator(".ledger-group").all():
                            if group.get_attribute("open") is None:
                                group.locator("summary").click()
                    events = page.locator(".history").get_by_role("button", name=re.compile("Uncertain legacy"))
                    expect(events).to_have_count(2)
                    event = events.nth(0 if name == "ordinary" else 1)
                if mode == "calendar" and width == 390:
                    event.tap()
                else:
                    event.click()
                dialog = page.get_by_role("dialog", name="Entry details", exact=True)
                if mode == "calendar":
                    expect(
                        dialog.get_by_role("region", name="Uncertain legacy details", exact=True)
                    ).to_be_in_viewport()
                else:
                    expect(dialog).to_have_count(0)
                details = page.get_by_role("region", name="Uncertain legacy details", exact=True)
                expect(details).to_contain_text(values[name])
                expect(details).to_contain_text("Read-only")
                expect(details).to_contain_text("not performed work")
                assert set(details.get_by_role("button").all_text_contents()) <= {
                    "Start again",
                    "Back to selected entry",
                }
                assert "entry=" + values[name] in page.url
                other = "Agenda" if mode == "calendar" else "Calendar"
                link = details.get_by_role("link", name=f"Open this entry in {other}", exact=True)
                assert "entry=" + values[name] in link.get_attribute("href")
                link.click()
                expect(details).to_contain_text(values[name])
                page.goto(origin + f"/{mode}-preview?date=2025-05-04&view=timeGridDay&entry={values[name]}")
                expect(details).to_contain_text(values[name])
                if mode == "calendar":
                    dialog.get_by_role("button", name="Close details", exact=True).click()
                    expect(event).to_be_focused()
            for entry in (values["ordinary"], values["override"], values["occurrence"]):
                page.goto(origin + f"/{mode}-preview?date=2025-06-01&view=timeGridDay&entry={entry}")
                details = page.get_by_role("region", name="Uncertain legacy details", exact=True)
                expect(details).to_contain_text(
                    values["ordinary"] if entry == values["ordinary"] else values["override"]
                )
                page.reload()
                if mode == "calendar":
                    expect(dialog).to_be_in_viewport()
                expect(details).to_contain_text("Read-only")
                restart()
                page.reload()
                expect(details).to_contain_text("not performed work")
                assert set(details.get_by_role("button").all_text_contents()) <= {
                    "Start again",
                    "Back to selected entry",
                }
        assert errors == []
        assert writes == []
