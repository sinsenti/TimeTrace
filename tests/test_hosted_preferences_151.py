"""Hosted Preferences persist on PostgreSQL; excluded settings fail closed."""

import pytest
from fastapi.testclient import TestClient
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.hosted import create_hosted_app


@pytest.fixture
def preferences_url(pg_engine, task_runtime_url):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.workspace_preferences TO {task_runtime_url.username}")
    return task_runtime_url


def test_preferences_roundtrip_replacement_and_conflict(preferences_url):
    with TestClient(create_hosted_app(preferences_url, workspace_ui=True)) as app:
        assert app.get("/api/workspace/capabilities").json() == {
            "preferences": True,
            "google": False,
            "assistant": False,
            "sql": False,
            "daemon": False,
        }
        initial = app.get("/api/workspace/preferences").json()
        assert initial["preferences"]["reportingTimezone"] == "UTC"
        changed = {
            **initial,
            "preferences": {
                **initial["preferences"],
                "appearance": "dark",
                "lightTheme": "porcelain",
                "theme": "nord",
                "defaultView": "timeGridWeek",
                "firstDayOfWeek": 0,
                "slotDuration": 30,
                "calendarDensity": 56,
                "autoScrollNow": False,
                "reportingTimezone": "America/Los_Angeles",
            },
        }
        result = app.put("/api/workspace/preferences", json=changed)
        assert result.status_code == 200, result.text
        saved = result.json()
        assert saved == {**changed, "revision": initial["revision"] + 1}
        assert result.headers["cache-control"] == "no-store"
        assert app.put("/api/workspace/preferences", json=initial).status_code == 409
        assert app.get("/api/workspace/preferences").json() == saved
    with TestClient(create_hosted_app(preferences_url, workspace_ui=True)) as replacement:
        assert replacement.get("/api/workspace/preferences").json() == saved


@pytest.mark.parametrize(
    "patch",
    [
        {"idleDetectorEnabled": True},
        {"sql_enabled": True},
        {"google": True},
        {"assistant": True},
        {"reportingTimezone": "invalid/zone"},
        {"reportingTimezone": "localtime"},
        {"reportingTimezone": ""},
        {"firstDayOfWeek": 4},
        {"firstDayOfWeek": True},
        {"firstDayOfWeek": 1.0},
        {"slotDuration": 15.0},
        {"calendarDensity": 56.0},
        {"calendarDensity": 60},
        {"autoScrollNow": "false"},
        {"slotDuration": "30"},
        {"appearance": "auto"},
        {"defaultView": "bad"},
    ],
)
def test_preferences_reject_invalid_and_excluded_values(preferences_url, patch):
    with TestClient(create_hosted_app(preferences_url, workspace_ui=True)) as app:
        initial = app.get("/api/workspace/preferences").json()
        result = app.put(
            "/api/workspace/preferences", json={**initial, "preferences": {**initial["preferences"], **patch}}
        )
        assert result.status_code == 422, result.text
        assert app.get("/api/workspace/preferences").json() == initial


def test_preferences_not_mounted_without_opt_in_and_no_deferred_routes(preferences_url, monkeypatch):
    from timetrace.config import settings

    monkeypatch.setattr(settings, "sql_widgets_enabled", True)
    with TestClient(create_hosted_app(preferences_url)) as app:
        assert app.get("/api/workspace/preferences").status_code == 404
        assert app.get("/api/workspace/capabilities").status_code == 404
    with TestClient(create_hosted_app(preferences_url, workspace_ui=True)) as app:
        for path, body in [
            ("/idle/toggle", {"enabled": True}),
            ("/analytics/sql", {"sql": "SELECT 1"}),
            ("/api/ai/conversations", {"title": "synthetic"}),
            ("/google-calendar/connection", {}),
        ]:
            assert app.post(path, json=body).status_code == 404
        assert app.get("/api/ai/status").status_code == 404
        assert app.get("/google-calendar/status").status_code == 404
        assert app.get("/analytics/sql/schema").status_code == 404


def test_preferences_update_privileges_fail_without_success(pg_engine, preferences_url):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"REVOKE UPDATE ON {schema}.workspace_preferences FROM {preferences_url.username}")
    with TestClient(create_hosted_app(preferences_url, workspace_ui=True)) as app:
        initial = app.get("/api/workspace/preferences").json()
        body = {**initial, "preferences": {**initial["preferences"], "appearance": "dark"}}
        assert app.put("/api/workspace/preferences", json=body).status_code == 503
        assert app.get("/api/workspace/preferences").json() == initial


def test_preferences_forward_upgrade_preserves_tasks(pg_engine):
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    import timetrace.db.hosted_migrate as migration

    config = Config()
    config.set_main_option("script_location", str(Path(migration.__file__).with_name("hosted_migrations")))
    with pg_engine.begin() as conn:
        config.attributes["connection"] = conn
        command.upgrade(config, "0002_hosted_workspace_reads")
        from sqlmodel import Session

        from timetrace.db.models import Task

        with Session(conn) as db:
            db.add(Task(id="synthetic-151", title="Preserved"))
            db.flush()
    migrate_hosted(pg_engine.url)
    migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        assert app.get("/api/tasks/synthetic-151").json()["title"] == "Preserved"
        assert app.get("/api/workspace/preferences").json()["revision"] == 1


