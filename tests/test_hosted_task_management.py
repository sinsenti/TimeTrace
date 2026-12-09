"""#140 native task graph writes, consent and stale-state guards on PostgreSQL."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from threading import Barrier

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select, text
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import ScheduledSession, Task
from timetrace.db.models import Session as Work
from timetrace.hosted import create_hosted_app


@pytest.fixture
def runtime_url(pg_engine, task_runtime_url):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(
            f"GRANT INSERT, UPDATE, DELETE ON {schema}.task, {schema}.taskstatus, "
            f"{schema}.recurrenceexception TO {task_runtime_url.username}"
        )
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.hosted_timer_state TO {task_runtime_url.username}")
        conn.exec_driver_sql(f"GRANT DELETE ON {schema}.session TO {task_runtime_url.username}")
    return task_runtime_url


def headers(app):
    read = app.get("/api/tasks?status=all")
    assert read.status_code == 200
    return {"If-Match": read.headers["etag"]}


def create(app, title, **fields):
    response = app.post("/api/tasks", json={"title": title, **fields}, headers=headers(app))
    assert response.status_code == 201, response.text
    return response.json()


def test_task_properties_hierarchy_inheritance_and_conflicts(runtime_url):
    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
        parent = create(app, "Parent #inherited", category="study")
        child = create(app, "Child", parent_id=parent["id"])
        assert child["parent_id"] == parent["id"]
        assert child["tags"] == "#inherited"
        sibling = create(app, "Sibling #explicit", parent_id=parent["id"])
        assert sibling["tags"] == "#explicit"
        stale = headers(app)
        patch = {"description": "Literal <script> notes", "tags": "#edited", "estimated_minutes": 75}
        saved = app.put(f"/api/tasks/{child['id']}", json=patch, headers=stale)
        assert saved.status_code == 200, saved.text
        assert app.put(f"/api/tasks/{child['id']}", json={"tags": "#lost"}, headers=stale).status_code == 409
        assert app.put(f"/api/tasks/{child['id']}", json={"title": "No precondition"}).status_code == 409
        cycle = app.put(f"/api/tasks/{parent['id']}", json={"parent_id": child["id"]}, headers=headers(app))
        assert cycle.status_code == 400
        for key, value in patch.items():
            assert app.get(f"/api/tasks/{child['id']}").json()[key] == value
        assert app.get(f"/api/tasks/{parent['id']}/tree").json()["subtasks"][0]["parent_id"] == parent["id"]
        missing = app.put(f"/api/tasks/{child['id']}", json={"status_id": "missing"}, headers=headers(app))
        assert missing.status_code == 404
        assert app.post("/scheduled-sessions", json={}).status_code == 422
        assert app.post("/api/task-reviews", json={}).status_code == 422


def test_status_management_preserves_shared_references_and_rejects_stale(runtime_url):
    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
        created = app.post("/api/tasks/statuses", json={"name": "Investigate", "position": 8}, headers=headers(app))
        assert created.status_code == 201, created.text
        status_id = created.json()["id"]
        task = create(app, "Shared", status="Investigate")
        stale = headers(app)
        saved = app.put(f"/api/tasks/statuses/{status_id}", json={"name": "Research", "position": 0}, headers=stale)
        assert saved.status_code == 200
        assert app.delete(f"/api/tasks/statuses/{status_id}", headers=stale).status_code == 409
        # Status identity remains authoritative; historical status text is not rewritten.
        read = app.get(f"/api/tasks/{task['id']}").json()
        assert read["status_id"] == status_id and read["status"] == "Investigate"
        deleted = app.delete(f"/api/tasks/statuses/{status_id}", headers=headers(app))
        assert deleted.status_code == 204, deleted.text
        read = app.get(f"/api/tasks/{task['id']}").json()
        assert read["status_id"] is None and read["status"] == "Investigate"


def seed_schedule(pg_engine, parent, child):
    with Session(pg_engine) as db:
        start = datetime(2090, 5, 1, 10)
        own = Work(task_id=parent, start_time=start, end_time=start + timedelta(minutes=30), duration_seconds=1800)
        sub = Work(task_id=child, start_time=start, end_time=start + timedelta(minutes=30), duration_seconds=1800)
        plan = ScheduledSession(
            task_id=parent,
            original_start=start,
            original_end=start + timedelta(hours=1),
            start_time=start,
            end_time=start + timedelta(hours=1),
        )
        past = datetime(2020, 5, 1, 10)
        work = Work(
            task_id=parent,
            start_time=past,
            end_time=past + timedelta(minutes=20),
            duration_seconds=1200,
            kind="recorded_work",
            provenance="manual",
        )
        db.add_all([own, sub, plan, work])
        db.commit()
        return own.id, sub.id, plan.id, work.id


def test_completion_exact_own_and_subtree_scope_protects_plans_and_work(runtime_url, pg_engine):
    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
        parent = create(app, "Parent")
        child = create(app, "Child", parent_id=parent["id"])
        own, sub, plan, work = seed_schedule(pg_engine, parent["id"], child["id"])
        before_plan = app.get(f"/scheduled-sessions/{plan}").json()
        before_work = app.get(f"/recorded-work/{work}").json()
        saved = app.put(f"/api/tasks/{parent['id']}", json={"status": "Done"}, headers=headers(app))
        assert saved.status_code == 200, saved.text
        policy = saved.json()["completion_policy"]
        assert {s["id"] for s in policy["scheduled_sessions"]} == {own, plan}
        assert policy["subtask_scheduled_count"] == 1
        stale = {"If-Match": saved.headers["etag"]}
        endpoint = f"/api/tasks/{parent['id']}/clear-scheduled-sessions"
        refused = app.post(endpoint, json={"session_ids": [plan], "include_subtasks": True}, headers=stale)
        assert refused.status_code == 409
        assert app.post(endpoint, json={"session_ids": [work]}, headers=stale).status_code == 409
        clear = app.post(endpoint, json={"session_ids": [], "include_subtasks": True}, headers=stale)
        assert clear.status_code == 200, clear.text
        assert clear.json()["deleted_session_ids"] == [sub]
        assert app.post(endpoint, json={"session_ids": [own]}, headers=stale).status_code == 409
        assert app.get(f"/scheduled-sessions/{plan}").json() == before_plan
        assert app.get(f"/recorded-work/{work}").json() == before_work
        with Session(pg_engine) as db:
            assert db.get(Work, own) is not None
            assert db.get(Work, sub) is None


def test_deletion_refuses_planned_recorded_and_active_work_in_subtree(runtime_url, pg_engine):
    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
        parent = create(app, "Parent")
        child = create(app, "Child", parent_id=parent["id"])
        own, sub, plan, work = seed_schedule(pg_engine, parent["id"], child["id"])
        response = app.delete(f"/api/tasks/{parent['id']}", headers=headers(app))
        assert response.status_code == 409
        assert response.json()["code"] == "task_history_protected"
        with Session(pg_engine) as db:
            assert db.get(Task, parent["id"]) and db.get(Task, child["id"])
            assert db.get(Work, work).task_id == parent["id"]
        free = create(app, "Free")
        with pg_engine.begin() as conn:
            conn.execute(
                text("UPDATE hosted_timer_state SET state = jsonb_set(state, '{timers}', CAST(:timers AS jsonb))"),
                {
                    "timers": '{"synthetic": {"state": "running", "task_id": "'
                    + free["id"]
                    + '", "segments": [], "idle_gaps": []}}'
                },
            )
        active = app.delete(f"/api/tasks/{free['id']}", headers=headers(app))
        assert active.status_code == 409 and active.json()["code"] == "task_timer_protected"
        empty = create(app, "Empty")
        create(app, "Empty child", parent_id=empty["id"])
        assert app.delete(f"/api/tasks/{empty['id']}", headers=headers(app)).status_code == 204
        assert app.get(f"/api/tasks/{empty['id']}").status_code == 404


def test_competing_writes_accept_only_one_snapshot(runtime_url):
    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
        task = create(app, "Original")
        expected = headers(app)
        barrier = Barrier(2)

        def write(title):
            barrier.wait()
            return app.put(f"/api/tasks/{task['id']}", json={"title": title}, headers=expected).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            assert sorted(pool.map(write, ["First", "Second"])) == [200, 409]
        assert len(app.get("/api/tasks?status=all").json()) == 1


def test_new_subtree_plan_invalidates_consent_and_protected_clear_is_atomic(runtime_url, pg_engine):
    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
        parent = create(app, "Consent parent")
        child = create(app, "Consent child", parent_id=parent["id"])
        own, sub, _, _ = seed_schedule(pg_engine, parent["id"], child["id"])
        token = headers(app)
        start = datetime(2090, 6, 1, 10)
        with Session(pg_engine) as db:
            added = ScheduledSession(
                task_id=child["id"],
                original_start=start,
                original_end=start + timedelta(hours=1),
                start_time=start,
                end_time=start + timedelta(hours=1),
            )
            db.add(added)
            db.commit()
            plan_id = added.id
        endpoint = f"/api/tasks/{parent['id']}/clear-scheduled-sessions"
        body = {"session_ids": [own], "include_subtasks": True}
        assert app.post(endpoint, json=body, headers=token).json()["code"] == "task_workspace_stale"
        assert app.post(endpoint, json=body, headers=headers(app)).json()["code"] == "plan_delete_unsupported"
        with Session(pg_engine) as db:
            assert db.get(Work, own) and db.get(Work, sub) and db.get(ScheduledSession, plan_id)
        # An own subset remains independent from the protected subtree.
        clear = app.post(endpoint, json={"session_ids": [own], "include_subtasks": False}, headers=headers(app))
        assert clear.status_code == 200 and clear.json()["deleted_session_ids"] == [own]
        with Session(pg_engine) as db:
            assert db.get(Work, sub) and db.get(ScheduledSession, plan_id)


def test_renamed_scheduled_status_still_prompts_and_invalid_edits_fail_closed(runtime_url, pg_engine):
    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
        task = create(app, "Scheduled task", status="Scheduled")
        child = create(app, "Child", parent_id=task["id"])
        seed_schedule(pg_engine, task["id"], child["id"])
        statuses = app.get("/api/tasks/statuses").json()
        scheduled = next(row for row in statuses if row["name"] == "Scheduled")
        assert (
            app.put(
                f"/api/tasks/statuses/{scheduled['id']}", json={"name": "Committed"}, headers=headers(app)
            ).status_code
            == 200
        )
        moved = app.put(f"/api/tasks/{task['id']}", json={"status": "Ongoing"}, headers=headers(app))
        assert moved.status_code == 200 and moved.json()["completion_policy"]["reason"] == "left_scheduled"
        before = app.get(f"/api/tasks/{task['id']}").json()
        for body in ({"recurrence_rrule": None}, {"recurrence_rrule": "FREQ=HOURLY"}, {"title": "Schedule t:2h"}):
            rejected = app.put(f"/api/tasks/{task['id']}", json=body, headers=headers(app))
            assert rejected.status_code == 400
            assert app.get(f"/api/tasks/{task['id']}").json() == before


def test_hosted_writes_do_not_inspect_daemon_files_and_missing_privilege_is_not_success(
    runtime_url, pg_engine, monkeypatch
):
    from timetrace.core.timer_store import TimerStore

    def forbidden(*args, **kwargs):
        pytest.fail("Hosted task management inspected a daemon timer file")

    monkeypatch.setattr(TimerStore, "inspect", forbidden)
    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
        task = create(app, "No files")
        assert app.put(f"/api/tasks/{task['id']}", json={"tags": "#safe"}, headers=headers(app)).status_code == 200
        schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"REVOKE UPDATE ON {schema}.task FROM {runtime_url.username}")
        rejected = app.put(f"/api/tasks/{task['id']}", json={"tags": "#lost"}, headers=headers(app))
        assert rejected.status_code == 503
        assert app.get(f"/api/tasks/{task['id']}").json()["tags"] == "#safe"


def test_local_daemon_task_hierarchy_and_delete_keeps_its_existing_contract(client):
    parent = client.post("/api/tasks", json={"title": "Local #inherited"}).json()
    child = client.post("/api/tasks", json={"title": "Child", "parent_id": parent["id"]}).json()
    assert child["tags"] == "#inherited"
    # The hosted header must not become a daemon requirement or alter its native writer lock.
    saved = client.put(f"/api/tasks/{child['id']}", json={"tags": "#local"})
    assert saved.status_code == 200
    assert client.put(f"/api/tasks/{parent['id']}", json={"parent_id": child["id"]}).status_code == 400
    assert client.delete(f"/api/tasks/{parent['id']}").status_code == 204
    assert client.get(f"/api/tasks/{child['id']}").status_code == 404


@pytest.mark.parametrize("kind", ["plan", "work", "linked_work", "legacy", "timer_segment", "paused_recurrence"])
def test_each_history_guard_retains_exact_links_in_descendants(runtime_url, pg_engine, kind):
    import json

    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
        parent = create(app, "Protected parent")
        child = create(app, "Protected child", parent_id=parent["id"])
        start = datetime(2020, 5, 1, 10)
        with Session(pg_engine) as db:
            if kind in {"plan", "linked_work"}:
                plan = ScheduledSession(
                    task_id=child["id"],
                    original_start=start,
                    original_end=start + timedelta(hours=1),
                    start_time=start,
                    end_time=start + timedelta(hours=1),
                )
                db.add(plan)
                db.flush()
            if kind in {"work", "linked_work", "legacy"}:
                row = Work(
                    task_id=child["id"],
                    start_time=start,
                    end_time=start + timedelta(minutes=20),
                    duration_seconds=1200,
                    kind="legacy_uncertain" if kind == "legacy" else "recorded_work",
                    provenance=None if kind == "legacy" else "manual",
                    scheduled_session_id=plan.id if kind == "linked_work" else None,
                )
                db.add(row)
            if kind == "paused_recurrence":
                recurring_child = db.get(Task, child["id"])
                recurring_child.recurrence_rrule = "FREQ=DAILY"
                db.add(recurring_child)
            if kind == "timer_segment":
                timer = {
                    "synthetic": {
                        "state": "paused",
                        "task_id": None,
                        "segments": [{"task_id": child["id"]}],
                        "idle_gaps": [],
                    }
                }
                db.execute(
                    text("UPDATE hosted_timer_state SET state = jsonb_set(state, '{timers}', CAST(:timers AS jsonb))"),
                    {"timers": json.dumps(timer)},
                )
            db.commit()
            before = {
                model.__tablename__: [r.model_dump(mode="json") for r in db.exec(select(model).order_by(model.id))]
                for model in (Task, ScheduledSession, Work)
            }
        rejected = app.delete(f"/api/tasks/{parent['id']}", headers=headers(app))
        assert rejected.status_code == 409
        with Session(pg_engine) as db:
            after = {
                model.__tablename__: [r.model_dump(mode="json") for r in db.exec(select(model).order_by(model.id))]
                for model in (Task, ScheduledSession, Work)
            }
        assert after == before


def test_shared_generated_client_declares_the_actual_hosted_precondition_header():
    import json
    import subprocess
    import sys
    from pathlib import Path

    exported = json.loads(
        subprocess.check_output(
            [sys.executable, "-P", str(Path("frontend/agenda/scripts/export-openapi.py"))], text=True
        )
    )
    hosted = create_hosted_app("postgresql+psycopg://contract@127.0.0.1:65432/contract", workspace_ui=True).openapi()
    for path, methods in {
        "/api/tasks": ("post",),
        "/api/tasks/{task_id}": ("put", "delete"),
        "/api/tasks/{task_id}/clear-scheduled-sessions": ("post",),
        "/api/tasks/statuses": ("post",),
        "/api/tasks/statuses/{status_id}": ("put", "delete"),
    }.items():
        for method in methods:
            actual = next(p for p in hosted["paths"][path][method]["parameters"] if p["in"] == "header")
            client = next(p for p in exported["paths"][path][method]["parameters"] if p["in"] == "header")
            for key in ("name", "in", "required"):
                assert actual[key] == client[key]
            assert actual["schema"]["anyOf"] == client["schema"]["anyOf"]


@pytest.mark.parametrize("kind", ["review", "rating"])
@pytest.mark.parametrize("first", ["evidence", "delete"])
def test_task_evidence_and_delete_serialize_both_orderings(runtime_url, pg_engine, monkeypatch, kind, first):
    from threading import Event

    from sqlalchemy import event
    from sqlalchemy.engine import Engine

    from timetrace.db.models import RatingDefinition, RatingEntry, TaskReview
    from timetrace.services.hosted_task_service import HostedTaskService
    from timetrace.services.rating_service import RatingService
    from timetrace.services.task_service import TaskService

    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(
            f"GRANT INSERT, UPDATE ON {schema}.taskreview, {schema}.ratingentry, "
            f"{schema}.ratingdefinition TO {runtime_url.username}"
        )
    with Session(pg_engine) as db:
        scale = RatingDefinition(name="Task evidence", target_type="task")
        db.add(scale)
        db.commit()
        scale_id = scale.id
    ready, second_reserved, release = Event(), Event(), Event()
    owner, method = (
        (TaskService, "create_or_update_task_review") if kind == "review" else (RatingService, "create_entry")
    )
    if first == "delete":
        owner, method = HostedTaskService, "delete_task"
    original = getattr(owner, method)

    def pause(self, *args, **kwargs):
        ready.set()
        assert release.wait(5), "First request was not released"
        return original(self, *args, **kwargs)

    def observe(connection, cursor, statement, params, context, many):
        if ready.is_set() and "SELECT state FROM hosted_timer_state" in statement and "FOR UPDATE" in statement:
            second_reserved.set()

    monkeypatch.setattr(owner, method, pause)
    event.listen(Engine, "before_cursor_execute", observe)
    try:
        with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
            task = create(app, "Race evidence")
            token = headers(app)

            def evidence():
                path = "/api/task-reviews" if kind == "review" else "/rating-entries"
                body = (
                    {"task_id": task["id"], "difficulty": 3}
                    if kind == "review"
                    else {
                        "rating_definition_id": scale_id,
                        "target_type": "task",
                        "target_id": task["id"],
                        "score": 3,
                    }
                )
                return app.post(path, json=body).status_code

            def delete():
                return app.delete(f"/api/tasks/{task['id']}", headers=token).status_code

            operations = [evidence, delete] if first == "evidence" else [delete, evidence]
            with ThreadPoolExecutor(max_workers=2) as pool:
                initial = pool.submit(operations[0])
                assert ready.wait(5)
                later = pool.submit(operations[1])
                try:
                    assert second_reserved.wait(2), "Competing evidence writer did not reserve the shared state lock"
                    import time

                    deadline = time.monotonic() + 2
                    blocked = False
                    while time.monotonic() < deadline:
                        with pg_engine.connect() as observer:
                            blocked = observer.scalar(
                                text(
                                    "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE usename=:role "
                                    "AND wait_event_type='Lock' "
                                    "AND query LIKE 'SELECT state FROM hosted_timer_state%FOR UPDATE')"
                                ),
                                {"role": runtime_url.username},
                            )
                        if blocked:
                            break
                        time.sleep(0.01)
                    assert blocked, "Competing writer was not held behind the first request's state reservation"
                finally:
                    release.set()
                results = [initial.result(timeout=10), later.result(timeout=10)]
            assert results == ([201, 409] if first == "evidence" else [204, 404])
            with Session(pg_engine) as db:
                exists = db.get(Task, task["id"]) is not None
                reviews = db.exec(select(TaskReview).where(TaskReview.task_id == task["id"])).all()
                ratings = db.exec(select(RatingEntry).where(RatingEntry.target_id == task["id"])).all()
                assert exists == (first == "evidence")
                assert len(reviews if kind == "review" else ratings) == int(exists)
    finally:
        release.set()
        event.remove(Engine, "before_cursor_execute", observe)


def test_plan_create_and_task_delete_share_the_integrated_graph_lock(pg_engine):
    # This race uses the schema owner for both requests, not the restricted Preview role.
    migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        task = create(app, "Plan/delete race")
        expected = headers(app)
        barrier = Barrier(2)

        def plan():
            barrier.wait()
            return app.post(
                "/scheduled-sessions",
                json={"task_id": task["id"], "start_time": "2090-05-04T10:00:00Z", "end_time": "2090-05-04T11:00:00Z"},
            ).status_code

        def delete():
            barrier.wait()
            return app.delete(f"/api/tasks/{task['id']}", headers=expected).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            created = pool.submit(plan)
            deleted = pool.submit(delete)
            results = (created.result(timeout=10), deleted.result(timeout=10))
        assert results in {(201, 409), (404, 204)}
        with Session(pg_engine) as db:
            plans = db.exec(select(ScheduledSession).where(ScheduledSession.task_id == task["id"])).all()
            assert bool(db.get(Task, task["id"])) == bool(plans)


def test_active_recurrence_workspace_reads_never_autoflush_or_write(runtime_url, pg_engine):
    from datetime import UTC

    from sqlalchemy import event
    from sqlalchemy.engine import Engine
    from test_hosted_workspace_reads import add_workspace_fixture
    from uuid_utils import uuid7

    from timetrace.core.timezones import daemon_tzinfo
    from timetrace.db.models import RecurrenceException, TaskReview

    start = datetime.now(UTC).replace(tzinfo=None, minute=0, second=0, microsecond=0) + timedelta(days=2)
    fixture = {name: str(uuid7()) for name in ("task", "child", "plan", "work", "review", "definition", "rating")}
    fixture.update(start=start, past=start - timedelta(days=4))
    models = (Task, ScheduledSession, Work, RecurrenceException, TaskReview)
    with Session(pg_engine) as db:
        add_workspace_fixture(db, fixture)
        before = {
            model.__tablename__: [r.model_dump(mode="json") for r in db.exec(select(model).order_by(model.id))]
            for model in models
        }
    writes, flushes = [], []

    def observe_sql(connection, cursor, statement, params, context, many):
        if statement.lstrip().split()[0].upper() in {"INSERT", "UPDATE", "DELETE"}:
            writes.append(statement)

    def observe_flush(session, context, instances):
        flushes.append(len(session.dirty))

    event.listen(Engine, "before_cursor_execute", observe_sql)
    event.listen(Session, "before_flush", observe_flush)
    try:
        with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
            revisions = []
            for path in ("/api/tasks?status=all&sort=title", "/api/tasks?status=all", f"/api/tasks/{fixture['task']}"):
                read = app.get(path)
                assert read.status_code == 200, read.text
                revisions.append(read.headers["etag"])
                if path.startswith("/api/tasks?"):
                    active = next(row for row in read.json() if row["id"] == fixture["task"])
                    expected_day = (start + timedelta(days=2)).replace(tzinfo=UTC).astimezone(daemon_tzinfo()).date()
                    assert active["next_occurrence_date"] == expected_day.isoformat()
            assert len(set(revisions)) == 1
    finally:
        event.remove(Engine, "before_cursor_execute", observe_sql)
        event.remove(Session, "before_flush", observe_flush)
    assert writes == [] and flushes == []
    with Session(pg_engine) as db:
        after = {
            model.__tablename__: [r.model_dump(mode="json") for r in db.exec(select(model).order_by(model.id))]
            for model in models
        }
    assert after == before


def test_renamed_or_mismatched_hosted_status_is_rejected_even_with_fresh_token(runtime_url, pg_engine):
    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as app:
        task = create(app, "Status identity owner", status="To Do")
        child = create(app, "Status child", parent_id=task["id"])
        _, _, plan, work = seed_schedule(pg_engine, task["id"], child["id"])
        statuses = app.get("/api/tasks/statuses").json()
        done = next(row for row in statuses if row["name"] == "Done")
        todo = next(row for row in statuses if row["name"] == "To Do")
        with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as other:
            assert (
                other.put(
                    f"/api/tasks/statuses/{done['id']}", json={"name": "Closed"}, headers=headers(other)
                ).status_code
                == 200
            )
        before = app.get(f"/api/tasks/{task['id']}").json()
        plan_before = app.get(f"/scheduled-sessions/{plan}").json()
        work_before = app.get(f"/recorded-work/{work}").json()
        fresh = headers(app)
        for fields in ({"status": "Done"}, {"status": "Closed", "status_id": todo["id"]}):
            rejected = app.put(f"/api/tasks/{task['id']}", json=fields, headers=fresh)
            assert rejected.status_code == 409, rejected.text
            assert rejected.json()["code"] == "task_status_stale"
            assert app.get(f"/api/tasks/{task['id']}").json() == before
        rejected_create = app.post("/api/tasks", json={"title": "No stale creation", "status": "Done"})
        assert rejected_create.status_code == 409
        assert len(app.get("/api/tasks?status=all").json()) == 2
        completed = app.put(
            f"/api/tasks/{task['id']}", json={"status": "Closed", "status_id": done["id"]}, headers=fresh
        )
        assert completed.status_code == 200, completed.text
        assert completed.json()["status_id"] == done["id"]
        assert completed.json()["completion_policy"]["reason"] == "completed"
        assert app.get(f"/scheduled-sessions/{plan}").json() == plan_before
        assert app.get(f"/recorded-work/{work}").json() == work_before


def test_local_daemon_keeps_loose_status_text_semantics(client):
    statuses = client.get("/api/tasks/statuses").json()
    todo = next(row for row in statuses if row["name"] == "To Do")
    task = client.post("/api/tasks", json={"title": "Loose local status", "status": "To Do"}).json()
    changed = client.put(f"/api/tasks/{task['id']}", json={"status": "Unconfigured local text"})
    assert changed.status_code == 200
    assert changed.json()["status"] == "Unconfigured local text"
    assert changed.json()["status_id"] == todo["id"]
