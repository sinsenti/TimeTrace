"""Existing native recurrence: public planning contract on SQLite and restricted PostgreSQL."""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import Task
from timetrace.db.session import get_session
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app


def seed_series(engine):
    with Session(engine) as db:
        task = Task(
            title="Coastal survey",
            is_recurring=True,
            recurrence_rule="daily",
            recurrence_rrule="FREQ=DAILY",
            recurrence_dtstart=datetime(2090, 5, 4, 9),
            recurrence_duration_minutes=60,
            recurrence_timezone="UTC",
        )
        db.add(task)
        db.commit()
        db.refresh(task)
        return task.id


@pytest.fixture
def recurring_runtime_url(plan_runtime_url, pg_engine):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.task TO {plan_runtime_url.username}")
        conn.exec_driver_sql(f"GRANT INSERT, UPDATE ON {schema}.recurrenceexception TO {plan_runtime_url.username}")
    return plan_runtime_url


@pytest.fixture(params=["sqlite", "postgres"])
def recurring(request, db):
    if request.param == "postgres":
        url = request.getfixturevalue("recurring_runtime_url")
        engine = request.getfixturevalue("pg_engine")
        app = create_hosted_app(url, workspace_ui=True)
    else:
        engine = db.get_bind()
        app = create_daemon_app()

        def session():
            with Session(engine) as connection:
                yield connection

        app.dependency_overrides[get_session] = session
    client = TestClient(app)
    try:
        yield client, engine
    finally:
        client.close()


def agenda(client):
    response = client.get("/agenda", params={"start": "2090-05-04T00:00:00Z", "end": "2090-05-08T00:00:00Z"})
    assert response.status_code == 200, response.text
    return response.json()["items"]


def move_body(plan):
    return {
        "start_time": "2090-05-04T11:00:00Z",
        "end_time": "2090-05-04T12:00:00Z",
        "expected_projection_revision": plan["projection_revision"],
    }


def test_occurrence_move_adopts_uuid_preserves_anchor_and_refuses_stale_projection(recurring):
    client, engine = recurring
    task_id = seed_series(engine)
    original = agenda(client)[0]
    assert original["is_virtual"] and original["id"].startswith("virt:")
    path = "/scheduled-sessions/" + original["id"]
    response = client.put(path, json=move_body(original))
    assert response.status_code == 200, response.text
    saved = response.json()
    assert not saved["is_virtual"] and saved["id"] != original["id"]
    assert saved["series_task_id"] == task_id
    assert saved["occurrence_start"] == "2090-05-04T09:00:00Z"
    assert saved["original_start"] == original["start_time"]
    assert saved["original_end"] == original["end_time"]
    assert client.get("/agenda/occurrences/" + original["id"]).json() == saved
    assert client.get("/scheduled-sessions/" + saved["id"]).json() == saved
    assert [row["id"] for row in agenda(client)].count(saved["id"]) == 1
    assert original["id"] not in [row["id"] for row in agenda(client)]
    stale = client.put(path, json=move_body(original))
    assert stale.status_code == 409 and stale.json()["code"] == "projection_stale"


