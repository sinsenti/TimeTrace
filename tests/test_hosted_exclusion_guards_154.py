"""#154: normal public denial requests on a healthy synthetic PostgreSQL workspace.

These characterize existing exclusions; SQL dashboard dispatch belongs to #152,
Weekly Review to #153. No daemon lifespan or external provider is started.
"""

import pytest
from fastapi.testclient import TestClient
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.config import settings
from timetrace.hosted import create_hosted_app

SYNTHETIC_ID = "00000000-0000-7000-8000-000000000154"
DEFERRED_PREFIXES = ("/google-calendar", "/api/ai", "/analytics/sql", "/idle", "/timer")
# Representative correct-method requests, not a claim to exercise every local handler.
DENIED_REQUESTS = [
    ("GET", "/google-calendar/status", None),
    ("GET", "/google-calendar/events?start=2090-05-04T00:00:00Z&end=2090-05-05T00:00:00Z", None),
    ("GET", "/google-calendar/actions", None),
    ("GET", "/google-calendar/oauth/callback?state=synthetic&code=synthetic", None),
    ("POST", "/google-calendar/connection", {}),
    ("POST", "/google-calendar/connection/complete", {"state": "synthetic", "code": "synthetic"}),
    ("PUT", "/google-calendar/selection", {"source_ids": []}),
    ("POST", "/google-calendar/sync", {}),
    ("POST", "/google-calendar/roles/plans/preview", {"source_id": "synthetic"}),
    ("GET", "/google-calendar/publications", None),
    ("GET", "/google-calendar/recurring-plans", None),
    ("GET", "/google-calendar/work-proposals", None),
    ("PUT", "/google-calendar/work-review/start", {"start_time": "2090-05-04T00:00:00Z"}),
    ("GET", "/api/ai/status", None),
    ("GET", "/api/ai/providers/catalog", None),
    ("GET", "/api/ai/providers", None),
    ("POST", "/api/ai/providers/test", {"config_id": SYNTHETIC_ID}),
    ("GET", "/api/ai/settings", None),
    ("PUT", "/api/ai/settings", {"custom_instructions": "Synthetic instruction"}),
    ("GET", "/api/ai/conversations", None),
    ("POST", "/api/ai/conversations", {"title": "Synthetic excluded conversation"}),
    ("POST", f"/api/ai/conversations/{SYNTHETIC_ID}/messages", {"text": "Synthetic note", "stream": False}),
    ("POST", f"/api/ai/conversations/{SYNTHETIC_ID}/messages", {"text": "Synthetic note", "stream": True}),
    ("POST", f"/api/ai/instruction-proposals/{SYNTHETIC_ID}/accept", {"instruction": "Synthetic instruction"}),
    ("GET", "/api/ai/drafts/overlay", None),
    ("POST", f"/api/ai/drafts/batches/{SYNTHETIC_ID}/accept", {}),
    ("POST", f"/api/ai/drafts/batches/{SYNTHETIC_ID}/undo", {}),
    ("POST", f"/api/ai/drafts/batches/{SYNTHETIC_ID}/reapply", {}),
    ("POST", "/api/ai/quick-add/classify", {"text": "Synthetic task"}),
    ("GET", "/api/ai/insights/weekly-review/current", None),
    ("POST", "/analytics/sql", {"sql": "SELECT 1"}),
    ("GET", "/analytics/sql/schema", None),
    ("POST", "/idle/toggle", {"enabled": True}),
    ("POST", "/idle/resolve", {"option": "skip"}),
    ("GET", "/timer/status", None),
    ("POST", "/timer/start", {"notes": "Synthetic timer"}),
    ("POST", "/timer/split", {"new_tags": "#synthetic"}),
    ("POST", "/timer/stop", {}),
    ("POST", f"/timer-notifications/{SYNTHETIC_ID}/claim", {"operation_id": "synthetic", "channel": "native"}),
    ("POST", f"/timer-notifications/{SYNTHETIC_ID}/result", {"claim_token": "synthetic", "outcome": "accepted"}),
]


