"""Reviewed Stop uses the existing HTTP contract on SQLite and real PostgreSQL."""

import pytest
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_hosted_native_plans import planning as planning
from test_postgres_spike import pg_engine as pg_engine
from test_stop_review_67 import clock as clock
from test_stop_review_67 import commit, post, prepare, preview, task_plan


def test_reviewed_stop_routes_remain_absent_from_default_hosted_app(plan_runtime_url):
    from fastapi.testclient import TestClient

    from timetrace.hosted import create_hosted_app

    with TestClient(create_hosted_app(plan_runtime_url)) as client:
        for action in ("stop-review", "stop-preview", "stop-commit"):
            assert client.post(f"/timers/example/{action}", json={}).status_code == 404
        assert client.get("/timers").status_code == 200


@pytest.fixture
def stop_client(planning, request):
    client, engine = planning
    if engine.dialect.name == "postgresql":
        schema = engine.url.query["options"].split("search_path=")[1].split()[0]
        role = request.getfixturevalue("plan_runtime_url").username
        with engine.begin() as conn:
            # Restricted native-plan runtime role also writes timer receipts and work.
            conn.exec_driver_sql(f"GRANT INSERT ON {schema}.session TO {role}")
            conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.mutation_operation TO {role}")
    return client


def test_reviewed_stop_preserves_plan_and_exact_receipt(stop_client, clock):
    client = stop_client
    task, plan = task_plan(client)
    timer = post(client, "/timers", task_id=task["id"])["timer"]
    clock.instant = clock(2025, 1, 1, 10, 10, tzinfo=clock.instant.tzinfo)
    timer = prepare(client, timer)["timer"]
    approval = preview(client, timer)
    assert [p["id"] for p in approval["candidates"]] == [plan["id"]]
    result = commit(client, timer, approval)
    assert client.get("/operations/" + result["operation_id"]).json()["result"] == result
    assert commit(client, timer, approval, operation_id=result["operation_id"]) == result
    work = client.get("/recorded-work/" + result["recorded_work_ids"][0]).json()
    assert work["duration_seconds"] == 600
    assert work["scheduled_session_id"] is None
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    rows = client.get("/agenda", params={"start": "2025-01-01T00:00:00Z", "end": "2025-01-02T00:00:00Z"}).json()[
        "items"
    ]
    assert [r["id"] for r in rows if r["kind"] == "recorded_work"] == result["recorded_work_ids"]


def test_review_fit_explicit_link_preserves_original(stop_client, clock):
    from test_stop_review_67 import select_plan

    task, plan = task_plan(stop_client)
    timer = post(stop_client, "/timers", task_id=task["id"])["timer"]
    clock.instant = clock(2025, 1, 1, 10, 10, tzinfo=clock.instant.tzinfo)
    timer = prepare(stop_client, timer)["timer"]
    selection = select_plan(stop_client, plan)
    result = commit(stop_client, timer, preview(stop_client, timer, **selection), "fit", **selection)
    current = stop_client.get("/scheduled-sessions/" + plan["id"]).json()
    assert (current["original_start"], current["original_end"]) == (plan["original_start"], plan["original_end"])
    assert current["start_time"] == "2025-01-01T10:00:00Z"
    assert current["end_time"] == "2025-01-01T10:10:00Z"
    work = stop_client.get("/recorded-work/" + result["recorded_work_ids"][0]).json()
    assert work["scheduled_session_id"] == plan["id"]


def test_competing_plan_change_rejects_review_before_effects(stop_client, clock):
    from test_stop_review_67 import rejected_commit, select_plan

    task, plan = task_plan(stop_client)
    timer = post(stop_client, "/timers", task_id=task["id"])["timer"]
    clock.instant = clock(2025, 1, 1, 10, 10, tzinfo=clock.instant.tzinfo)
    timer = prepare(stop_client, timer)["timer"]
    selection = select_plan(stop_client, plan)
    approval = preview(stop_client, timer, **selection)
    changed = stop_client.put(
        "/scheduled-sessions/" + plan["id"],
        json={
            "expected_revision": plan["revision"],
            "start_time": "2025-01-01T09:30:00Z",
            "end_time": "2025-01-01T10:30:00Z",
        },
    )
    assert changed.status_code == 200, changed.text
    assert rejected_commit(stop_client, timer, approval, "fit", **selection) == "revision_stale"
    assert stop_client.get("/timers/" + timer["id"]).json()["state"] == "paused"
    assert stop_client.get("/scheduled-sessions/" + plan["id"]).json() == changed.json()