def test_series_resize_preserves_saved_overrides_work_and_invalidates_old_tokens(recurring):
    from test_hosted_native_plans import seed_linked_work

    from timetrace.db.models import Session as Work

    client, engine = recurring
    task_id = seed_series(engine)
    with Session(engine) as db:
        db.add(
            Work(
                task_id=task_id,
                kind="legacy_uncertain",
                start_time=datetime(2020, 5, 4, 9),
                end_time=datetime(2020, 5, 4, 10),
                duration_seconds=3600,
                notes="Retained historical evidence",
            )
        )
        db.commit()
    history_path = "/agenda?start=2020-05-04T00:00:00Z&end=2020-05-05T00:00:00Z"
    history = client.get(history_path).json()
    assert len(history["items"]) == 1 and history["items"][0]["kind"] == "legacy_uncertain"
    original, second, third, fourth = agenda(client)
    saved = client.put("/scheduled-sessions/" + original["id"], json=move_body(original)).json()
    linked, unrelated, _rating = seed_linked_work(engine, saved)
    before_work = client.get("/recorded-work/" + linked["id"]).json()
    before_unrelated = client.get("/recorded-work/" + unrelated["id"]).json()
    response = client.put(
        "/scheduled-sessions/" + second["id"] + "?scope=all_future",
        json={
            "start_time": second["start_time"],
            "end_time": "2090-05-05T10:30:00Z",
            "expected_projection_revision": second["projection_revision"],
        },
    )
    assert response.status_code == 200, response.text
    resized = response.json()
    assert resized["original_end"] == "2090-05-05T10:00:00Z"
    assert resized["end_time"] == "2090-05-05T10:30:00Z"
    current = client.get("/scheduled-sessions/" + saved["id"]).json()
    assert current["revision"] == saved["revision"] + 1
    for field in ("original_start", "original_end", "start_time", "end_time", "occurrence_start"):
        assert current[field] == saved[field]
    assert client.get("/recorded-work/" + linked["id"]).json() == before_work
    assert client.get("/recorded-work/" + unrelated["id"]).json() == before_unrelated
    assert client.get(history_path).json()["items"] == history["items"]
    assert next(row for row in agenda(client) if row["id"] == third["id"])["end_time"] == "2090-05-06T10:30:00Z"
    stale = client.put(
        "/scheduled-sessions/" + fourth["id"],
        json={
            "start_time": fourth["start_time"],
            "end_time": fourth["end_time"],
            "expected_projection_revision": fourth["projection_revision"],
        },
    )
    assert stale.status_code == 409 and stale.json()["code"] == "projection_stale"
    stale = client.put(
        "/scheduled-sessions/" + saved["id"],
        json={
            "start_time": saved["start_time"],
            "end_time": saved["end_time"],
            "expected_revision": saved["revision"],
        },
    )
    assert stale.status_code == 409 and stale.json()["code"] == "revision_stale"


def test_virtual_skip_requires_fresh_consent_and_exact_retry_preserves_other_anchors(recurring):
    from uuid import uuid4

    client, engine = recurring
    seed_series(engine)
    original, second, *_ = agenda(client)
    path = "/scheduled-sessions/" + original["id"]
    preview = client.get(path + "/removal-preview")
    assert preview.status_code == 200, preview.text
    body = {"action": "remove_schedule", "consent_token": "0" * 64, "operation_id": str(uuid4())}
    stale = client.post(path + "/removal", json=body)
    assert stale.status_code == 409 and stale.json()["code"] == "stale_plan_manifest"
    assert client.get(path).json() == original
    body["consent_token"] = preview.json()["consent_token"]
    removed = client.post(path + "/removal", json=body)
    assert removed.status_code == 200, removed.text
    result = removed.json()
    assert result["preserved_work_ids"] == result["deleted_work_ids"] == []
    assert client.post(path + "/removal", json=body).json() == result
    assert client.get("/operations/" + result["operation_id"]).json()["result"] == result
    assert original["id"] not in [row["id"] for row in agenda(client)]
    assert client.get("/scheduled-sessions/" + second["id"]).json() == second


