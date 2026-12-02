"""Reviewed manual recording through shared HTTP DTOs on SQLite and disposable PostgreSQL."""

from urllib.parse import quote
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine
from test_stop_review_67 import clock as clock
from test_stop_review_67 import commit, post, prepare, preview, rejected_commit, select_plan, task_plan

from timetrace.db.session import get_session
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app


@pytest.fixture
def recording_runtime_url(plan_runtime_url, pg_engine):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT INSERT ON {schema}.session TO {plan_runtime_url.username}")
    return plan_runtime_url


@pytest.fixture(params=["sqlite", "postgres"])
def recording_client(request, db):
    if request.param == "postgres":
        app = create_hosted_app(request.getfixturevalue("recording_runtime_url"), workspace_ui=True)
    else:
        app = create_daemon_app()
        engine = db.get_bind()

        def session():
            with Session(engine) as connection:
                yield connection

        app.dependency_overrides[get_session] = session
    with_client = TestClient(app)
    try:
        yield with_client
    finally:
        with_client.close()


def past_plan(client):
    task = client.post("/api/tasks", json={"title": "Synthetic past work"})
    assert task.status_code == 201, task.text
    response = client.post(
        "/scheduled-sessions",
        json={
            "task_id": task.json()["id"],
            "start_time": "2025-01-02T09:00:00.123456Z",
            "end_time": "2025-01-02T10:00:00.654321Z",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def draft_for(plan, *, linked=True):
    return {
        "task_id": plan["task_id"],
        "start_time": "2025-01-02T08:59:37.123456Z",
        "end_time": "2025-01-02T10:02:43.654321Z",
        "notes": "Exact actual work outside the original plan",
        **({"scheduled_session_id": plan["id"], "expected_plan_revision": plan["revision"]} if linked else {}),
    }


def reviewed(client, draft):
    preview = client.post("/recorded-work/preview", json=draft)
    assert preview.status_code == 200, preview.text
    return {**draft, "operation_id": str(uuid4()), "consent_token": preview.json()["consent_token"]}


def work_rows(client):
    response = client.get("/agenda", params={"start": "2025-01-02T00:00:00Z", "end": "2025-01-03T00:00:00Z"})
    assert response.status_code == 200, response.text
    return [row for row in response.json()["items"] if row["kind"] == "recorded_work"]


def test_exact_manual_recording_receipt_preserves_original_and_current_plan(recording_client):
    client = recording_client
    plan = past_plan(client)
    request = reviewed(client, draft_for(plan))
    response = client.post("/recorded-work", json=request)
    assert response.status_code == 201, response.text
    saved = response.json()
    assert saved["start_time"] == "2025-01-02T08:59:37.123456Z"
    assert saved["end_time"] == "2025-01-02T10:02:43.654321Z"
    assert saved["scheduled_session_id"] == plan["id"]
    assert saved["provenance"] == "manual"
    assert client.get("/recorded-work/" + saved["id"]).json()["notes"] == request["notes"]
    assert client.get("/operations/recorded-work:" + request["operation_id"]).json()["result"] == saved
    assert client.post("/recorded-work", json=request).json() == saved
    current = client.get("/scheduled-sessions/" + plan["id"]).json()
    assert current == {**plan, "revision": 2}
    assert [row["id"] for row in work_rows(client)] == [saved["id"]]


def test_overlap_consent_and_no_inferred_association(recording_client):
    client = recording_client
    plan = past_plan(client)
    draft = draft_for(plan, linked=False)
    first = client.post("/recorded-work", json=reviewed(client, draft))
    assert first.status_code == 201, first.text
    assert first.json()["scheduled_session_id"] is None
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    request = reviewed(client, draft)
    refused = client.post("/recorded-work", json=request)
    assert refused.status_code == 409, refused.text
    assert refused.json()["code"] == "recording_overlap_unacknowledged"
    request["acknowledge_existing_work"] = True
    second = client.post("/recorded-work", json=request)
    assert second.status_code == 201, second.text
    assert second.json()["scheduled_session_id"] is None
    assert second.json()["warnings"][0]["record_ids"] == [first.json()["id"]]
    assert len(work_rows(client)) == 2
    changed = client.post("/recorded-work", json={**request, "notes": "Not the approved payload"})
    assert changed.status_code == 409
    assert changed.json()["code"] == "operation_payload_mismatch"
    assert len(work_rows(client)) == 2


def test_future_and_wrong_task_association_are_zero_write_refusals(recording_client):
    client = recording_client
    plan = past_plan(client)
    for draft, code in [
        ({**draft_for(plan), "task_id": None}, "association_task_conflict"),
        ({**draft_for(plan, linked=False), "end_time": "2090-01-02T10:00:00Z"}, "future_recorded_end"),
    ]:
        refused = client.post("/recorded-work/preview", json=draft)
        assert refused.status_code in {400, 409}
        assert refused.json()["code"] == code
    assert work_rows(client) == []
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan


def test_lost_manual_response_receipt_read_recovers_without_second_post(recording_client):
    client = recording_client
    plan = past_plan(client)
    request = reviewed(client, draft_for(plan))

    async def lost_response(scope, receive, send):
        async def send_or_drop(message):
            if scope["path"] == "/recorded-work" and message["type"] == "http.response.start":
                assert message["status"] == 201
                raise ConnectionError("Synthetic lost manual recording acknowledgment")
            await send(message)

        await client.app(scope, receive, send_or_drop)

    interrupted = TestClient(lost_response)
    try:
        with pytest.raises(ConnectionError, match="Synthetic lost manual"):
            interrupted.post("/recorded-work", json=request)
    finally:
        interrupted.close()
    receipt = client.get("/operations/recorded-work:" + request["operation_id"])
    assert receipt.status_code == 200
    saved = receipt.json()["result"]
    assert saved["start_time"] == "2025-01-02T08:59:37.123456Z"
    assert saved["end_time"] == "2025-01-02T10:02:43.654321Z"
    assert [row["id"] for row in work_rows(client)] == [saved["id"]]
    assert client.get("/recorded-work/" + saved["id"]).json()["scheduled_session_id"] == plan["id"]


def test_parallel_reviewed_manual_saves_serialize_context(recording_runtime_url):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        plan = past_plan(client)
        draft = draft_for(plan, linked=False)
        requests = [reviewed(client, draft), reviewed(client, draft)]
        barrier = Barrier(2)

        def save(body):
            barrier.wait(timeout=10)
            return client.post("/recorded-work", json=body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(save, requests))
        assert sorted(response.status_code for response in responses) == [201, 409]
        refused = next(response for response in responses if response.status_code == 409)
        assert refused.json()["code"] == "recording_preview_stale"
        assert len(work_rows(client)) == 1
        assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan


def test_parallel_exact_manual_retry_returns_one_identity(recording_runtime_url):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        plan = past_plan(client)
        request = reviewed(client, draft_for(plan))
        barrier = Barrier(2)

        def save(_):
            barrier.wait(timeout=10)
            return client.post("/recorded-work", json=request)

        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = pool.map(save, range(2))
        assert first.status_code == second.status_code == 201
        assert first.json() == second.json()
        assert [row["id"] for row in work_rows(client)] == [first.json()["id"]]
        assert client.get("/scheduled-sessions/" + plan["id"]).json() == {**plan, "revision": 2}


def test_receipt_failure_rolls_back_work_and_plan_revision(recording_runtime_url, pg_engine):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        plan = past_plan(client)
        request = reviewed(client, draft_for(plan))
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"REVOKE INSERT ON {schema}.mutation_operation FROM {recording_runtime_url.username}")
        failed = client.post("/recorded-work", json=request)
        assert failed.status_code == 503
        assert failed.json() == {"detail": "Hosted database unavailable."}
        assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
        assert work_rows(client) == []
        assert client.get("/operations/recorded-work:" + request["operation_id"]).status_code == 404


def test_manual_attachment_racing_plan_edit_never_accepts_stale_review(recording_runtime_url):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        plan = past_plan(client)
        request = reviewed(client, draft_for(plan))
        barrier = Barrier(2)

        def record():
            barrier.wait(timeout=10)
            return client.post("/recorded-work", json=request)

        def edit():
            barrier.wait(timeout=10)
            return client.put(
                "/scheduled-sessions/" + plan["id"],
                json={
                    "expected_revision": 1,
                    "start_time": "2025-01-02T11:00:00Z",
                    "end_time": "2025-01-02T12:00:00Z",
                },
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            recording, editing = pool.submit(record), pool.submit(edit)
            recorded, edited = recording.result(), editing.result()
        current = client.get("/scheduled-sessions/" + plan["id"]).json()
        assert current["original_start"] == plan["original_start"]
        assert current["original_end"] == plan["original_end"]
        assert current["revision"] == 2
        if recorded.status_code == 201:
            assert edited.status_code == 409, edited.text
            assert edited.json()["code"] == "revision_stale"
            assert current == {**plan, "revision": 2}
            assert [row["id"] for row in work_rows(client)] == [recorded.json()["id"]]
        else:
            assert recorded.status_code == 409, recorded.text
            assert recorded.json()["code"] in {"recording_preview_stale", "revision_stale"}
            assert edited.status_code == 200, edited.text
            assert current == edited.json()
            assert work_rows(client) == []
            assert client.get("/operations/recorded-work:" + request["operation_id"]).status_code == 404


@pytest.mark.parametrize("identity", [{}, {"operation_id": None}, {"operation_id": ""}, {"operation_id": " \t\n"}])
def test_hosted_manual_creation_requires_nonblank_operation_id(recording_runtime_url, identity):
    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        plan = past_plan(client)
        draft = draft_for(plan)
        # A valid preview must not make a blank operation identity acceptable.
        approval = reviewed(client, draft)
        for consent in ({}, {"consent_token": approval["consent_token"]}):
            refused = client.post("/recorded-work", json={**draft, **identity, **consent})
            assert refused.status_code in {400, 422}, refused.text
            assert work_rows(client) == []
            assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
        if identity.get("operation_id"):
            assert (
                client.get("/operations/recorded-work:" + quote(identity["operation_id"], safe="")).status_code == 404
            )


@pytest.mark.parametrize("consent", [{}, {"consent_token": None}, {"consent_token": ""}, {"consent_token": " "}])
def test_hosted_manual_creation_requires_preview_consent(recording_runtime_url, consent):
    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        plan = past_plan(client)
        operation_id = str(uuid4())
        refused = client.post("/recorded-work", json={**draft_for(plan), "operation_id": operation_id, **consent})
        assert refused.status_code in {400, 422}, refused.text
        if refused.status_code == 400:
            assert refused.json()["code"] == "recording_preview_required"
        assert work_rows(client) == []
        assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
        assert client.get("/operations/recorded-work:" + operation_id).status_code == 404


def test_hosted_fresh_consent_gates_new_work_but_not_finalized_receipt_replay(recording_runtime_url):
    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        plan = past_plan(client)
        approved = reviewed(client, draft_for(plan))
        created = client.post("/recorded-work", json=approved)
        assert created.status_code == 201, created.text
        saved = created.json()
        current = client.get("/scheduled-sessions/" + plan["id"]).json()
        assert current == {**plan, "revision": 2}
        stale_operation = {**approved, "operation_id": str(uuid4())}
        stale = client.post("/recorded-work", json=stale_operation)
        assert stale.status_code == 409, stale.text
        assert stale.json()["code"] in {"revision_stale", "recording_preview_stale"}
        assert client.get("/operations/recorded-work:" + stale_operation["operation_id"]).status_code == 404
        # A finalized operation uses its immutable receipt, not its now-outdated preview/revision.
        assert client.post("/recorded-work", json=approved).json() == saved
        changed = client.post("/recorded-work", json={**approved, "consent_token": "0" * 64})
        assert changed.status_code == 409
        assert changed.json()["code"] == "operation_payload_mismatch"
        assert [row["id"] for row in work_rows(client)] == [saved["id"]]
        fresh = reviewed(client, draft_for(current))
        refused = client.post("/recorded-work", json=fresh)
        assert refused.status_code == 409
        assert refused.json()["code"] == "recording_overlap_unacknowledged"
        assert [row["id"] for row in work_rows(client)] == [saved["id"]]
        assert client.get("/scheduled-sessions/" + plan["id"]).json() == current
        assert client.get("/operations/recorded-work:" + fresh["operation_id"]).status_code == 404
        accepted = client.post("/recorded-work", json={**fresh, "acknowledge_existing_work": True})
        assert accepted.status_code == 201, accepted.text
        assert len(work_rows(client)) == 2
        assert (
            client.post("/recorded-work", json={**fresh, "acknowledge_existing_work": True}).json() == accepted.json()
        )


def test_daemon_legacy_manual_recording_keeps_optional_receipt_compatibility(client):
    plan = past_plan(client)
    draft = draft_for(plan, linked=False)
    first = client.post("/recorded-work", json=draft)
    second = client.post("/recorded-work", json=draft)
    assert first.status_code == second.status_code == 201
    assert first.json()["id"] != second.json()["id"]
    assert second.json()["warnings"][0]["record_ids"] == [first.json()["id"]]
    assert len(work_rows(client)) == 2
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan


def test_manual_and_reviewed_stop_share_consent_and_preserve_both_receipts(recording_client, clock):
    client = recording_client
    task, plan = task_plan(client)
    timer = post(client, "/timers", task_id=task["id"])["timer"]
    clock.instant = clock(2025, 1, 1, 10, 10, tzinfo=clock.instant.tzinfo)
    timer = prepare(client, timer)["timer"]
    selection = select_plan(client, plan)
    stop_approval = preview(client, timer, **selection)
    manual_draft = {
        "task_id": task["id"],
        "start_time": "2025-01-01T10:02:37.123456Z",
        "end_time": "2025-01-01T10:05:43.654321Z",
        "notes": "Concurrent manual interval",
    }
    manual_request = reviewed(client, manual_draft)
    saved = client.post("/recorded-work", json=manual_request)
    assert saved.status_code == 201, saved.text
    manual = saved.json()
    assert manual["scheduled_session_id"] is None
    assert rejected_commit(client, timer, stop_approval, "actual", **selection) == "stop_preview_stale"
    assert client.get("/timers/" + timer["id"]).json()["state"] == "paused"
    fresh_manual = {**reviewed(client, manual_draft), "acknowledge_existing_work": True}
    latest = preview(client, timer, **selection)
    assert [row["id"] for row in latest["manifest"]["matching_work"]] == [manual["id"]]
    result = commit(client, timer, latest, **selection)
    assert client.get("/operations/" + result["operation_id"]).json()["result"] == result
    assert commit(client, timer, latest, operation_id=result["operation_id"], **selection) == result
    assert client.post("/recorded-work", json=manual_request).json() == manual
    assert client.get("/operations/recorded-work:" + manual_request["operation_id"]).json()["result"] == manual
    refused = client.post("/recorded-work", json=fresh_manual)
    assert refused.status_code == 409, refused.text
    assert refused.json()["code"] == "recording_preview_stale"
    assert client.get("/operations/recorded-work:" + fresh_manual["operation_id"]).status_code == 404
    work = client.get("/recorded-work/" + result["recorded_work_ids"][0]).json()
    assert work["start_time"] == "2025-01-01T10:00:00Z"
    assert work["end_time"] == "2025-01-01T10:10:00Z"
    assert work["scheduled_session_id"] is None
    assert client.get("/recorded-work/" + manual["id"]).json()["notes"] == manual["notes"]
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    rows = client.get("/agenda", params={"start": "2025-01-01T00:00:00Z", "end": "2025-01-02T00:00:00Z"}).json()[
        "items"
    ]
    assert sorted(row["id"] for row in rows if row["kind"] == "recorded_work") == sorted([manual["id"], work["id"]])


def test_concurrent_manual_and_reviewed_stop_share_one_context_order(recording_runtime_url, clock):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        task, plan = task_plan(client)
        timer = post(client, "/timers", task_id=task["id"])["timer"]
        clock.instant = clock(2025, 1, 1, 10, 10, tzinfo=clock.instant.tzinfo)
        timer = prepare(client, timer)["timer"]
        approval = preview(client, timer)
        stop_body = {
            "operation_id": "racing-reviewed-stop",
            "expected_revision": timer["revision"],
            "review_id": timer["stop_review"]["id"],
            "consent_token": approval["consent_token"],
            "policy": "actual",
        }
        manual_body = reviewed(
            client,
            {
                "task_id": task["id"],
                "start_time": "2025-01-01T10:02:37.123456Z",
                "end_time": "2025-01-01T10:05:43.654321Z",
            },
        )
        gate = Barrier(2, timeout=10)

        def save(path, body):
            gate.wait()
            return client.post(path, json=body)

        with ThreadPoolExecutor(max_workers=2) as pool:
            stopping = pool.submit(save, f"/timers/{timer['id']}/stop-commit", stop_body)
            recording = pool.submit(save, "/recorded-work", manual_body)
            stopped, recorded = stopping.result(), recording.result()
        if stopped.status_code == 200:
            assert recorded.status_code == 409, recorded.text
            assert recorded.json()["code"] == "recording_preview_stale"
            saved_ids = stopped.json()["recorded_work_ids"]
            assert client.get("/operations/" + stop_body["operation_id"]).json()["result"] == stopped.json()
            assert client.get("/operations/recorded-work:" + manual_body["operation_id"]).status_code == 404
            assert client.get("/timers").json()["timers"] == []
        else:
            assert stopped.status_code == 409, stopped.text
            assert stopped.json()["code"] == "stop_preview_stale"
            assert recorded.status_code == 201, recorded.text
            saved_ids = [recorded.json()["id"]]
            assert (
                client.get("/operations/recorded-work:" + manual_body["operation_id"]).json()["result"]
                == recorded.json()
            )
            assert client.get("/operations/" + stop_body["operation_id"]).status_code == 404
            assert client.get("/timers/" + timer["id"]).json()["state"] == "paused"
        assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
        rows = client.get("/agenda", params={"start": "2025-01-01T00:00:00Z", "end": "2025-01-02T00:00:00Z"}).json()[
            "items"
        ]
        assert [row["id"] for row in rows if row["kind"] == "recorded_work"] == saved_ids
