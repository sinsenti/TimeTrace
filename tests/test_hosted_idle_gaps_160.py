"""Retained inactivity gaps at the agreed HTTP/import and built React seams (#160)."""

import json
from copy import deepcopy

import pytest
from fastapi.testclient import TestClient
from test_hosted_rehearsal_155 import read_only_runtime, sqlite_source
from test_postgres_spike import pg_engine as pg_engine
from test_postgres_spike import work_count

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.hosted_rehearsal import import_snapshot, snapshot_sqlite
from timetrace.hosted import create_hosted_app

TIMER_ID = "00000000-0000-7000-8000-000000000160"
GAP_ID = "00000000-0000-7000-8000-000000000161"
OTHER_ID = "00000000-0000-7000-8000-000000000162"


def retained_state():
    """Offline synthetic file-era fixture, not a hosted activity observation."""
    timer = {
        "id": TIMER_ID, "revision": 3, "state": "frozen", "task_id": None,
        "task_title": None, "scheduled_session_id": None, "tags": "#synthetic",
        "notes": "Retained entry", "mode": "flowtime", "target_minutes": None,
        "pause_when_idle": True, "running_start": None, "running_segment_id": None,
        "segments": [], "idle_gaps": [{
            "id": GAP_ID, "onset": "2025-01-01T10:00:00+00:00",
            "return_at": "2025-01-01T10:10:00+00:00", "decision": None,
            "boundary_source": "observed_idle", "task_id": None,
            "scheduled_session_id": None, "tags": "#synthetic", "notes": "Retained gap note",
        }],
    }
    other = {**deepcopy(timer), "id": OTHER_ID, "revision": 1, "state": "running",
             "idle_gaps": [], "running_start": "2025-01-01T10:00:00+00:00",
             "running_segment_id": "00000000-0000-7000-8000-000000000163"}
    return {"version": 2, "revision": 7, "timers": {TIMER_ID: timer, OTHER_ID: other},
            "pending_operation": None, "idle_detection_enabled": False}


@pytest.fixture
def imported_gap(pg_engine, tmp_path):
    source, timer = sqlite_source(tmp_path)
    timer.write_text(json.dumps(retained_state()))
    before = source.read_bytes(), timer.read_bytes()
    snapshot = snapshot_sqlite(source, timer, tmp_path / "snapshot", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    report = import_snapshot(snapshot, pg_engine.url, preferences={
        "appearance": "light", "lightTheme": "refined", "theme": "midnight", "defaultView": "auto",
        "firstDayOfWeek": 1, "slotDuration": "auto", "calendarDensity": 88, "autoScrollNow": False,
        "reportingTimezone": "UTC",
    }, stopped_synthetic=True)
    assert report["imported"]["session"]["count"] == 0
    assert (source.read_bytes(), timer.read_bytes()) == before
    with read_only_runtime(pg_engine) as runtime:
        schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"GRANT INSERT, UPDATE ON {schema}.mutation_operation TO {runtime.username}")
            conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.hosted_timer_state TO {runtime.username}")
            conn.exec_driver_sql(f"GRANT INSERT ON {schema}.session TO {runtime.username}")
        yield runtime


@pytest.mark.parametrize("decision,expected_seconds", [("claim", 600), ("discard", 0)])
def test_imported_gap_resolves_exactly_once_and_recovers(imported_gap, decision, expected_seconds):
    path = f"/timers/{TIMER_ID}/resolve"
    payload = {"operation_id": "retained-gap", "expected_revision": 3, "gap_id": GAP_ID, "decision": decision}
    with TestClient(create_hosted_app(imported_gap, workspace_ui=True)) as app:
        other = app.get(f"/timers/{OTHER_ID}").json()
        before = app.get(f"/timers/{TIMER_ID}").json()
        assert before["idle_gaps"] == retained_state()["timers"][TIMER_ID]["idle_gaps"]
        response = app.post(path, json=payload)
        assert response.status_code == 200, response.text
        saved = response.json()
        assert saved["timer"]["state"] == "paused"
        assert saved["timer"]["revision"] == 4
        assert saved["timer"]["idle_gaps"][0]["decision"] == decision
        assert app.get(f"/timers/{TIMER_ID}").json()["elapsed_seconds"] == expected_seconds
        assert work_count(app) == 0  # Claim buffers work; it does not stop or resume.
    with TestClient(create_hosted_app(imported_gap, workspace_ui=True)) as app:
        assert app.get("/operations/retained-gap").json()["result"] == saved
        assert app.post(path, json=payload).json() == saved
        changed = app.post(path, json={**payload, "decision": "discard" if decision == "claim" else "claim"})
        assert changed.status_code == 409
        assert changed.json()["code"] == "operation_payload_mismatch"
        assert app.get(f"/timers/{OTHER_ID}").json()["running_start"] == other["running_start"]
        stopped = app.post(f"/timers/{TIMER_ID}/stop", json={"operation_id": "stop", "expected_revision": 4})
        assert stopped.status_code == 200, stopped.text
        assert work_count(app) == (1 if expected_seconds else 0)
        assert app.post(f"/timers/{TIMER_ID}/stop", json={"operation_id": "stop", "expected_revision": 4}).json() == stopped.json()
        rows = [app.get(f"/recorded-work/{identity}").json() for identity in stopped.json()["recorded_work_ids"]]
        assert sum(row["duration_seconds"] for row in rows) == expected_seconds
        if rows:
            assert rows[0]["start_time"] == "2025-01-01T10:00:00"
            assert rows[0]["end_time"] == "2025-01-01T10:10:00"
            assert rows[0]["notes"] == "Retained gap note"
            assert rows[0]["scheduled_session_id"] is None