def test_captured_occurrence_resize_and_removal_keep_work_history_and_skip_anchor(recurring):
    from uuid import uuid4

    from test_hosted_native_plans import seed_linked_work

    client, engine = recurring
    seed_series(engine)
    original = agenda(client)[0]
    saved = client.put("/scheduled-sessions/" + original["id"], json=move_body(original)).json()
    linked, unrelated, _rating = seed_linked_work(engine, saved)
    before = client.get("/recorded-work/" + linked["id"]).json()
    before_unrelated = client.get("/recorded-work/" + unrelated["id"]).json()
    path = "/scheduled-sessions/" + saved["id"]
    preview = client.get(path + "/removal-preview").json()
    response = client.put(
        path + "?scope=all_future",
        json={
            "start_time": saved["start_time"],
            "end_time": "2090-05-04T12:15:00Z",
            "expected_revision": saved["revision"],
        },
    )
    assert response.status_code == 200, response.text
    current = response.json()
    assert current["original_start"] == original["start_time"]
    assert current["original_end"] == original["end_time"]
    assert current["occurrence_start"] == original["start_time"]
    body = {"action": "remove_schedule", "consent_token": preview["consent_token"], "operation_id": str(uuid4())}
    stale = client.post(path + "/removal", json=body)
    assert stale.status_code == 409 and stale.json()["code"] == "stale_plan_manifest"
    assert client.get("/recorded-work/" + linked["id"]).json() == before
    body["consent_token"] = client.get(path + "/removal-preview").json()["consent_token"]
    removed = client.post(path + "/removal", json=body)
    assert removed.status_code == 200, removed.text
    assert removed.json()["preserved_work_ids"] == [linked["id"]]
    assert removed.json()["deleted_work_ids"] == []
    after = client.get("/recorded-work/" + linked["id"]).json()
    assert after == {**before, "scheduled_session_id": None, "revision": before["revision"] + 1}
    assert client.get("/recorded-work/" + unrelated["id"]).json() == before_unrelated
    assert original["id"] not in [row["id"] for row in agenda(client)]
    assert saved["id"] not in [row["id"] for row in agenda(client)]
    assert agenda(client)[0]["end_time"] == "2090-05-05T10:15:00Z"


def test_postgres_capture_racing_skip_accepts_only_one_anchor_occupant(recurring_runtime_url, pg_engine):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from uuid import uuid4

    seed_series(pg_engine)
    with TestClient(create_hosted_app(recurring_runtime_url, workspace_ui=True)) as client:
        original = agenda(client)[0]
        path = "/scheduled-sessions/" + original["id"]
        preview = client.get(path + "/removal-preview").json()
        body = {"action": "remove_schedule", "consent_token": preview["consent_token"], "operation_id": str(uuid4())}
        barrier = Barrier(2)

        def move():
            barrier.wait(timeout=10)
            return client.put(path, json=move_body(original))

        def skip():
            barrier.wait(timeout=10)
            return client.post(path + "/removal", json=body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            moving, skipping = pool.submit(move), pool.submit(skip)
            moved, skipped = moving.result(), skipping.result()
        assert sorted([moved.status_code, skipped.status_code]) == [200, 409]
        if moved.status_code == 200:
            assert skipped.json()["code"] == "stale_plan_manifest"
            assert client.get("/agenda/occurrences/" + original["id"]).json() == moved.json()
            assert len(agenda(client)) == 4
        else:
            assert moved.json()["code"] == "projection_stale"
            assert original["id"] not in [row["id"] for row in agenda(client)]
            assert client.post(path + "/removal", json=body).json() == skipped.json()


def test_failed_skip_receipt_insert_rolls_back_exception(recurring_runtime_url, pg_engine):
    from uuid import uuid4

    seed_series(pg_engine)
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with TestClient(create_hosted_app(recurring_runtime_url, workspace_ui=True)) as client:
        original = agenda(client)[0]
        path = "/scheduled-sessions/" + original["id"]
        preview = client.get(path + "/removal-preview").json()
        body = {"action": "remove_schedule", "consent_token": preview["consent_token"], "operation_id": str(uuid4())}
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"REVOKE INSERT ON {schema}.mutation_operation FROM {recurring_runtime_url.username}")
        failed = client.post(path + "/removal", json=body)
        assert failed.status_code == 503
        assert client.get(path).json() == original
        assert client.get("/operations/plan-removal:" + body["operation_id"]).status_code == 404
