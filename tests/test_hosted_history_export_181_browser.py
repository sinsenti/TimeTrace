"""Download saved-history files from built Agenda on paired disposable stores."""

import csv
import io
import os
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from hosted_task_browser_support import hosted_task_browser
from sqlmodel import Session, create_engine
from test_hosted_agenda_layout_163_browser import sqlite_agenda_browser
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import ScheduledSession, Task
from timetrace.db.models import Session as SavedSession
from timetrace.hosted import create_hosted_app

ZONE = "America/New_York"
DAY = "2000-04-02"  # Starts 05:00Z; next local midnight is 04:00Z (spring DST).
EXPORT = "/api/agenda/history-export/preview"
UNSAFE_NOTE = "\ufeff =SUM(1,2)\nÉcho | <b>[note]</b>"


def seed(engine, future):
    task = Task(title="CAFÉ % desk | <b>[title]</b>", tags="#discovery-only")
    other = Task(title="CAFÉ desk", tags="#discovery-only")

    def row(identifier, start, end, *, kind="recorded_work", task_id=task.id, tags="#ÉTÉ", note="Écho"):
        return SavedSession(
            id=str(UUID(int=identifier)),
            task_id=task_id,
            start_time=datetime.fromisoformat(start),
            end_time=datetime.fromisoformat(end) if end else None,
            tags=tags,
            notes=note,
            kind=kind,
            provenance="manual" if kind == "recorded_work" else None,
        )

    first = row(10, "2000-04-02T05:15:00.123456", "2000-04-02T05:45:00.123456", note=UNSAFE_NOTE)
    overlap = row(11, "2000-04-02T05:30", "2000-04-02T06:00")
    overnight = row(12, "2000-04-03T03:45", "2000-04-03T04:15")
    uncertain = row(13, "2000-04-02T07:15", None, kind="legacy_uncertain")
    carry_in = row(14, "2000-04-02T04:45", "2000-04-02T05:15")
    next_day = row(15, "2000-04-03T04:00", "2000-04-03T04:15")
    misses_title = row(16, "2000-04-02T08:00", "2000-04-02T08:10", task_id=other.id)
    misses_tag = row(17, "2000-04-02T08:00", "2000-04-02T08:10", tags="#other")
    misses_note = row(18, "2000-04-02T08:00", "2000-04-02T08:10", note="Elsewhere")
    plan_start, plan_end = datetime(2000, 4, 2, 9), datetime(2000, 4, 2, 10)
    plan = ScheduledSession(
        task_id=task.id,
        start_time=plan_start,
        end_time=plan_end,
        original_start=plan_start,
        original_end=plan_end,
        tags="#ÉTÉ",
        notes="Écho",
    )
    recurring = Task(
        title="CAFÉ % projection",
        tags="#ÉTÉ",
        is_recurring=True,
        recurrence_rule="daily",
        recurrence_rrule="FREQ=DAILY;COUNT=4",
        recurrence_dtstart=future.replace(tzinfo=None),
        recurrence_timezone="UTC",
        recurrence_duration_minutes=30,
    )
    with Session(engine) as db:
        db.add_all([task, other, recurring])
        db.flush()
        db.add_all(
            [plan, first, overlap, overnight, uncertain, carry_in, next_day, misses_title, misses_tag, misses_note]
        )
        db.add_all([row(i, "2000-04-04T10:00", "2000-04-04T11:00") for i in range(1000, 3001)])
        ids = task.id, first.id, overlap.id, overnight.id, uncertain.id
        db.commit()
    return ids