def test_lost_reviewed_stop_ack_recovers_from_another_app(stop_client, planning, request, clock):
    from fastapi.testclient import TestClient

    from timetrace.hosted import create_hosted_app

    client, engine = planning
    if engine.dialect.name != "postgresql":
        pytest.skip("process-independent PostgreSQL receipt")
    timer = post(client, "/timers")["timer"]
    clock.instant = clock(2025, 1, 1, 10, 10, tzinfo=clock.instant.tzinfo)
    timer = prepare(client, timer)["timer"]
    approval = preview(client, timer)
    path = f"/timers/{timer['id']}/stop-commit"
    payload = {
        "operation_id": "lost-reviewed-stop",
        "expected_revision": timer["revision"],
        "review_id": timer["stop_review"]["id"],
        "consent_token": approval["consent_token"],
        "policy": "actual",
    }
    url = request.getfixturevalue("plan_runtime_url")
    hosted = create_hosted_app(url, workspace_ui=True)

    async def lose_ack(scope, receive, send):
        async def send_or_drop(message):
            if message["type"] == "http.response.start" and scope["path"] == path and message["status"] == 200:
                raise ConnectionError("Synthetic lost review acknowledgment")
            await send(message)

        await hosted(scope, receive, send_or_drop)

    with TestClient(lose_ack) as disconnected, pytest.raises(ConnectionError, match="Synthetic lost"):
        disconnected.post(path, json=payload)
    with TestClient(create_hosted_app(url, workspace_ui=True)) as replacement:
        receipt = replacement.get("/operations/lost-reviewed-stop").json()
        assert receipt["status"] == "finalized"
        original = receipt["result"]
        assert replacement.post(path, json=payload).json() == original
        assert (
            replacement.post(path, json={**payload, "policy": "continue"}).json()["code"]
            == "operation_payload_mismatch"
        )
        assert replacement.get("/timers").json()["timers"] == []
        rows = replacement.get(
            "/agenda", params={"start": "2025-01-01T00:00:00Z", "end": "2025-01-02T00:00:00Z"}
        ).json()["items"]
        assert [r["id"] for r in rows] == original["recorded_work_ids"]
        assert replacement.get("/recorded-work/" + rows[0]["id"]).json()["duration_seconds"] == 600


def test_failed_review_commit_rolls_back_work_plan_timer_and_receipt(stop_client, planning, clock):
    from test_stop_review_67 import select_plan

    client, engine = planning
    if engine.dialect.name != "postgresql":
        pytest.skip("PostgreSQL deferred commit fault")
    task, plan = task_plan(client)
    timer = post(client, "/timers", task_id=task["id"])["timer"]
    clock.instant = clock(2025, 1, 1, 10, 10, tzinfo=clock.instant.tzinfo)
    timer = prepare(client, timer)["timer"]
    selection = select_plan(client, plan)
    approval = preview(client, timer, **selection)
    with engine.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE receipt_allowlist (id varchar PRIMARY KEY)")
        conn.exec_driver_sql("INSERT INTO receipt_allowlist SELECT id FROM mutation_operation")
        conn.exec_driver_sql(
            "ALTER TABLE mutation_operation ADD CONSTRAINT refuse_stop "
            "FOREIGN KEY (id) REFERENCES receipt_allowlist (id) DEFERRABLE INITIALLY DEFERRED"
        )
    path = f"/timers/{timer['id']}/stop-commit"
    payload = {
        "operation_id": "rollback-stop",
        "expected_revision": timer["revision"],
        "review_id": timer["stop_review"]["id"],
        "consent_token": approval["consent_token"],
        "policy": "fit",
        **selection,
    }
    failed = client.post(path, json=payload)
    assert failed.status_code == 409, failed.text
    assert failed.json()["code"] == "reconciliation_required"
    assert client.get("/operations/rollback-stop").status_code == 404
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    assert client.get("/timers/" + timer["id"]).json()["state"] == "paused"
    rows = client.get("/agenda", params={"start": "2025-01-01T00:00:00Z", "end": "2025-01-02T00:00:00Z"}).json()[
        "items"
    ]
    assert all(r["kind"] != "recorded_work" for r in rows)
    with engine.begin() as conn:
        conn.exec_driver_sql("ALTER TABLE mutation_operation DROP CONSTRAINT refuse_stop")
    assert client.post(path, json=payload).status_code == 200


def test_new_matching_work_invalidates_stop_consent_and_requires_new_preview(stop_client, planning, clock):
    from sqlmodel import Session
    from test_stop_review_67 import rejected_commit, select_plan

    from timetrace.db.models import Session as Work
    from timetrace.db.session import lock_planning_writer

    client, engine = planning
    task, plan = task_plan(client)
    timer = post(client, "/timers", task_id=task["id"])["timer"]
    clock.instant = clock(2025, 1, 1, 10, 10, tzinfo=clock.instant.tzinfo)
    timer = prepare(client, timer)["timer"]
    selection = select_plan(client, plan)
    approval = preview(client, timer, **selection)
    # External recording fixture at the DB boundary: #146 owns manual recording HTTP.
    with Session(engine) as db:
        lock_planning_writer(db)
        work = Work(
            task_id=task["id"],
            kind="recorded_work",
            provenance="manual",
            start_time=clock(2025, 1, 1, 10, 2),
            end_time=clock(2025, 1, 1, 10, 5),
            duration_seconds=180,
        )
        db.add(work)
        db.commit()
        db.refresh(work)
        work_id = work.id
    assert rejected_commit(client, timer, approval, "actual", **selection) == "stop_preview_stale"
    latest = preview(client, timer, **selection)
    assert [w["id"] for w in latest["manifest"]["matching_work"]] == [work_id]
    assert latest["blocked"]["fit"]
    result = commit(client, timer, latest, **selection)
    assert result["recorded_work_ids"] != [work_id]
    assert client.get("/recorded-work/" + work_id).json()["duration_seconds"] == 180
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan


