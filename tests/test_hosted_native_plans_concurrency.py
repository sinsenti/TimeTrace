"""Conflicting native plan actions use public contracts, never in-process write locks."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_native_plans import create_plan, edit_body, seed_linked_work
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import MutationOperation
from timetrace.hosted import create_hosted_app


def test_removal_racing_edit_never_accepts_stale_consent(plan_runtime_url):
    with TestClient(create_hosted_app(plan_runtime_url, workspace_ui=True)) as app:
        plan = create_plan(app)
        path = f"/scheduled-sessions/{plan['id']}"
        review = app.get(path + "/removal-preview").json()
        body = {"action": "remove_schedule", "consent_token": review["consent_token"], "operation_id": str(uuid4())}
        barrier = Barrier(2)

        def edit():
            barrier.wait(timeout=10)
            return app.put(path, json=edit_body(plan))

        def remove():
            barrier.wait(timeout=10)
            return app.post(path + "/removal", json=body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            editing, removing = pool.submit(edit), pool.submit(remove)
            edited, removed = editing.result(), removing.result()
        if edited.status_code == 200:
            assert removed.status_code == 409, removed.text
            assert removed.json()["code"] == "stale_plan_manifest"
            assert app.get(path).json() == edited.json()
        else:
            assert edited.status_code == 404, edited.text
            assert removed.status_code == 200, removed.text
            assert app.get(path).status_code == 404


def test_end_resize_racing_move_cannot_overwrite_the_winner(plan_runtime_url, pg_engine):
    with TestClient(create_hosted_app(plan_runtime_url, workspace_ui=True)) as app:
        plan = create_plan(app)
        linked, _unrelated, _rating = seed_linked_work(pg_engine, plan)
        work_path = f"/recorded-work/{linked['id']}"
        work_before = app.get(work_path).json()
        path = f"/scheduled-sessions/{plan['id']}"
        captured = app.get(path).json()
        resized = {
            "expected_revision": captured["revision"],
            "start_time": captured["start_time"],
            "end_time": "2090-05-04T11:00:00Z",
        }
        moved = edit_body(captured)
        barrier = Barrier(2)

        def write(body):
            barrier.wait(timeout=10)
            return app.put(path, params={"scope": "only_this"}, json=body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            resize, move = pool.submit(write, resized), pool.submit(write, moved)
            results = (resize.result(), move.result())
        assert sorted(result.status_code for result in results) == [200, 409]
        winner = next(result.json() for result in results if result.status_code == 200)
        assert app.get(path).json() == winner
        assert winner["id"] == captured["id"] and winner["revision"] == captured["revision"] + 1
        assert winner["original_start"] == captured["original_start"]
        assert winner["original_end"] == captured["original_end"]
        assert app.get(work_path).json() == work_before


def test_failed_receipt_insert_rolls_back_plan_and_detachment(plan_runtime_url, pg_engine):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with TestClient(create_hosted_app(plan_runtime_url, workspace_ui=True)) as app:
        plan = create_plan(app)
        linked, _unrelated, _rating = seed_linked_work(pg_engine, plan)
        path = f"/scheduled-sessions/{plan['id']}"
        review = app.get(path + "/removal-preview").json()
        body = {"action": "remove_schedule", "consent_token": review["consent_token"], "operation_id": str(uuid4())}
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"REVOKE INSERT ON {schema}.mutation_operation FROM {plan_runtime_url.username}")
        failed = app.post(path + "/removal", json=body)
        assert failed.status_code == 503
        assert failed.json() == {"detail": "Hosted database unavailable."}
        assert app.get(path).json() == plan
        assert app.get(f"/recorded-work/{linked['id']}").json()["scheduled_session_id"] == plan["id"]
        with Session(pg_engine) as db:
            assert db.get(MutationOperation, "plan-removal:" + body["operation_id"]) is None


def test_associated_unfinished_hosted_timer_blocks_removal(plan_runtime_url, pg_engine):
    from sqlmodel import text

    with TestClient(create_hosted_app(plan_runtime_url, workspace_ui=True)) as app:
        plan = create_plan(app)
        started = app.post("/timers", json={"operation_id": str(uuid4()), "task_id": plan["task_id"]})
        assert started.status_code == 200, started.text
        timer_id = started.json()["timer"]["id"]
        # Synthetic imported association: linked Start remains disabled until its own hosted slice.
        with pg_engine.begin() as conn:
            conn.execute(
                text("""UPDATE hosted_timer_state SET state = jsonb_set(
                    state, ARRAY['timers', :timer, 'scheduled_session_id'], to_jsonb(CAST(:plan AS text)))
                WHERE id = 1"""),
                {"timer": timer_id, "plan": plan["id"]},
            )
        path = f"/scheduled-sessions/{plan['id']}"
        review = app.get(path + "/removal-preview")
        assert review.status_code == 200, review.text
        manifest = review.json()
        assert [row["id"] for row in manifest["manifest"]["unfinished_timers"]] == [timer_id]
        assert manifest["blocked"]["remove_schedule"]
        refused = app.post(
            path + "/removal",
            json={
                "action": "remove_schedule",
                "consent_token": manifest["consent_token"],
                "operation_id": str(uuid4()),
            },
        )
        assert refused.status_code == 409, refused.text
        assert refused.json()["code"] == "plan_removal_blocked"
        assert app.get(path).json() == plan
        assert app.get(f"/timers/{timer_id}").json()["scheduled_session_id"] == plan["id"]
