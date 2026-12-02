"""Public hosted work routes refuse unresolved file-era receipts before any write.

The disposable storage boundary injects an imported receipt and checks exact preservation;
requests and receipt readback use the real HTTP app and restricted PostgreSQL runtime role.
"""

import json
from copy import deepcopy
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select, text
from test_hosted_manual_recording import draft_for, past_plan, reviewed
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_hosted_work_corrections import correction_secret as correction_secret
from test_hosted_work_corrections import recording_runtime_url as recording_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import MutationOperation, ScheduledSession, WorkCorrection
from timetrace.db.models import Session as Work
from timetrace.hosted import create_hosted_app


def stored_work_snapshot(engine):
    with Session(engine) as db:
        return {
            "state": db.execute(text("SELECT state FROM hosted_timer_state WHERE id = 1")).scalar_one(),
            **{
                model.__tablename__: [row.model_dump() for row in db.exec(select(model).order_by(model.id)).all()]
                for model in (MutationOperation, ScheduledSession, Work, WorkCorrection)
            },
        }


@pytest.fixture
def unresolved_work_context(recording_runtime_url, pg_engine):
    with TestClient(create_hosted_app(recording_runtime_url, workspace_ui=True)) as client:
        plan = past_plan(client)
        manual_request = reviewed(client, draft_for(plan, linked=False))
        saved = client.post("/recorded-work", json=manual_request)
        assert saved.status_code == 201, saved.text
        work = saved.json()
        path = "/recorded-work/" + work["id"]
        initialized = client.post("/timers/correction-initialize", json={"operation_id": "initialize-before-import"})
        assert initialized.status_code == 200, initialized.text
        association_request = {
            "expected_revision": work["revision"],
            "scheduled_session_id": plan["id"],
            "expected_plan_revision": plan["revision"],
        }
        association = client.post(path + "/association-preview", json=association_request)
        assert association.status_code == 200, association.text
        correction = client.post(
            path + "/correction-preview",
            json={
                "target": {"kind": "saved", "work_id": work["id"], "expected_revision": work["revision"]},
                "change": {"kind": "step_start", "credited_delta_seconds": -300},
            },
        )
        assert correction.status_code == 200, correction.text
        with Session(pg_engine) as db:
            state = db.execute(text("SELECT state FROM hosted_timer_state WHERE id = 1")).scalar_one()
            assert state["pending_operation"] is None
            after = deepcopy(state)
            after["revision"] += 1
            retained = MutationOperation(
                id="retained-file-era-147",
                payload_hash="0" * 64,
                before_revision=state["revision"],
                after_revision=after["revision"],
                cutoff=datetime.now(UTC).isoformat(),
                after_state_json=json.dumps(after),
                result_json=json.dumps({"operation_id": "retained-file-era-147", "timer": None}),
                file_finalized=False,
            )
            db.add(retained)
            db.commit()
        yield client, path, association_request, association.json(), correction.json(), manual_request, work


@pytest.mark.parametrize("action", ["association-preview", "association", "correction-initialize", "correction"])
def test_hosted_work_refuses_unfinished_import_without_mutation_or_finalization(
    unresolved_work_context, pg_engine, action
):
    client, path, request, association, correction, _, _ = unresolved_work_context
    before = stored_work_snapshot(pg_engine)
    if action == "association-preview":
        url, body = path + "/association-preview", request
    elif action == "correction-initialize":
        url, body = "/timers/correction-initialize", {"operation_id": "blocked-147"}
    else:
        url = path + "/" + action
        body = {"operation_id": "blocked-147", "preview": association if action == "association" else correction}
    refused = client.post(url, json=body)
    assert refused.status_code == 409, refused.text
    assert refused.json()["code"] == "reconciliation_required"
    assert stored_work_snapshot(pg_engine) == before
    assert client.get(path).status_code == 200
    assert client.get("/operations/blocked-147").status_code == 404
    assert stored_work_snapshot(pg_engine) == before


def test_hosted_operation_lookup_inspects_unfinished_import_without_replay(unresolved_work_context, pg_engine):
    client, _, _, _, _, manual_request, work = unresolved_work_context
    before = stored_work_snapshot(pg_engine)
    pending = client.get("/operations/retained-file-era-147")
    assert pending.status_code == 200, pending.text
    assert pending.json() == {
        "operation_id": "retained-file-era-147",
        "status": "pending_reconciliation",
        "result": None,
    }
    finalized = client.get("/operations/recorded-work:" + manual_request["operation_id"])
    assert finalized.status_code == 200, finalized.text
    assert finalized.json()["status"] == "finalized"
    assert finalized.json()["result"] == work
    assert client.get("/operations/missing-147").status_code == 404
    assert stored_work_snapshot(pg_engine) == before
