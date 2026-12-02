"""Native task recurrence through the existing public task/planning APIs (#159)."""

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_task_management import headers
from test_hosted_task_management import runtime_url as runtime_url
from test_hosted_task_management import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.session import get_session
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app


@pytest.fixture
def recurrence_runtime_url(runtime_url, pg_engine):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT INSERT, UPDATE, DELETE ON {schema}.scheduled_session TO {runtime_url.username}")
        conn.exec_driver_sql(f"GRANT INSERT ON {schema}.mutation_operation TO {runtime_url.username}")
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.session TO {runtime_url.username}")
    return runtime_url


@pytest.fixture(params=["sqlite", "postgres"])
def recurrence_tasks(request, db):
    if request.param == "postgres":
        url = request.getfixturevalue("recurrence_runtime_url")
        engine = request.getfixturevalue("pg_engine")
        app = create_hosted_app(url, workspace_ui=True)
    else:
        engine = db.get_bind()
        app = create_daemon_app()

        def session():
            with Session(engine) as connection:
                yield connection

        app.dependency_overrides[get_session] = session
    with_client = TestClient(app)
    try:
        yield with_client, engine
    finally:
        with_client.close()


def precondition(client):
    return headers(client) if client.get("/api/tasks?status=all").headers.get("etag") else {}


def create_series(client):
    response = client.post(
        "/api/tasks",
        json={
            "title": "Survey159",
            "is_recurring": True,
            "recurrence_rule": "daily",
            "assigned_date": "2090-05-04",
            "estimated_minutes": 60,
            "recurrence_timezone": "UTC",
        },
        headers=precondition(client),
    )
    assert response.status_code == 201, response.text
    return response.json()


def projections(client):
    response = client.get("/agenda?start=2090-05-04T00:00:00Z&end=2090-05-08T00:00:00Z")
    assert response.status_code == 200, response.text
    return response.json()["items"]


def test_create_native_task_recurrence_reopens_rule_and_projects_without_saved_sessions(recurrence_tasks):
    client, _engine = recurrence_tasks
    saved = create_series(client)
    read = client.get("/api/tasks/" + saved["id"]).json()
    assert read["recurrence_rrule"] == "FREQ=DAILY"
    assert read["recurrence_dtstart"].startswith("2090-05-04T09:00:00")
    assert read["recurrence_duration_minutes"] == 60
    rows = projections(client)
    assert [row["start_time"] for row in rows] == [
        "2090-05-04T09:00:00Z",
        "2090-05-05T09:00:00Z",
        "2090-05-06T09:00:00Z",
        "2090-05-07T09:00:00Z",
    ]
    assert all(row["is_virtual"] for row in rows)
    stats = client.get("/api/tasks/" + saved["id"] + "/stats").json()
    assert stats["total_sessions"] == 0
    assert stats["scheduled_hours"] == 0
    assert projections(client) == rows
    assert client.get("/api/tasks/" + saved["id"]).json() == read


