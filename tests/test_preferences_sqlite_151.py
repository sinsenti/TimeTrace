"""Hosted Preferences must not alter local SQLite zone or daemon settings behavior."""

from datetime import datetime

from timetrace.db.models import Session as Work


def test_sqlite_reporting_retains_daemon_zone_fallback(client, db, monkeypatch):
    import timetrace.services.query_service as query_service

    monkeypatch.setattr(query_service, "daemon_timezone_name", lambda: "UTC")
    db.add(
        Work(
            kind="recorded_work",
            provenance="manual",
            start_time=datetime(2000, 1, 4, 0, 30),
            end_time=datetime(2000, 1, 4, 1, 30),
        )
    )
    db.commit()
    for requested in ("America/Los_Angeles", "invalid/zone", None):
        response = client.post(
            "/analytics/query",
            json={
                "timezone": requested,
                "first_day_of_week": 0,
                "query": {
                    "source": "recorded_work",
                    "measure": "elapsed_recorded_time",
                    "group_by": ["day"],
                    "date_range": {"preset": "custom", "start_date": "2000-01-03", "end_date": "2000-01-04"},
                },
            },
        )
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["meta"]["timezone"] == "UTC"
        assert result["meta"]["first_day_of_week"] == 0
        assert [(row["keys"], row["value"]) for row in result["rows"]] == [(["2000-01-04"], 1)]
        if requested:
            assert any("does not match the daemon" in warning for warning in result["meta"]["warnings"])


def test_sqlite_keeps_browser_owned_preferences_and_idle_writer(client):
    assert client.get("/api/workspace/capabilities").status_code == 404
    assert client.get("/api/workspace/preferences").status_code == 404
    assert client.put("/api/workspace/preferences", json={}).status_code == 404
    original = client.get("/timer/status").json()["idle_detection_enabled"]
    for enabled in (not original, original):
        response = client.post("/idle/toggle", json={"enabled": enabled})
        assert response.status_code == 200
        assert response.json() == {"idle_detection_enabled": enabled}


def test_local_client_contract_generation_does_not_require_postgres_driver():
    import subprocess
    import sys
    from pathlib import Path

    script = """
import importlib.abc
import runpy
import sys
class NoPostgresDriver(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path, target=None):
        if fullname == 'psycopg' or fullname.startswith('psycopg.'):
            raise ModuleNotFoundError('PostgreSQL driver intentionally absent')
sys.meta_path.insert(0, NoPostgresDriver())
schema = runpy.run_path('frontend/agenda/scripts/export-openapi.py')['export']()
assert '/api/workspace/preferences' in schema['paths']
assert '/idle/toggle' in schema['paths']
print('Local and hosted client contracts generated without PostgreSQL driver')
"""
    run = subprocess.run(
        [sys.executable, "-P", "-c", script],
        cwd=Path(__file__).resolve().parents[1],
        text=True,
        capture_output=True,
        timeout=30,
    )
    assert run.returncode == 0, run.stderr
