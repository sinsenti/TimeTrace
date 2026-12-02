"""Native plan writes share the SQLite contract on real, disposable PostgreSQL."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import RatingDefinition, RatingEntry, ScheduledSession, Task
from timetrace.db.models import Session as Work
from timetrace.db.session import get_session
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app


@pytest.fixture
def plan_runtime_url(pg_engine):
    migrate_hosted(pg_engine.url)
    role = f"plan_runtime_{uuid4().hex}"
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(
            f"CREATE ROLE {role} LOGIN PASSWORD 'synthetic-only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS"
        )
        conn.exec_driver_sql(f"GRANT USAGE ON SCHEMA {schema} TO {role}")
        conn.exec_driver_sql(f"GRANT SELECT ON ALL TABLES IN SCHEMA {schema} TO {role}")
        conn.exec_driver_sql(f"GRANT INSERT ON {schema}.task, {schema}.mutation_operation TO {role}")
        conn.exec_driver_sql(f"GRANT INSERT, UPDATE, DELETE ON {schema}.scheduled_session TO {role}")
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.session, {schema}.hosted_timer_state TO {role}")
    try:
        yield pg_engine.url.set(username=role, password="synthetic-only")
    finally:
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"DROP OWNED BY {role}")
            conn.exec_driver_sql(f"DROP ROLE {role}")


@pytest.fixture(params=["sqlite", "postgres"])
def planning(request, db):
    if request.param == "postgres":
        url = request.getfixturevalue("plan_runtime_url")
        engine = request.getfixturevalue("pg_engine")
        app = create_hosted_app(url, workspace_ui=True)
    else:
        engine = db.get_bind()
        app = create_daemon_app()

        def session():
            with Session(engine) as connection:
                yield connection

        app.dependency_overrides[get_session] = session
    # SQLite's test app deliberately skips the daemon lifespan.
    client = TestClient(app)
    try:
        yield client, engine
    finally:
        client.close()


def create_plan(client):
    task = client.post("/api/tasks", json={"title": "Observe coast"})
    assert task.status_code == 201, task.text
    response = client.post(
        "/scheduled-sessions",
        json={
            "task_id": task.json()["id"],
            "title": "Native coast plan",
            "tags": "#fieldwork",
            "notes": "Synthetic plan notes",
            "start_time": "2090-05-04T09:00:00.123456Z",
            "end_time": "2090-05-04T10:00:00.654321Z",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def edit_body(plan, hours=2):
    return {
        "expected_revision": plan["revision"],
        "start_time": (datetime.fromisoformat(plan["start_time"]) + timedelta(hours=hours)).isoformat(),
        "end_time": (datetime.fromisoformat(plan["end_time"]) + timedelta(hours=hours)).isoformat(),
    }


def seed_linked_work(engine, plan):
    with Session(engine) as db:
        start = datetime(2089, 5, 4, 8, 30, 0, 123456)
        linked = Work(
            task_id=plan["task_id"],
            scheduled_session_id=plan["id"],
            kind="recorded_work",
            provenance="manual",
            start_time=start,
            end_time=start + timedelta(hours=2),
            duration_seconds=7200,
            notes="Whole linked entry outside the plan",
        )
        unrelated = Work(
            task_id=plan["task_id"],
            kind="recorded_work",
            provenance="manual",
            start_time=start,
            end_time=start + timedelta(hours=2),
            duration_seconds=7200,
            notes="Unlinked overlap",
        )
        db.add_all([linked, unrelated])
        db.flush()
        definition = RatingDefinition(name="Clarity", target_type="session")
        db.add(definition)
        db.flush()
        rating = RatingEntry(rating_definition_id=definition.id, target_type="session", target_id=linked.id, score=4)
        db.add(rating)
        db.commit()
        for row in (linked, unrelated, rating):
            db.refresh(row)
        return linked.model_dump(mode="json"), unrelated.model_dump(mode="json"), rating.model_dump(mode="json")


def test_native_plan_exact_edit_review_remove_preserves_work_and_receipt(planning):
    client, engine = planning
    plan = create_plan(client)
    path = f"/scheduled-sessions/{plan['id']}"
    assert client.get(path).json() == plan
    linked, unrelated, rating = seed_linked_work(engine, plan)
    edited = client.put(path, json=edit_body(plan))
    assert edited.status_code == 200, edited.text
    current = edited.json()
    assert current["revision"] == plan["revision"] + 1
    assert current["original_start"] == plan["original_start"]
    assert current["original_end"] == plan["original_end"]
    assert current["start_time"] != plan["start_time"]
    assert client.get(path).json() == current
    stale = client.put(path, json=edit_body(plan, 3))
    assert stale.status_code == 409 and stale.json()["code"] == "revision_stale"
    agenda = client.get(
        "/agenda", params={"start": "2090-05-04T00:00:00Z", "end": "2090-05-05T00:00:00Z", "include_task_titles": True}
    ).json()
    assert next(row for row in agenda["items"] if row["id"] == plan["id"]) == current
    preview = client.get(path + "/removal-preview")
    assert preview.status_code == 200, preview.text
    review = preview.json()
    assert review["manifest"]["work"] == [linked]
    assert review["manifest"]["ratings"] == [rating]
    assert not review["blocked"]["remove_schedule"]
    body = {"action": "remove_schedule", "consent_token": review["consent_token"], "operation_id": str(uuid4())}
    # Linked note/revision changes invalidate consent without changing the plan revision.
    with Session(engine) as db:
        row = db.get(Work, linked["id"])
        row.notes = "Changed linked entry requires another review"
        row.revision += 1
        db.add(row)
        db.commit()
    refused = client.post(path + "/removal", json=body)
    assert refused.status_code == 409 and refused.json()["code"] == "stale_plan_manifest"
    assert client.get(path).json() == current
    body["consent_token"] = client.get(path + "/removal-preview").json()["consent_token"]
    removed = client.post(path + "/removal", json=body)
    assert removed.status_code == 200, removed.text
    result = removed.json()
    assert result["preserved_work_ids"] == [linked["id"]]
    assert result["deleted_work_ids"] == []
    assert client.post(path + "/removal", json=body).json() == result
    receipt = client.get("/operations/" + result["operation_id"])
    assert receipt.status_code == 200, receipt.text
    assert receipt.json()["result"] == result
    assert client.get(path).status_code == 404
    with Session(engine) as db:
        preserved = db.get(Work, linked["id"])
        assert preserved.scheduled_session_id is None
        assert preserved.start_time.isoformat() == linked["start_time"]
        assert preserved.end_time.isoformat() == linked["end_time"]
        assert preserved.revision == linked["revision"] + 2
        assert db.get(Work, unrelated["id"]).model_dump(mode="json") == unrelated
        assert db.get(RatingEntry, rating["id"]).model_dump(mode="json") == rating
        assert db.get(ScheduledSession, plan["id"]) is None


def test_postgres_plan_competing_edit_and_consent_are_serialized(plan_runtime_url):
    app = create_hosted_app(plan_runtime_url, workspace_ui=True)
    with TestClient(app) as client:
        plan = create_plan(client)
        path = f"/scheduled-sessions/{plan['id']}"
        barrier = Barrier(2)

        def compete(hours):
            barrier.wait(timeout=10)
            return client.put(path, json=edit_body(plan, hours))

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(compete, [2, 3]))
        assert sorted(row.status_code for row in responses) == [200, 409]
        winner = next(row.json() for row in responses if row.status_code == 200)
        assert client.get(path).json() == winner
        preview = client.get(path + "/removal-preview").json()
        body = {"action": "remove_schedule", "consent_token": preview["consent_token"], "operation_id": str(uuid4())}
        barrier = Barrier(2)

        def remove(_):
            barrier.wait(timeout=10)
            return client.post(path + "/removal", json=body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(remove, [0, 1]))
        assert [row.status_code for row in results] == [200, 200]
        assert results[0].json() == results[1].json()
        body["consent_token"] = "0" * 64
        assert client.post(path + "/removal", json=body).status_code == 409


def test_hosted_plan_writes_are_opt_in_and_refuse_recurrence_setup(plan_runtime_url, pg_engine):
    with TestClient(create_hosted_app(plan_runtime_url)) as default:
        assert default.post("/scheduled-sessions", json={}).status_code == 404
    with TestClient(create_hosted_app(plan_runtime_url, workspace_ui=True)) as app:
        plan = create_plan(app)
        path = f"/scheduled-sessions/{plan['id']}"
        assert app.put(path + "?scope=all_future", json=edit_body(plan)).status_code == 400
        assert (
            app.post(
                "/scheduled-sessions",
                json={"task_id": "missing", "start_time": plan["start_time"], "end_time": plan["end_time"]},
            ).status_code
            == 404
        )
        assert (
            app.post(
                "/scheduled-sessions", json={"start_time": plan["end_time"], "end_time": plan["start_time"]}
            ).status_code
            == 400
        )
        with Session(pg_engine) as db:
            task = db.get(Task, plan["task_id"])
            task.is_recurring = True
            task.recurrence_rrule = "FREQ=DAILY"
            db.add(task)
            db.commit()
        rejected = app.post(
            "/scheduled-sessions",
            json={"task_id": plan["task_id"], "start_time": plan["start_time"], "end_time": plan["end_time"]},
        )
        assert rejected.status_code == 400
        # Existing native schedules remain editable even when their task has recurrence.
        assert app.put(path, json=edit_body(plan)).status_code == 200
        assert (
            app.post(
                path + "/removal", json={"action": "squeeze", "consent_token": "0" * 64, "operation_id": str(uuid4())}
            ).status_code
            == 400
        )
        with Session(pg_engine) as db:
            assert len(db.exec(select(ScheduledSession)).all()) == 1
