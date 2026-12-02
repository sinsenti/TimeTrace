"""Reviewed Stop uses the existing HTTP contract on SQLite and real PostgreSQL."""

import pytest
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_hosted_native_plans import planning as planning
from test_postgres_spike import pg_engine as pg_engine
from test_stop_review_67 import clock as clock
from test_stop_review_67 import commit, post, prepare, preview, task_plan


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