def test_concurrent_fit_and_plan_edit_share_one_revision_order(stop_client, planning, request, clock):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from fastapi.testclient import TestClient
    from test_stop_review_67 import select_plan

    from timetrace.hosted import create_hosted_app

    client, engine = planning
    if engine.dialect.name != "postgresql":
        pytest.skip("independent PostgreSQL connections")
    task, plan = task_plan(client)
    timer = post(client, "/timers", task_id=task["id"])["timer"]
    clock.instant = clock(2025, 1, 1, 10, 10, tzinfo=clock.instant.tzinfo)
    timer = prepare(client, timer)["timer"]
    selection = select_plan(client, plan)
    approval = preview(client, timer, **selection)
    gate = Barrier(2, timeout=10)
    url = request.getfixturevalue("plan_runtime_url")

    def stop():
        with TestClient(create_hosted_app(url, workspace_ui=True)) as other:
            gate.wait()
            return other.post(
                f"/timers/{timer['id']}/stop-commit",
                json={
                    "operation_id": "racing-stop",
                    "expected_revision": timer["revision"],
                    "review_id": timer["stop_review"]["id"],
                    "consent_token": approval["consent_token"],
                    "policy": "fit",
                    **selection,
                },
            )

    def edit():
        with TestClient(create_hosted_app(url, workspace_ui=True)) as other:
            gate.wait()
            return other.put(
                "/scheduled-sessions/" + plan["id"],
                json={
                    "expected_revision": plan["revision"],
                    "start_time": "2025-01-01T09:30:00Z",
                    "end_time": "2025-01-01T10:30:00Z",
                },
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        stopped, edited = pool.submit(stop), pool.submit(edit)
        stopped, edited = stopped.result(), edited.result()
    assert sorted([stopped.status_code, edited.status_code]) == [200, 409]
    loser = stopped if stopped.status_code == 409 else edited
    assert loser.json()["code"] == "revision_stale"
    current = client.get("/scheduled-sessions/" + plan["id"]).json()
    assert current["original_start"] == plan["original_start"]
    assert current["original_end"] == plan["original_end"]
    rows = client.get("/agenda", params={"start": "2025-01-01T00:00:00Z", "end": "2025-01-02T00:00:00Z"}).json()[
        "items"
    ]
    work_ids = [r["id"] for r in rows if r["kind"] == "recorded_work"]
    if stopped.status_code == 200:
        assert work_ids == stopped.json()["recorded_work_ids"]
        assert client.get("/operations/racing-stop").json()["result"] == stopped.json()
        assert client.get("/timers").json()["timers"] == []
    else:
        assert work_ids == []
        assert client.get("/operations/racing-stop").status_code == 404
        assert client.get("/timers/" + timer["id"]).json()["state"] == "paused"


@pytest.mark.parametrize("policy", ["continue", "split", "scheduled"])
def test_existing_review_policies_keep_pauses_originals_and_receipt(stop_client, clock, policy):
    from test_stop_review_67 import select_plan

    client = stop_client
    task, plan = task_plan(client, end="2025-01-01T10:08:00Z")
    timer = post(client, "/timers", task_id=task["id"])["timer"]
    clock.instant = clock(2025, 1, 1, 10, 5, tzinfo=clock.instant.tzinfo)
    timer = post(client, f"/timers/{timer['id']}/pause", expected_revision=timer["revision"])["timer"]
    clock.instant = clock(2025, 1, 1, 10, 7, tzinfo=clock.instant.tzinfo)
    timer = post(client, f"/timers/{timer['id']}/resume", expected_revision=timer["revision"])["timer"]
    clock.instant = clock(2025, 1, 1, 10, 10, tzinfo=clock.instant.tzinfo)
    timer = prepare(client, timer)["timer"]
    selection = select_plan(client, plan)
    approval = preview(client, timer, **selection)
    result = commit(client, timer, approval, policy, **selection)
    assert client.get("/operations/" + result["operation_id"]).json()["result"] == result
    current = client.get("/scheduled-sessions/" + plan["id"]).json()
    assert (current["original_start"], current["original_end"]) == (plan["original_start"], plan["original_end"])
    if policy == "continue":
        assert result["recorded_work_ids"] == []
        assert result["timer"]["running_start"] == "2025-01-01T10:10:00+00:00"
    else:
        work = [client.get("/recorded-work/" + identity).json() for identity in result["recorded_work_ids"]]
        if policy == "split":
            assert [row["duration_seconds"] for row in work] == [300, 180]
            assert [row["scheduled_session_id"] for row in work] == result["schedule"]["part_ids"]
        else:
            assert [row["duration_seconds"] for row in work] == [4080]
            assert (work[0]["start_time"], work[0]["end_time"]) == (plan["start_time"], plan["end_time"])
