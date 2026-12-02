"""Hosted Focus & goals public API, real PostgreSQL and local SQLite regressions."""

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import Session as Work
from timetrace.hosted import create_hosted_app


@pytest.fixture(params=["sqlite", "postgres"])
def goals_app(request, client, db):
    if request.param == "sqlite":
        yield client, db
    else:
        engine = request.getfixturevalue("pg_engine")
        migrate_hosted(engine.url)
        with TestClient(create_hosted_app(engine.url, workspace_ui=True)) as app, Session(engine) as session:
            yield app, session


def test_saved_work_targets_caps_receipts_and_distinct_report_basis(goals_app):
    app, db = goals_app
    task = app.post("/api/tasks", json={"title": "Synthetic goal evidence"}).json()["id"]
    day = datetime.now(UTC).date().isoformat()
    for start, end in [("00:00", "01:00"), ("00:30", "01:30")]:
        db.add(
            Work(
                task_id=task,
                start_time=datetime.fromisoformat(f"{day}T{start}"),
                end_time=datetime.fromisoformat(f"{day}T{end}"),
                kind="recorded_work",
                provenance="manual",
            )
        )
    db.commit()
    request = {
        "operation_id": str(uuid4()),
        "owner_kind": "task",
        "task_id": task,
        "cadence": "day",
        "target_seconds": 3600,
        "timezone": "UTC",
    }
    created = app.post("/goals", json=request)
    assert created.status_code == 201, created.text
    assert app.post("/goals", json=request).json() == created.json()
    goal = app.get("/goals").json()["goals"][0]
    assert goal["summed_recorded_work_seconds"] == 7200
    assert goal["percentage"] == 200
    edit = {"operation_id": str(uuid4()), "expected_revision": 1, "direction": "at_most", "target_seconds": 5400}
    saved = app.put(f"/goals/{goal['id']}", json=edit)
    assert saved.status_code == 200, saved.text
    assert app.put(f"/goals/{goal['id']}", json=edit).json() == saved.json()
    assert app.put(f"/goals/{goal['id']}", json={**edit, "operation_id": str(uuid4())}).status_code == 409
    cap = app.get("/goals").json()["goals"][0]
    assert cap["cap_progress"]["over_seconds"] == 1800
    assert cap["percentage"] is None
    assert cap["cap_display"] == "30m over"
    report = app.post(
        "/analytics/query",
        json={
            "query": {
                "source": "recorded_work",
                "measure": "elapsed_recorded_time",
                "date_range": {"preset": "custom", "start_date": day, "end_date": day},
            },
            "timezone": "UTC",
        },
    )
    assert report.status_code == 200, report.text
    assert report.json()["total"] == 1.5


def test_hosted_focus_explicit_actions_receipts_and_exclusions(pg_engine):
    migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        settings = {
            "operation_id": str(uuid4()),
            "expected_revision": 0,
            "enabled": True,
            "work_minutes": 1,
            "break_minutes": 1,
            "behavior": "notify_only",
            "sound_enabled": False,
        }
        saved = app.post("/timer-focus/defaults", json=settings)
        assert saved.status_code == 200, saved.text
        assert app.post("/timer-focus/defaults", json=settings).json() == saved.json()
        for patch in ({"behavior": "automatic_break"}, {"sound_enabled": True}):
            assert (
                app.post(
                    "/timer-focus/defaults",
                    json={**settings, **patch, "operation_id": str(uuid4()), "expected_revision": 1},
                ).status_code
                == 400
            )
        started = app.post("/timers", json={"operation_id": str(uuid4())}).json()["timer"]
        root = f"/timers/{started['id']}"
        action = {
            "operation_id": str(uuid4()),
            "expected_revision": started["revision"],
            "expected_generation": started["focus"]["generation"],
            "action": "take_break",
        }
        paused = app.post(root + "/focus-action", json=action)
        assert paused.status_code == 200, paused.text
        assert paused.json()["timer"]["state"] == "paused"
        assert app.post(root + "/focus-action", json=action).json() == paused.json()
        assert app.post(root + "/focus-action", json={**action, "operation_id": str(uuid4())}).status_code == 409
        timer = paused.json()["timer"]
        resumed = app.post(
            root + "/focus-action",
            json={
                **action,
                "operation_id": str(uuid4()),
                "expected_revision": timer["revision"],
                "expected_generation": timer["focus"]["generation"],
                "action": "resume_work",
            },
        )
        assert resumed.status_code == 200, resumed.text

        def stable():
            value = app.get(root).json()
            value.pop("elapsed_seconds")
            value["focus"].pop("remaining_seconds", None)
            return value

        before = stable()
        assert app.get("/timer-notifications").json() == {"notices": []}
        assert stable() == before
        for method, path, body in [
            ("POST", "/idle/toggle", {"enabled": True}),
            ("POST", root + "/idle_preference", {"operation_id": str(uuid4()), "pause_when_idle": True}),
            ("POST", "/timer-notifications/synthetic/claim", {"operation_id": str(uuid4()), "channel": "native"}),
            ("POST", "/timer-notifications/synthetic/result", {"claim_token": "x", "outcome": "accepted"}),
            ("GET", "/google-calendar/status", None),
            ("GET", "/api/ai/status", None),
        ]:
            assert app.request(method, path, json=body).status_code == 404
        assert stable() == before
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as replacement:
        reopened = replacement.get(root).json()
        reopened.pop("elapsed_seconds")
        reopened["focus"].pop("remaining_seconds", None)
        assert reopened == before
        assert replacement.get(root).json()["state"] == "running"
        assert replacement.get("/operations/" + action["operation_id"]).json()["result"] == paused.json()


