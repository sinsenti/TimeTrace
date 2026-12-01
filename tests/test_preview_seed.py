from datetime import date
from zoneinfo import ZoneInfo

import pytest

from timetrace.preview_seed import seed_disposable_postgres, seed_full_reference


def test_full_reference_populates_core_workspaces(client):
    day = date(2026, 6, 14)

    def api(path, payload=None, method=None):
        response = client.request(method or ("POST" if payload is not None else "GET"), path, json=payload)
        assert response.is_success, f"{path}: {response.text}"
        return response.json()

    seed_full_reference(api, day, ZoneInfo("UTC"), date(2026, 6, 15))
    assert len(api("/api/tasks?status=all&limit=10")) == 4
    assert len(api("/goals")["goals"]) == 3
    assert len(api("/habits")) == 2
    assert api("/revision/day-summary?date_str=2026-06-14")["day_review"]["rating"] == 3
    assert len(api("/rating-definitions?target_type=day")) == 1
    assert api("/all-day-events?start=2026-06-16&end=2026-06-18")[0]["title"] == "Fictional coastal survey"
    assert {timer["state"] for timer in api("/timers")["timers"]} == {"running", "paused"}
    dashboard = next(item for item in api("/api/dashboards") if item["name"] == "Fictional field guide")
    assert api(f"/api/dashboards/{dashboard['id']}")["widgets"][0]["title"] == "Elapsed work this week"
    report = api(
        "/analytics/query",
        {
            "query": {
                "source": "recorded_work",
                "measure": "elapsed_recorded_time",
                "date_range": {
                    "preset": "custom",
                    "start_date": "2026-05-30",
                    "end_date": "2026-06-16",
                },
            },
        },
    )
    assert report["meta"]["cohort_count"] == 17  # Legacy history is not recorded work.
    assert report["meta"]["physical_cohort_seconds"] == 725 * 60


def test_postgres_seed_refuses_non_disposable_targets():
    with pytest.raises(ValueError, match="dedicated loopback Docker database"):
        seed_disposable_postgres(
            "postgresql+psycopg://user:example@postgres.example:5432/production", date(2026, 6, 14), ZoneInfo("UTC")
        )