def test_future_rule_changes_and_restore_keep_moved_skipped_anchors_originals_and_explicit_work(
    recurrence_tasks, monkeypatch
):
    from datetime import datetime
    from uuid import uuid4

    from timetrace.db.models import Session as Work

    # Keep these anchors inside the reconciliation horizon, not decades beyond its cleanup branch.
    monkeypatch.setattr("timetrace.services.recurrence_service._now_naive", lambda: datetime(2090, 5, 1))
    client, engine = recurrence_tasks
    task = create_series(client)
    path = "/api/tasks/" + task["id"]
    first, second, third, fourth = projections(client)
    moved = client.put(
        "/scheduled-sessions/" + first["id"],
        json={
            "start_time": "2090-05-04T11:00:00Z",
            "end_time": "2090-05-04T12:00:00Z",
            "expected_projection_revision": first["projection_revision"],
        },
    )
    assert moved.status_code == 200, moved.text
    moved = moved.json()
    skip_path = "/scheduled-sessions/" + second["id"]
    preview = client.get(skip_path + "/removal-preview").json()
    skipped = client.post(
        skip_path + "/removal",
        json={"action": "remove_schedule", "consent_token": preview["consent_token"], "operation_id": str(uuid4())},
    )
    assert skipped.status_code == 200, skipped.text
    # Recording is a separate hosted slice; seed synthetic history, observe it only through public reads.
    with Session(engine) as db:
        work = Work(
            task_id=task["id"],
            scheduled_session_id=moved["id"],
            kind="recorded_work",
            provenance="manual",
            start_time=datetime(2020, 5, 4, 9),
            end_time=datetime(2020, 5, 4, 9, 20),
            duration_seconds=1200,
            notes="Explicit history159",
        )
        db.add(work)
        db.commit()
        work_path = "/recorded-work/" + work.id
    before_work = client.get(work_path).json()
    history_path = "/agenda?start=2020-05-04T00:00:00Z&end=2020-05-05T00:00:00Z"
    before_history = client.get(history_path).json()
    assert len(before_history["items"]) == 1
    if engine.dialect.name == "postgresql":
        before_task = client.get(path).json()
        before_rows = projections(client)
        before_plan = client.get("/scheduled-sessions/" + moved["id"]).json()
        revision = precondition(client)
        for anchor in (None, "2090-05-04T10:00:00Z", "2090-05-04T09:00:00.001Z"):
            refused = client.put(
                path, json={"recurrence_dtstart": anchor, "description": "Must not save"}, headers=revision
            )
            assert refused.status_code == 400, refused.text
            assert precondition(client) == revision
            assert client.get(path).json() == before_task
            assert projections(client) == before_rows
            assert client.get("/scheduled-sessions/" + moved["id"]).json() == before_plan
            assert client.get(work_path).json() == before_work
            assert client.get(history_path).json()["items"] == before_history["items"]
            assert client.get(skip_path).status_code == 404
        equivalent = client.put(path, json={"recurrence_dtstart": "2090-05-04T11:00:00+02:00"}, headers=revision)
        assert equivalent.status_code == 200, equivalent.text
        assert client.get(path).json() == before_task
        assert projections(client) == before_rows
        assert client.get("/scheduled-sessions/" + moved["id"]).json() == before_plan
    for rule in ("weekly", "daily"):
        saved = client.put(path, json={"recurrence_rule": rule}, headers=precondition(client))
        assert saved.status_code == 200, saved.text
        assert saved.json()["recurrence_dtstart"] == task["recurrence_dtstart"]
        current = client.get("/scheduled-sessions/" + moved["id"]).json()
        for field in ("start_time", "end_time", "original_start", "original_end", "occurrence_start", "task_id"):
            assert current[field] == moved[field]
        assert client.get(work_path).json() == before_work
        assert client.get(history_path).json()["items"] == before_history["items"]
        ids = [row["id"] for row in projections(client)]
        assert first["id"] not in ids and second["id"] not in ids
        assert ids.count(moved["id"]) == 1
        assert ids == ([moved["id"]] if rule == "weekly" else [moved["id"], third["id"], fourth["id"]])
    for enabled in (False, True):
        saved = client.put(path, json={"is_recurring": enabled}, headers=precondition(client))
        assert saved.status_code == 200, saved.text
        assert saved.json()["recurrence_dtstart"] == task["recurrence_dtstart"]
        assert client.get(work_path).json() == before_work
    assert [row["id"] for row in projections(client)] == [moved["id"], third["id"], fourth["id"]]