def test_saved_preferences_feed_calendar_and_real_reporting_context(preferences_url, pg_engine):
    import json
    import shutil
    import subprocess
    from datetime import datetime
    from pathlib import Path

    from sqlmodel import Session

    from timetrace.db.models import Session as Work

    if not shutil.which("node"):
        pytest.skip("Node 22+ is required for the shared React consumer contract")
    with Session(pg_engine) as seed:
        seed.add(
            Work(
                kind="recorded_work",
                provenance="manual",
                start_time=datetime(2000, 1, 4, 0, 30),
                end_time=datetime(2000, 1, 4, 1, 30),
            )
        )
        seed.commit()
    with TestClient(create_hosted_app(preferences_url, workspace_ui=True)) as app:
        initial = app.get("/api/workspace/preferences").json()
        initial["preferences"].update(
            reportingTimezone="America/Los_Angeles", firstDayOfWeek=0, defaultView="timeGridWeek", slotDuration=30
        )
        assert app.put("/api/workspace/preferences", json=initial).status_code == 200
    # Replacement app + actual API read supplies the shared React consumers, not a hardcoded settings fixture.
    with TestClient(create_hosted_app(preferences_url, workspace_ui=True)) as app:
        saved = app.get("/api/workspace/preferences").json()["preferences"]
        source = """
          import { reportingContext } from './frontend/agenda/src/reporting-context.ts';
          import { calendarContext, calendarRange, calendarSlotMinutes }
            from './frontend/agenda/src/calendar/context.ts';
          const saved = JSON.parse(process.argv[1]);
          const prefs = { lastSelectedView: 'timeGridDay', lastSelectedSlot: 15, ...saved };
          const calendar = calendarContext('', prefs, '2000-01-04');
          console.log(JSON.stringify({ report: reportingContext(prefs), view: calendar.view,
            range: calendarRange(calendar.date, calendar.view, prefs.firstDayOfWeek),
            slot: calendarSlotMinutes(prefs) }));
        """
        run = subprocess.run(
            ["node", "--input-type=module", "-e", source, json.dumps(saved)],
            cwd=Path(__file__).resolve().parents[1],
            text=True,
            capture_output=True,
            check=True,
        )
        context = json.loads(run.stdout)
        assert context == {
            "report": {"timezone": "America/Los_Angeles", "first_day_of_week": 0},
            "view": "timeGridWeek",
            "range": {"start": "2000-01-02", "end": "2000-01-09"},
            "slot": 30,
        }
        result = app.post(
            "/analytics/query",
            json={
                **context["report"],
                "query": {
                    "source": "recorded_work",
                    "measure": "elapsed_recorded_time",
                    "group_by": ["day"],
                    "date_range": {"preset": "custom", "start_date": "2000-01-03", "end_date": "2000-01-04"},
                },
            },
        )
        assert result.status_code == 200, result.text
        report = result.json()
        assert [(row["keys"], row["value"]) for row in report["rows"]] == [(["2000-01-03"], 1)]
        assert report["meta"]["timezone"] == "America/Los_Angeles"
        assert report["meta"]["first_day_of_week"] == 0


def test_pg_reporting_timezone_is_explicit_or_utc_not_daemon_zone(preferences_url, monkeypatch):
    monkeypatch.setenv("TZ", "Asia/Tokyo")
    query = {
        "source": "recorded_work",
        "measure": "elapsed_recorded_time",
        "group_by": ["day"],
        "date_range": {"preset": "custom", "start_date": "2000-01-03", "end_date": "2000-01-04"},
    }
    with TestClient(create_hosted_app(preferences_url, workspace_ui=True)) as app:
        for invalid in ("invalid/zone", "", "localtime", "America/Los_Angeles'; SELECT 1; --"):
            result = app.post("/analytics/query", json={"query": query, "timezone": invalid})
            assert result.status_code == 400, result.text
        result = app.post("/analytics/query", json={"query": query})
        assert result.status_code == 200, result.text
        assert result.json()["meta"]["timezone"] == "UTC"
        assert result.json()["meta"]["first_day_of_week"] == 1


def test_preferences_incomplete_replace_is_not_an_implicit_reset(preferences_url):
    with TestClient(create_hosted_app(preferences_url, workspace_ui=True)) as app:
        initial = app.get("/api/workspace/preferences").json()
        for body in (
            {"preferences": initial["preferences"]},
            {"revision": 1, "preferences": {}},
            {"revision": 1, "preferences": {"appearance": "dark"}},
        ):
            assert app.put("/api/workspace/preferences", json=body).status_code == 422
        assert app.get("/api/workspace/preferences").json() == initial