@pytest.mark.parametrize("backend", ["postgres", "sqlite"])
@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone"])
def test_agenda_downloads_exact_bounded_saved_history(request, tmp_path, monkeypatch, backend, width):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 after building React")
    pytest.importorskip("playwright.sync_api")
    from playwright.sync_api import expect

    options = dict(timezone_id=ZONE, has_touch=width == 390)
    future = (datetime.now(UTC) + timedelta(days=2)).replace(hour=12, minute=0, second=0, microsecond=0)
    if backend == "postgres":
        monkeypatch.setenv("TZ", "UTC")  # The hosted process is not the browser's clock.
        runtime = request.getfixturevalue("plan_runtime_url")
        fixture_engine = request.getfixturevalue("pg_engine")
        identifiers = seed(fixture_engine, future)
        workspace = hosted_task_browser(runtime, tmp_path, width=width, **options)
    else:
        workspace = sqlite_agenda_browser(tmp_path, width, **options)

    with workspace as (page, origin, _restart):
        if backend == "sqlite":
            fixture_engine = create_engine(f"sqlite:///{tmp_path / 'local.sqlite'}")
            identifiers = seed(fixture_engine, future)
        task, first, overlap, overnight, uncertain = identifiers
        started = page.request.post(f"{origin}/timers", data={"task_id": task, "operation_id": "export-fixture-start"})
        assert started.ok, started.text()
        timer_id = started.json()["timer"]["id"]
        timer_day = datetime.now(ZoneInfo(ZONE)).date().isoformat()
        errors, writes = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda req: writes.append(urlsplit(req.url).path) if req.method == "POST" else None)
        page.goto(f"{origin}/agenda-preview?date={DAY}")
        if width == 390:
            page.locator(".agenda-history-filters > summary").click()
        page.get_by_role("searchbox", name="History task title", exact=True).fill("café %")
        page.get_by_role("searchbox", name="Task tag").fill("été")
        page.get_by_role("searchbox", name="Entry or plan note", exact=True).fill("éCHO")
        launch = page.get_by_role("button", name="Export saved history", exact=True)
        expect(launch).to_be_enabled(timeout=2000)
        launch.click()
        dialog = page.get_by_role("dialog", name="Saved history export", exact=True)
        for label in ("From local start day", "Through local start day"):
            expect(dialog.get_by_label(label)).to_have_value(DAY)
        status = dialog.get_by_role("status")
        download = dialog.get_by_role("button", name="Download preview", exact=True)
        preview = dialog.get_by_role("textbox", name="Immutable report preview", exact=True)

        def read(button, code=200):
            with page.expect_response(lambda response: urlsplit(response.url).path == EXPORT) as reply:
                dialog.get_by_role("button", name=button, exact=True).click()
            response = reply.value
            assert response.status == code, response.text()
            return response.json()

        def actual_file(format, envelope):
            dialog.get_by_label("Report format", exact=True).select_option(format)
            artifact = envelope[format]
            # Textareas normalize CRLF, but the file must preserve CSV's original CRLF bytes.
            expect(preview).to_have_value(artifact["content"].replace("\r\n", "\n"))
            with page.expect_download() as downloaded:
                download.click()
            assert downloaded.value.suggested_filename == artifact["filename"]
            saved = tmp_path / artifact["filename"]
            downloaded.value.save_as(saved)
            result = saved.read_bytes()
            assert result == artifact["content"].encode()
            assert len(result) == artifact["byte_count"]
            return result.decode()

        ledger = page.request.get(f"{origin}/agenda?start=2000-04-02T05:00:00Z&end=2000-04-03T04:00:00Z")
        assert ledger.ok
        ledger_items = ledger.json()["items"]
        assert any(row["kind"] == "scheduled_session" and not row["id"].startswith("virt:") for row in ledger_items)
        eligible = read("Load eligible rows")
        assert {k: eligible["request"][k] for k in ("title", "tag", "note")} == {
            "title": "café %",
            "tag": "été",
            "note": "éCHO",
        }
        assert [row["id"] for row in eligible["rows"]] == [first, overlap, overnight]
        assert eligible["timezone"] == ZONE
        assert eligible["summed_recorded_work_seconds"] == 5400
        assert eligible["elapsed_recorded_time_seconds"] == 4499.876544
        expect(status).to_contain_text("3 eligible start-day rows")
        for identifier in (first, overlap):
            dialog.get_by_role("checkbox", name=f"Select {identifier}", exact=True).check()
        selected = read("Preview checkbox selection")
        assert selected["request"]["selected_ids"] == [first, overlap]
        assert selected["summed_recorded_work_seconds"] == 3600
        assert selected["elapsed_recorded_time_seconds"] == 2699.876544
        rows = list(csv.DictReader(io.StringIO(actual_file("csv", selected))))
        assert [row["id"] for row in rows] == [first, overlap]
        assert rows[0] == {
            "id": first,
            "classification": "recorded_work",
            "task_id": task,
            "task_name": "CAFÉ % desk | <b>[title]</b>",
            "start": "2000-04-02T00:15:00.123456-05:00",
            "end": "2000-04-02T00:45:00.123456-05:00",
            "duration_seconds": "1800.0",
            "note": "'" + UNSAFE_NOTE,
            "source": "manual",
            "timezone": ZONE,
        }
        md = actual_file("markdown", selected)
        assert first in md and overlap in md and overnight not in md and uncertain not in md
        assert r"Écho \| &lt;b&gt;\[note\]&lt;/b&gt;" in md
        assert "<b>" not in md
        assert "Summed recorded work: 3600.0 seconds" in md
        assert "Elapsed recorded time: 2699.876544 seconds" in md

        dialog.get_by_label("Include uncertain legacy history").check()
        all_matches = read("Preview all filtered matches")
        rows = list(csv.DictReader(io.StringIO(actual_file("csv", all_matches))))
        assert [row["id"] for row in rows] == [first, overlap, uncertain, overnight]
        assert rows[2]["classification"] == "legacy_uncertain" and rows[2]["duration_seconds"] == ""
        assert rows[-1]["start"] == "2000-04-02T23:45:00-04:00"
        assert rows[-1]["end"] == "2000-04-03T00:15:00-04:00"
        assert all_matches["summed_recorded_work_seconds"] == eligible["summed_recorded_work_seconds"]
        assert all_matches["elapsed_recorded_time_seconds"] == eligible["elapsed_recorded_time_seconds"]
        assert "uncertain legacy: 1 (zero recorded credit)" in actual_file("markdown", all_matches)

        empty = read("Preview checkbox selection")
        assert not list(csv.DictReader(io.StringIO(actual_file("csv", empty))))
        assert empty["work_count"] == empty["legacy_count"] == 0
        read("Load eligible rows")
        dialog.get_by_role("checkbox", name=f"Select {first}", exact=True).check()
        accepted = read("Preview checkbox selection")
        # An independent change at the disposable fixture boundary, with no fake browser response.
        with Session(fixture_engine) as db:
            record = db.get(SavedSession, first)
            record.notes = "Now outside the selected filters"
            db.commit()
        assert first in actual_file("markdown", accepted)
        refused = read("Preview checkbox selection", 400)
        assert "Stale selection" in refused["detail"]
        expect(download).to_be_disabled()
        expect(preview).to_have_value("")

        for label in ("Through local start day", "From local start day"):
            dialog.get_by_label(label).fill("2000-04-04")
        refused = read("Preview all filtered matches", 400)
        assert "2,000 eligible rows" in refused["detail"]
        expect(status).to_contain_text("2,000 eligible rows")
        expect(preview).to_have_value("")
        expect(download).to_be_disabled()
        assert not errors, errors
        projected = page.request.get(
            f"{origin}/agenda", params={"start": future.isoformat(), "end": (future + timedelta(hours=1)).isoformat()}
        )
        assert projected.ok and any(row["id"].startswith("virt:") for row in projected.json()["items"])
        for label in ("Through local start day", "From local start day"):
            dialog.get_by_label(label).fill(future.date().isoformat())
        no_work = read("Preview all filtered matches")
        assert no_work["rows"] == []
        assert not list(csv.DictReader(io.StringIO(actual_file("csv", no_work))))
        close = dialog.get_by_role("button", name="Close", exact=True)
        close.click()
        expect(launch).to_be_focused()
        for name in ("History task title", "Task tag", "Entry or plan note"):
            page.get_by_role("searchbox", name=name).fill("")
        launch.click()
        for label in ("Through local start day", "From local start day"):
            dialog.get_by_label(label).fill(timer_day)
        live_only = read("Preview all filtered matches")
        assert live_only["rows"] == []
        assert not list(csv.DictReader(io.StringIO(actual_file("csv", live_only))))
        timers = page.request.get(f"{origin}/timers").json()["timers"]
        assert [(timer["id"], timer["state"]) for timer in timers] == [(timer_id, "running")]
        assert set(writes) == {EXPORT}
        close.click()
        if backend == "sqlite":
            fixture_engine.dispose()