def test_invalid_rules_roll_back_task_and_projections_and_preserve_custom_rule_on_ordinary_edits(recurrence_tasks):
    client, _engine = recurrence_tasks
    task = create_series(client)
    path = "/api/tasks/" + task["id"]
    before = client.get(path).json()
    rows = projections(client)
    for rule in ("garbage", "FREQ=HOURLY", "FREQ=DAILY;COUNT=0"):
        refused = client.put(
            path, json={"recurrence_rrule": rule, "description": "Must roll back"}, headers=precondition(client)
        )
        assert refused.status_code == 400, refused.text
        assert client.get(path).json() == before
        assert projections(client) == rows
    saved = client.put(path, json={"recurrence_rrule": "FREQ=DAILY;INTERVAL=2"}, headers=precondition(client))
    assert saved.status_code == 200, saved.text
    assert saved.json()["recurrence_rule"] == "custom"
    edited = client.put(
        path, json={"description": "Ordinary edit", "assigned_date": "2091-01-01"}, headers=precondition(client)
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["recurrence_rrule"] == "FREQ=DAILY;INTERVAL=2"
    assert edited.json()["recurrence_dtstart"] == task["recurrence_dtstart"]
    assert [row["start_time"] for row in projections(client)] == ["2090-05-04T09:00:00Z", "2090-05-06T09:00:00Z"]


def test_stale_hosted_rule_revision_changes_nothing(recurrence_runtime_url):
    with TestClient(create_hosted_app(recurrence_runtime_url, workspace_ui=True)) as client:
        task = create_series(client)
        path = "/api/tasks/" + task["id"]
        stale = precondition(client)
        old_projection = projections(client)[0]
        changed = client.put(path, json={"recurrence_rule": "weekly"}, headers=stale)
        assert changed.status_code == 200, changed.text
        capture = client.put(
            "/scheduled-sessions/" + old_projection["id"],
            json={
                "start_time": old_projection["start_time"],
                "end_time": old_projection["end_time"],
                "expected_projection_revision": old_projection["projection_revision"],
            },
        )
        assert capture.status_code == 409 and capture.json()["code"] == "projection_stale"
        rows = projections(client)
        before = client.get(path).json()
        for token in (stale, {}):
            refused = client.put(path, json={"recurrence_rule": "monthly", "description": "Stale"}, headers=token)
            assert refused.status_code == 409 and refused.json()["code"] == "task_workspace_stale"
            assert client.get(path).json() == before
            assert projections(client) == rows


def test_hosted_rejects_explicit_invalid_paused_rules_and_unknown_presets(recurrence_runtime_url):
    with TestClient(create_hosted_app(recurrence_runtime_url, workspace_ui=True)) as client:
        task = create_series(client)
        path = "/api/tasks/" + task["id"]
        paused = client.put(path, json={"is_recurring": False}, headers=precondition(client))
        assert paused.status_code == 200
        before = client.get(path).json()
        for fields in (
            {"recurrence_rule": "every-ish"},
            {"recurrence_rrule": "FREQ=HOURLY"},
            {"recurrence_rrule": None},
        ):
            refused = client.put(path, json={**fields, "title": "Must not save"}, headers=precondition(client))
            assert refused.status_code == 400, refused.text
            assert client.get(path).json() == before
            assert projections(client) == []


@pytest.mark.parametrize("duration", [0, -5])
def test_hosted_refuses_explicit_nonpositive_duration_without_replacing_it_with_a_default(
    recurrence_runtime_url, duration
):
    with TestClient(create_hosted_app(recurrence_runtime_url, workspace_ui=True)) as client:
        revision = precondition(client)
        refused = client.post(
            "/api/tasks",
            json={
                "title": "Invalid duration159",
                "is_recurring": True,
                "recurrence_rule": "daily",
                "estimated_minutes": 60,
                "recurrence_duration_minutes": duration,
            },
        )
        assert refused.status_code == 400, refused.text
        assert client.get("/api/tasks?status=all").json() == []
        assert precondition(client) == revision
        task = create_series(client)
        path = "/api/tasks/" + task["id"]
        before = client.get(path).json()
        rows = projections(client)
        revision = precondition(client)
        refused = client.put(
            path, json={"recurrence_duration_minutes": duration, "description": "Must not save"}, headers=revision
        )
        assert refused.status_code == 400, refused.text
        assert client.get(path).json() == before
        assert projections(client) == rows
        assert precondition(client) == revision


def test_hosted_activation_validates_effective_duration_but_ordinary_negative_estimates_and_defaults_still_work(
    recurrence_runtime_url,
):
    with TestClient(create_hosted_app(recurrence_runtime_url, workspace_ui=True)) as client:
        created = client.post(
            "/api/tasks",
            json={
                "title": "Ordinary159",
                "estimated_minutes": -5,
                "assigned_date": "2090-05-04",
            },
        )
        assert created.status_code == 201
        path = "/api/tasks/" + created.json()["id"]
        before = client.get(path).json()
        refused = client.put(
            path, json={"is_recurring": True, "description": "Must not save"}, headers=precondition(client)
        )
        assert refused.status_code == 400, refused.text
        assert client.get(path).json() == before
        assert projections(client) == []
        saved = client.put(path, json={"is_recurring": True, "estimated_minutes": 60}, headers=precondition(client))
        assert saved.status_code == 200, saved.text
        assert saved.json()["recurrence_duration_minutes"] == 60
        assert len(projections(client)) == 4
        defaulted = client.post(
            "/api/tasks",
            json={
                "title": "Positive default159 [45m]",
                "estimated_minutes": -5,
                "is_recurring": True,
                "recurrence_duration_minutes": None,
                "assigned_date": "2090-05-04",
                "recurrence_timezone": "UTC",
            },
        )
        assert defaulted.status_code == 201, defaulted.text
        assert defaulted.json()["estimated_minutes"] == defaulted.json()["recurrence_duration_minutes"] == 45


@pytest.mark.parametrize("anchor", [None, "2090-05-04T11:00:00+02:00"])
def test_hosted_allows_first_anchor_establishment_and_normalizes_an_equivalent_offset(recurrence_runtime_url, anchor):
    with TestClient(create_hosted_app(recurrence_runtime_url, workspace_ui=True)) as client:
        created = client.post(
            "/api/tasks", json={"title": "First anchor159", "assigned_date": "2090-05-04", "recurrence_timezone": "UTC"}
        )
        assert created.status_code == 201 and created.json()["recurrence_dtstart"] is None
        path = "/api/tasks/" + created.json()["id"]
        saved = client.put(
            path, json={"is_recurring": True, "recurrence_dtstart": anchor}, headers=precondition(client)
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["recurrence_dtstart"].startswith("2090-05-04T09:00:00")
        before = client.get(path).json()
        rows = projections(client)
        equivalent = client.put(
            path, json={"recurrence_dtstart": "2090-05-04T05:00:00-04:00"}, headers=precondition(client)
        )
        assert equivalent.status_code == 200, equivalent.text
        assert client.get(path).json() == before
        assert projections(client) == rows


def test_hosted_unrelated_edit_and_pause_do_not_reject_unedited_legacy_duration(recurrence_runtime_url, pg_engine):
    from datetime import datetime

    from timetrace.db.models import Task

    with Session(pg_engine) as db:
        task = Task(
            title="Legacy duration159",
            is_recurring=True,
            recurrence_rule="daily",
            recurrence_rrule="FREQ=DAILY",
            recurrence_dtstart=datetime(2090, 5, 4, 9),
            recurrence_timezone="UTC",
            recurrence_duration_minutes=-5,
            estimated_minutes=-5,
        )
        db.add(task)
        db.commit()
        path = "/api/tasks/" + task.id
    with TestClient(create_hosted_app(recurrence_runtime_url, workspace_ui=True)) as client:
        edited = client.put(path, json={"description": "Ordinary legacy edit"}, headers=precondition(client))
        assert edited.status_code == 200, edited.text
        assert edited.json()["recurrence_duration_minutes"] == -5
        before = client.get(path).json()
        for fields in ({"recurrence_rule": "weekly"}, {"recurrence_duration_minutes": None}):
            refused = client.put(path, json={**fields, "description": "Must not save"}, headers=precondition(client))
            assert refused.status_code == 400, refused.text
            assert client.get(path).json() == before
        paused = client.put(path, json={"is_recurring": False}, headers=precondition(client))
        assert paused.status_code == 200, paused.text
        before = client.get(path).json()
        refused = client.put(path, json={"is_recurring": True}, headers=precondition(client))
        assert refused.status_code == 400, refused.text
        assert client.get(path).json() == before


def test_future_legacy_override_is_detached_then_readopted_within_reconciliation_horizon(recurrence_tasks, monkeypatch):
    from datetime import datetime

    from timetrace.db.models import RecurrenceException
    from timetrace.db.models import Session as Work

    monkeypatch.setattr("timetrace.services.recurrence_service._now_naive", lambda: datetime(2090, 5, 1))
    client, engine = recurrence_tasks
    task = create_series(client)
    path = "/api/tasks/" + task["id"]
    third = projections(client)[2]
    with Session(engine) as db:
        legacy = Work(
            task_id=task["id"],
            kind="legacy_uncertain",
            start_time=datetime(2090, 5, 6, 9),
            end_time=datetime(2090, 5, 6, 10),
            duration_seconds=3600,
            notes="Recurring: Survey159",
        )
        db.add(legacy)
        db.flush()
        db.add(
            RecurrenceException(
                task_id=task["id"], occurrence_start=datetime(2090, 5, 6, 9), kind="override", session_id=legacy.id
            )
        )
        db.commit()
        legacy_id = legacy.id
    occurrence_path = "/agenda/occurrences/" + third["id"]
    occupant = client.get(occurrence_path).json()
    assert occupant["id"] == legacy_id and occupant["series_task_id"] == task["id"]
    saved = client.put(path, json={"recurrence_rule": "weekly"}, headers=precondition(client))
    assert saved.status_code == 200, saved.text
    assert client.get(occurrence_path).status_code == 404
    detached = next(row for row in projections(client) if row["id"] == legacy_id)
    assert detached["kind"] == "legacy_uncertain" and "series_task_id" not in detached
    assert detached["start_time"] == "2090-05-06T09:00:00Z"
    restored = client.put(path, json={"recurrence_rule": "daily"}, headers=precondition(client))
    assert restored.status_code == 200, restored.text
    assert client.get(occurrence_path).json() == occupant
    assert [row["id"] for row in projections(client)].count(legacy_id) == 1
    assert third["id"] not in [row["id"] for row in projections(client)]