def public_snapshot(client):
    snapshot = {}
    for path in (
        "/api/tasks?status=all",
        "/api/workspace/preferences",
        "/timers",
        "/agenda?start=2090-05-04T00:00:00Z&end=2090-05-05T00:00:00Z",
    ):
        response = client.get(path)
        assert response.status_code == 200, response.text
        # Observation timestamps advance on reads; compare all persisted/public state.
        snapshot[path] = (
            {key: value for key, value in response.json().items() if key not in {"observed_at", "measurement_at"}}
            if isinstance(response.json(), dict)
            else response.json()
        )
    return snapshot


@pytest.mark.parametrize("local_sql_opt_in", [False, True], ids=["sql-off", "local-sql-opt-in"])
def test_deferred_routes_absent_while_native_workspace_remains_live(plan_runtime_url, monkeypatch, local_sql_opt_in):
    monkeypatch.setattr(settings, "sql_widgets_enabled", local_sql_opt_in)
    hosted = create_hosted_app(plan_runtime_url, workspace_ui=True)
    with TestClient(hosted) as client:
        assert client.get("/health").json() == {"status": "ok"}
        assert client.get("/api/workspace/capabilities").json() == {
            "preferences": True,
            "google": False,
            "assistant": False,
            "sql": False,
            "daemon": False,
        }
        # Public generated API contract includes dynamic paths not sent below.
        # Runtime denial requests remain necessary (schema-hidden routes are not listed).
        paths = set(hosted.openapi()["paths"])
        assert not {
            path
            for path in paths
            if any(path == prefix or path.startswith(prefix + "/") for prefix in DEFERRED_PREFIXES)
        }
        assert not {
            path for path in paths if path.endswith(("/claim", "/result")) and path.startswith("/timer-notifications/")
        }
        # An empty/misconfigured/auth-denied app must not make the negatives pass.
        task = client.post("/api/tasks", json={"title": "Synthetic supported native task"})
        assert task.status_code == 201, task.text
        task_id = task.json()["id"]
        assert client.get(f"/api/tasks/{task_id}").json()["title"] == "Synthetic supported native task"
        plan = client.post(
            "/scheduled-sessions",
            json={
                "task_id": task_id,
                "title": "Synthetic supported plan",
                "start_time": "2090-05-04T09:00:00Z",
                "end_time": "2090-05-04T10:00:00Z",
            },
        )
        assert plan.status_code == 201, plan.text
        assert client.get(f"/scheduled-sessions/{plan.json()['id']}").json() == plan.json()
        before = public_snapshot(client)
        for method, path, body in DENIED_REQUESTS:
            response = client.request(method, path, json=body, follow_redirects=False)
            assert response.status_code == 404, (method, path, response.status_code, response.text)
            assert response.json() == {"detail": "Not Found"}, (method, path, response.text)
            assert response.headers["cache-control"] == "no-store"
            assert "location" not in response.headers
        assert public_snapshot(client) == before
        assert client.get(f"/scheduled-sessions/{plan.json()['id']}").json() == plan.json()
        for path in ("/timer-focus/defaults", "/goals", "/timer-notifications"):
            response = client.get(path)
            assert response.status_code == 200, (path, response.text)
        capability = client.get("/timer-notifications/capability")
        assert capability.status_code == 200
        assert capability.json() == {
            "available": False,
            "sound_supported": False,
            "in_app_only": True,
            "reason": "Hosted notices are in-app only while this page is open. "
            "No automatic pauses or closed-page delivery.",
        }
        report = client.post(
            "/analytics/query",
            json={
                "timezone": "UTC",
                "query": {
                    "source": "recorded_work",
                    "measure": "elapsed_recorded_time",
                    "date_range": {"preset": "custom", "start_date": "2090-05-04", "end_date": "2090-05-04"},
                },
            },
        )
        assert report.status_code == 200, report.text
        assert report.json()["meta"]["cohort_count"] == 0
        assert report.json()["total"] == 0
