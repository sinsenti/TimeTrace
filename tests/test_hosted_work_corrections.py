"""Saved-work corrections through the public SQLite/PostgreSQL HTTP boundary."""

import pytest
from fastapi.testclient import TestClient
from test_hosted_manual_recording import draft_for, past_plan, reviewed
from test_hosted_manual_recording import recording_client as recording_client
from test_hosted_manual_recording import recording_runtime_url as recording_runtime_url
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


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
    preview = client.post(path + "/correction-preview", json={
        "target": {"kind": "saved", "work_id": saved["id"], "expected_revision": saved["revision"]},
        "change": {"kind": "step_start", "credited_delta_seconds": -300},
    })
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
