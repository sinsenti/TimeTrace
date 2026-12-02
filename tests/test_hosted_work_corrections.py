"""Saved-work corrections through the public SQLite/PostgreSQL HTTP boundary."""

import pytest
from test_hosted_manual_recording import draft_for, past_plan, reviewed
from test_hosted_manual_recording import recording_client as recording_client
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine
from test_stop_review_67 import clock as clock


@pytest.fixture
def recording_runtime_url(plan_runtime_url, pg_engine):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(
            f"GRANT INSERT ON {schema}.session, {schema}.work_correction TO {plan_runtime_url.username}"
        )
    return plan_runtime_url


@pytest.fixture(autouse=True)
def correction_secret(monkeypatch):
    monkeypatch.setenv("TIMETRACE_HOSTED_CORRECTION_SECRET", "synthetic-correction-secret-147-only")


def test_saved_start_correction_preserves_identity_end_and_plan(recording_client):
    client = recording_client
    plan = past_plan(client)
    saved = client.post("/recorded-work", json=reviewed(client, draft_for(plan))).json()
    enabled = client.post("/timers/correction-initialize", json={"operation_id": "enable-147"})
    assert enabled.status_code == 200, enabled.text
    path = "/recorded-work/" + saved["id"]
    preview = client.post(
        path + "/correction-preview",
        json={
            "target": {"kind": "saved", "work_id": saved["id"], "expected_revision": saved["revision"]},
            "change": {"kind": "step_start", "credited_delta_seconds": -300},
        },
    )
    assert preview.status_code == 200, preview.text
    body = {"operation_id": "correct-147", "preview": preview.json()}
    response = client.post(path + "/correction", json=body)
    assert response.status_code == 200, response.text
    current = client.get(path).json()
    assert current["id"] == saved["id"]
    assert current["start_time"] == "2025-01-02T09:04:37.123456Z"
    assert current["end_time"] == saved["end_time"]
    assert current["revision"] == saved["revision"] + 1
    assert current["scheduled_session_id"] == plan["id"]
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == {**plan, "revision": 2}
    assert client.get("/operations/correct-147").json()["result"] == response.json()
    assert client.post(path + "/correction", json=body).json() == response.json()
    stale = client.post(path + "/correction", json={**body, "operation_id": "stale-147"})
    assert stale.status_code == 409, stale.text
    assert client.get(path).json() == current


def test_explicit_association_review_rejects_stale_and_preserves_interval(recording_client):
    client = recording_client
    plan = past_plan(client)
    saved = client.post("/recorded-work", json=reviewed(client, draft_for(plan, linked=False))).json()
    path = "/recorded-work/" + saved["id"]
    saved = client.get(path).json()
    assert client.post("/timers/correction-initialize", json={"operation_id": "enable-association"}).status_code == 200
    request = {
        "expected_revision": saved["revision"],
        "scheduled_session_id": plan["id"],
        "expected_plan_revision": plan["revision"],
    }
    preview = client.post(path + "/association-preview", json=request)
    assert preview.status_code == 200, preview.text
    body = {"operation_id": "attach-147", "preview": preview.json()}
    attached = client.post(path + "/association", json=body)
    assert attached.status_code == 200, attached.text
    assert attached.json()["associated_work_id"] == saved["id"]
    associated = client.get(path).json()
    assert associated == {
        **saved,
        "revision": 2,
        "scheduled_session_id": plan["id"],
        "correction_lineage": associated["correction_lineage"],
    }
    assert client.get(path).json() == associated
    assert client.get("/operations/attach-147").json()["result"] == attached.json()
    assert client.post(path + "/association", json=body).json() == attached.json()
    assert client.post(path + "/association", json={**body, "operation_id": "stale-attach"}).status_code == 409
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == {**plan, "revision": 2}
    detach = client.post(path + "/association-preview", json={"expected_revision": 2, "scheduled_session_id": None})
    assert detach.status_code == 200, detach.text
    detached = client.post(path + "/association", json={"operation_id": "detach-147", "preview": detach.json()})
    assert detached.status_code == 200, detached.text
    assert detached.json()["associated_work_id"] == saved["id"]
    detached_row = client.get(path).json()
    assert detached_row["revision"] == 3
    assert detached_row["scheduled_session_id"] is None
    assert detached_row["start_time"] == saved["start_time"]
    assert detached_row["end_time"] == saved["end_time"]
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == {**plan, "revision": 3}