def test_hosted_export_scan_and_byte_limits_and_workspace_boundary(plan_runtime_url, pg_engine):
    start, end = datetime(2000, 4, 2, 5), datetime(2000, 4, 2, 6)
    bounded = SavedSession(start_time=start, end_time=end, kind="recorded_work", provenance="manual", notes="Match")
    oversized = SavedSession(
        start_time=start, end_time=end, kind="recorded_work", provenance="manual", notes="x" * (2200 * 1024)
    )
    bounded_id, oversized_id = bounded.id, oversized.id
    with Session(pg_engine) as db:
        db.add_all([bounded, oversized])
        db.add_all(
            [
                SavedSession(start_time=start, end_time=end, kind="recorded_work", provenance="manual")
                for _ in range(9999)
            ]
        )
        db.commit()
    body = {"start_date": DAY, "end_date": DAY, "timezone": ZONE, "note": "Match", "mode": "filtered"}
    with TestClient(create_hosted_app(plan_runtime_url, workspace_ui=True)) as app:
        response = app.post(EXPORT, json=body)
        assert response.status_code == 400 and "10,000 candidates" in response.json()["detail"]
        response = app.post(EXPORT, json={**body, "mode": "selected", "selected_ids": [bounded_id]})
        assert response.status_code == 200
        assert [row["id"] for row in response.json()["rows"]] == [bounded_id]
        response = app.post(EXPORT, json={**body, "note": "", "mode": "selected", "selected_ids": [oversized_id]})
        assert response.status_code == 400 and "4 MiB" in response.json()["detail"]
        invalid = app.post(EXPORT, json={**body, "timezone": "localtime"})
        assert invalid.status_code == 400 and "Invalid timezone" in invalid.json()["detail"]
    with TestClient(create_hosted_app(plan_runtime_url)) as app:
        assert app.post(EXPORT, json=body).status_code == 404
        assert app.get("/static/js/history_export.js").status_code == 404