def test_host_inactivity_catchup_preserves_imported_automatic_break_and_dismissal(pg_engine, monkeypatch):
    import json
    from datetime import timedelta

    from sqlmodel import text

    from timetrace.core import idle_detector
    from timetrace.services import multiple_timer_service, timer_focus_service
    from timetrace.services.notification_delivery import LinuxNotifications

    class Clock(datetime):
        at = datetime(2026, 11, 23, 10, tzinfo=UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.at

    def forbidden(*args, **kwargs):
        pytest.fail("Hosted app invoked OS idle/native delivery")

    monkeypatch.setattr(multiple_timer_service, "datetime", Clock)
    monkeypatch.setattr(timer_focus_service, "datetime", Clock)
    monkeypatch.setattr(idle_detector, "get_idle_seconds", forbidden)
    monkeypatch.setattr(LinuxNotifications, "capability", forbidden)
    monkeypatch.setattr(LinuxNotifications, "send", forbidden)
    migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        settings = {
            "operation_id": str(uuid4()),
            "expected_revision": 0,
            "enabled": True,
            "work_minutes": 1,
            "break_minutes": 1,
            "behavior": "notify_only",
            "sound_enabled": False,
        }
        assert app.post("/timer-focus/defaults", json=settings).status_code == 200
        timer = app.post("/timers", json={"operation_id": str(uuid4())}).json()["timer"]
        root = f"/timers/{timer['id']}"
        # Synthetic imported state: old automatic-break period remains intact, not reclassified.
        with pg_engine.begin() as conn:
            state = conn.execute(text("SELECT state FROM hosted_timer_state")).scalar_one()
            state["timers"][timer["id"]]["focus"]["settings"]["behavior"] = "automatic_break"
            state["timers"][timer["id"]]["focus"]["period"]["behavior"] = "automatic_break"
            conn.execute(
                text("UPDATE hosted_timer_state SET state=CAST(:state AS jsonb)"), {"state": json.dumps(state)}
            )
        Clock.at += timedelta(hours=3)
        unread = app.get(root).json()
        assert unread["state"] == "running"
        assert unread["focus"]["phase"] == "work"
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        notices = app.get("/timer-notifications").json()["notices"]
        assert {notice["kind"] for notice in notices} == {"work_due", "two_hour"}
        caught_up = app.get(root).json()
        assert caught_up["state"] == "running"
        assert caught_up["focus"]["phase"] == "work_due"
        assert caught_up["focus"]["settings"]["behavior"] == "automatic_break"
        assert caught_up["segments"] == unread["segments"]
        assert caught_up["running_start"] == unread["running_start"]
        assert app.get("/timer-notifications").json()["notices"] == notices
        for notice in notices:
            response = app.post(f"/timer-notifications/{notice['id']}/ack", json={})
            assert response.status_code == 200
            assert response.json()["acknowledged"] is True
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        assert all(notice["acknowledged"] for notice in app.get("/timer-notifications").json()["notices"])
        assert app.get(root).json()["state"] == "running"