@pytest.mark.parametrize(
    "change, intervals",
    [
        (
            {
                "kind": "set_start",
                "start_utc": "2025-01-02T09:10:17.123456Z",
                "timezone": "UTC",
                "local_datetime": "2025-01-02T09:10:17.123456",
                "offset_seconds": 0,
            },
            [("2025-01-02T09:10:17.123456Z", "2025-01-02T10:02:43.654321Z")],
        ),
        (
            {
                "kind": "exclude",
                "start_utc": "2025-01-02T09:10:00Z",
                "end_utc": "2025-01-02T09:15:00Z",
                "timezone": "UTC",
                "start_local_datetime": "2025-01-02T09:10:00",
                "end_local_datetime": "2025-01-02T09:15:00",
                "start_offset_seconds": 0,
                "end_offset_seconds": 0,
            },
            [
                ("2025-01-02T08:59:37.123456Z", "2025-01-02T09:10:00Z"),
                ("2025-01-02T09:15:00Z", "2025-01-02T10:02:43.654321Z"),
            ],
        ),
    ],
)
def test_exact_start_and_exclusion_keep_original_identity_and_history(recording_client, change, intervals):
    client = recording_client
    plan = past_plan(client)
    work = client.post("/recorded-work", json=reviewed(client, draft_for(plan))).json()
    assert client.post("/timers/correction-initialize", json={"operation_id": "enable"}).status_code == 200
    path = "/recorded-work/" + work["id"]
    preview = client.post(
        path + "/correction-preview",
        json={"target": {"kind": "saved", "work_id": work["id"], "expected_revision": 1}, "change": change},
    )
    assert preview.status_code == 200, preview.text
    result = client.post(path + "/correction", json={"operation_id": "exact-correction", "preview": preview.json()})
    assert result.status_code == 200, result.text
    ids = result.json()["correction"]["changed_work_ids"] + result.json()["correction"]["created_work_ids"]
    assert ids[0] == work["id"]
    rows = [client.get("/recorded-work/" + identity).json() for identity in ids]
    assert [(row["start_time"], row["end_time"]) for row in rows] == intervals
    assert all(row["scheduled_session_id"] == plan["id"] and row["notes"] == work["notes"] for row in rows)
    assert all(row["correction_lineage"]["rating_source_work_id"] == work["id"] for row in rows)
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == {**plan, "revision": 2}


def test_association_invalid_task_tamper_and_changed_plan_are_zero_write_refusals(recording_client):
    client = recording_client
    plan, other = past_plan(client), past_plan(client)
    work = client.post("/recorded-work", json=reviewed(client, draft_for(plan, linked=False))).json()
    path = "/recorded-work/" + work["id"]
    assert client.post("/timers/correction-initialize", json={"operation_id": "enable"}).status_code == 200
    refused = client.post(
        path + "/association-preview",
        json={"expected_revision": 1, "scheduled_session_id": other["id"], "expected_plan_revision": 1},
    )
    assert refused.status_code == 409 and refused.json()["code"] == "association_task_conflict"
    preview = client.post(
        path + "/association-preview",
        json={"expected_revision": 1, "scheduled_session_id": plan["id"], "expected_plan_revision": 1},
    ).json()
    tampered = {**preview, "request": {**preview["request"], "scheduled_session_id": other["id"]}}
    assert client.post(path + "/association", json={"operation_id": "tamper", "preview": tampered}).status_code == 409
    assert (
        client.put(
            "/scheduled-sessions/" + plan["id"],
            json={"expected_revision": 1, "start_time": "2025-01-02T11:00:00Z", "end_time": "2025-01-02T12:00:00Z"},
        ).status_code
        == 200
    )
    assert client.post(path + "/association", json={"operation_id": "stale", "preview": preview}).status_code == 409
    assert client.get(path).json()["revision"] == 1
    assert client.get(path).json()["scheduled_session_id"] is None
    assert client.get("/operations/stale").status_code == 404


def test_hosted_signing_configuration_fails_closed_and_default_app_keeps_writers_absent(
    recording_runtime_url, monkeypatch
):
    from fastapi.testclient import TestClient

    from timetrace.hosted import create_hosted_app

    monkeypatch.delenv("TIMETRACE_HOSTED_CORRECTION_SECRET")
    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        refused = client.post("/timers/correction-initialize", json={"operation_id": "no-secret"})
        assert refused.status_code == 409 and refused.json()["code"] == "correction_signing_unavailable"
        assert client.get("/operations/no-secret").status_code == 404
    with TestClient(create_hosted_app(recording_runtime_url)) as client:
        for path in (
            "/timers/correction-initialize",
            "/recorded-work/work/correction-preview",
            "/recorded-work/work/correction",
            "/recorded-work/work/association-preview",
            "/recorded-work/work/association",
        ):
            assert client.post(path, json={}).status_code in {404, 405}


def test_hosted_association_receipt_failure_rolls_back_work_and_plan(recording_runtime_url, pg_engine):
    from fastapi.testclient import TestClient

    from timetrace.hosted import create_hosted_app

    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        plan = past_plan(client)
        work = client.post("/recorded-work", json=reviewed(client, draft_for(plan, linked=False))).json()
        path = "/recorded-work/" + work["id"]
        before = client.get(path).json()
        preview = client.post(
            path + "/association-preview",
            json={"expected_revision": 1, "scheduled_session_id": plan["id"], "expected_plan_revision": 1},
        ).json()
        schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"REVOKE INSERT ON {schema}.mutation_operation FROM {recording_runtime_url.username}")
        result = client.post(path + "/association", json={"operation_id": "failed-receipt", "preview": preview})
        assert result.status_code == 409, result.text
        assert result.json()["code"] == "reconciliation_required"
        assert client.get(path).json() == before
        assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
        assert client.get("/operations/failed-receipt").status_code == 404


def test_concurrent_correction_and_association_accept_one_exact_revision(recording_runtime_url):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from fastapi.testclient import TestClient

    from timetrace.hosted import create_hosted_app

    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        plan = past_plan(client)
        work = client.post("/recorded-work", json=reviewed(client, draft_for(plan, linked=False))).json()
        path = "/recorded-work/" + work["id"]
        assert client.post("/timers/correction-initialize", json={"operation_id": "enable"}).status_code == 200
        correction = client.post(
            path + "/correction-preview",
            json={
                "target": {"kind": "saved", "work_id": work["id"], "expected_revision": 1},
                "change": {"kind": "step_start", "credited_delta_seconds": -300},
            },
        ).json()
        association = client.post(
            path + "/association-preview",
            json={"expected_revision": 1, "scheduled_session_id": plan["id"], "expected_plan_revision": 1},
        ).json()
        gate = Barrier(2, timeout=10)

        def apply(action, preview):
            gate.wait()
            return client.post(path + "/" + action, json={"operation_id": action, "preview": preview})

        with ThreadPoolExecutor(max_workers=2) as pool:
            correcting = pool.submit(apply, "correction", correction)
            attaching = pool.submit(apply, "association", association)
            corrected, attached = correcting.result(), attaching.result()
        assert sorted([corrected.status_code, attached.status_code]) == [200, 409]
        current = client.get(path).json()
        assert current["revision"] == 2 and current["end_time"] == work["end_time"]
        if corrected.status_code == 200:
            assert current["start_time"] == "2025-01-02T09:04:37.123456Z"
            assert current["scheduled_session_id"] is None
            assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
        else:
            assert current["start_time"] == work["start_time"]
            assert current["scheduled_session_id"] == plan["id"]
            assert client.get("/scheduled-sessions/" + plan["id"]).json() == {**plan, "revision": 2}
        for action, response in [("correction", corrected), ("association", attached)]:
            receipt = client.get("/operations/" + action)
            assert receipt.status_code == (200 if response.status_code == 200 else 404)
            if response.status_code == 200:
                assert receipt.json()["result"] == response.json()


def test_corrected_work_invalidates_prepared_manual_recording_consent(recording_client):
    client = recording_client
    plan = past_plan(client)
    draft = draft_for(plan, linked=False)
    first = client.post("/recorded-work", json=reviewed(client, draft)).json()
    stale_manual = {**reviewed(client, draft), "acknowledge_existing_work": True}
    assert client.post("/timers/correction-initialize", json={"operation_id": "enable"}).status_code == 200
    path = "/recorded-work/" + first["id"]
    approval = client.post(
        path + "/correction-preview",
        json={
            "target": {"kind": "saved", "work_id": first["id"], "expected_revision": 1},
            "change": {"kind": "step_start", "credited_delta_seconds": -300},
        },
    ).json()
    corrected = client.post(path + "/correction", json={"operation_id": "correct", "preview": approval})
    assert corrected.status_code == 200, corrected.text
    refused = client.post("/recorded-work", json=stale_manual)
    assert refused.status_code == 409 and refused.json()["code"] == "recording_preview_stale"
    assert client.get("/operations/recorded-work:" + stale_manual["operation_id"]).status_code == 404
    assert client.get("/operations/correct").json()["result"] == corrected.json()
    assert client.get(path).json()["revision"] == 2
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan


def test_corrected_matching_work_invalidates_reviewed_stop_consent(recording_client, clock):
    from test_stop_review_67 import post, prepare, preview, rejected_commit, select_plan, task_plan

    client = recording_client
    assert client.post("/timers/correction-initialize", json={"operation_id": "enable"}).status_code == 200
    task, plan = task_plan(client)
    timer = post(client, "/timers", task_id=task["id"])["timer"]
    draft = {"task_id": task["id"], "start_time": "2025-01-01T10:02:00Z", "end_time": "2025-01-01T10:05:00Z"}
    manual_request = reviewed(client, draft)
    work = client.post("/recorded-work", json=manual_request).json()
    clock.instant = clock(2025, 1, 1, 10, 10, tzinfo=clock.instant.tzinfo)
    timer = prepare(client, timer)["timer"]
    selection = select_plan(client, plan)
    stop = preview(client, timer, **selection)
    path = "/recorded-work/" + work["id"]
    correction = client.post(
        path + "/correction-preview",
        json={
            "target": {"kind": "saved", "work_id": work["id"], "expected_revision": 1},
            "change": {"kind": "step_start", "credited_delta_seconds": 300},
        },
    )
    assert correction.status_code == 200, correction.text
    response = client.post(path + "/correction", json={"operation_id": "correct", "preview": correction.json()})
    assert response.status_code == 200, response.text
    assert rejected_commit(client, timer, stop, "actual", **selection) == "stop_preview_stale"
    assert client.get("/timers/" + timer["id"]).json()["state"] == "paused"
    assert client.post("/recorded-work", json=manual_request).json() == work
    assert client.get(path).json()["start_time"] == "2025-01-01T09:57:00Z"
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
