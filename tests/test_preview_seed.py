import os
import subprocess
import sys
from collections import Counter
from datetime import UTC, date, datetime, time, timedelta
from itertools import combinations
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.hosted import create_hosted_app
from timetrace.preview_seed import _seed_postgres, seed_disposable_postgres, seed_full_reference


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
    boards = api("/api/dashboards")
    assert [item["name"] for item in boards] == [
        "Overview",
        "Focus & Activity",
        "Planning & Estimates",
        "Habits & Reviews",
        "Fictional field guide",
    ]
    assert api(f"/api/dashboards/{boards[-1]['id']}")["widgets"][0]["title"] == "Elapsed work in the last 7 days"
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


def test_disposable_postgres_fixture_keeps_starters_and_field_guide(pg_engine):
    day = datetime.now(UTC).date() - timedelta(days=1)
    migrate_hosted(pg_engine.url)
    seeded = run_preview_seed(pg_engine, day, ZoneInfo("UTC"))
    assert seeded.returncode == 0, seeded.stderr
    assert "Seeded 3 fictional tasks and 18 history entries" in seeded.stdout
    with pytest.raises(ValueError, match="fresh hosted schema"):
        _seed_postgres(pg_engine.url, day, ZoneInfo("UTC"))
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        boards = app.get("/api/dashboards").json()
        assert [row["name"] for row in boards] == [
            "Overview",
            "Focus & Activity",
            "Planning & Estimates",
            "Habits & Reviews",
            "Fictional field guide",
        ]
        for board in boards:
            data = app.post(f"/api/dashboards/{board['id']}/data", json={"timezone": "UTC"}).json()
            assert data["errors"] == {}
        assert len(app.get("/habits").json()) == 2


def run_preview_seed(pg_engine, day, tz, *flags):
    # The CLI forbids URL options; use libpq's test-only search_path for this disposable schema.
    url = pg_engine.url.difference_update_query(["options"])
    env = {
        **os.environ,
        "TIMETRACE_SPIKE_POSTGRES_URL": url.render_as_string(hide_password=False),
        "PGOPTIONS": pg_engine.url.query["options"],
    }
    return subprocess.run(
        [sys.executable, "-P", "-m", "timetrace.preview_seed", "--day", day.isoformat(), "--timezone", tz.key, *flags],
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )


def test_busy_command_populates_every_task_status_and_refuses_a_repeat(pg_engine):
    migrate_hosted(pg_engine.url)
    tz = ZoneInfo("America/Los_Angeles")
    day = datetime.now(tz).date() - timedelta(days=1)
    seeded = run_preview_seed(pg_engine, day, tz, "--busy")
    assert seeded.returncode == 0, seeded.stderr
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        tasks = app.get("/api/tasks?status=all&limit=100").raise_for_status().json()
        statuses = app.get("/api/tasks/statuses").raise_for_status().json()
        counts = Counter(task["status"] for task in tasks)
        assert set(counts) == {"To Do", "Ongoing", "Scheduled", "Done", "Backlog"}
        assert min(counts.values()) >= 8
        status_ids = {status["name"]: status["id"] for status in statuses}
        assert all(task["status_id"] == status_ids[task["status"]] for task in tasks)
        assert len({task["title"] for task in tasks}) == len(tasks)
        assert len({task["tags"] for task in tasks if task["tags"]}) >= 4
        assert len({task["priority"] for task in tasks}) >= 3
        assert sum(task["parent_id"] is not None for task in tasks) >= 3
        refused = run_preview_seed(pg_engine, day, tz, "--busy")
        assert refused.returncode == 2
        assert "freshly migrated disposable PostgreSQL" in refused.stderr
        assert app.get("/api/tasks?status=all&limit=100").raise_for_status().json() == tasks


def agenda(app, start, end, tz):
    return (
        app.get(
            "/agenda",
            params={
                "start": datetime.combine(start, time.min, tz).isoformat(),
                "end": datetime.combine(end, time.min, tz).isoformat(),
            },
        )
        .raise_for_status()
        .json()["items"]
    )


def test_busy_calendar_distinguishes_dense_recorded_work_from_upcoming_plans(pg_engine):
    migrate_hosted(pg_engine.url)
    tz = ZoneInfo("Pacific/Kiritimati")
    today = datetime.now(tz).date()
    day = today - timedelta(days=10)
    seeded = run_preview_seed(pg_engine, day, tz, "--busy")
    assert seeded.returncode == 0, seeded.stderr
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        history = agenda(app, day - timedelta(days=2), day + timedelta(days=1), tz)
        work = [row for row in history if row["kind"] == "recorded_work"]
        assert len({row["id"] for row in work}) == len(work)
        for offset in range(3):
            local_day = day - timedelta(days=offset)
            spans = sorted(
                (start, datetime.fromisoformat(row["end_time"]).astimezone(tz), row["task_id"])
                for row in work
                if (start := datetime.fromisoformat(row["start_time"]).astimezone(tz)).date() == local_day
            )
            assert spans and spans[0][0].time() == time(8)
            assert max(end for _, end, _ in spans).time() >= time(19, 30)
            assert all(end.date() == local_day for _, end, _ in spans)
            assert any(task is None for _, _, task in spans)
            durations = [(end - start).total_seconds() for start, end, _ in spans]
            assert min(durations) <= 40 * 60 and max(durations) >= 100 * 60
            overlaps = [
                left[2] == right[2]
                for left, right in combinations(spans, 2)
                if left[2] and right[2] and right[0] < left[1]
            ]
            assert True in overlaps and False in overlaps
            # Count occupied clock minutes independently of both row counts and summed duration.
            occupied = set()
            for start, end, _ in spans:
                occupied.update(range(start.hour * 60 + start.minute, end.hour * 60 + end.minute))
            assert len(occupied) >= 630
            assert len(occupied) * 60 < sum(durations)
        upcoming = agenda(app, today, today + timedelta(days=7), tz)
        assert all(row["kind"] == "scheduled_session" for row in upcoming)
        assert all(datetime.fromisoformat(row["start_time"]) > datetime.now(UTC) for row in upcoming)
        stored = [row for row in upcoming if not row["is_virtual"]]
        assert len(stored) >= 8
        tasks = app.get("/api/tasks?status=all&limit=100").raise_for_status().json()
        assert {task["id"] for task in tasks if task["status"] == "Scheduled"} <= {row["task_id"] for row in stored}
        assert {task["id"] for task in tasks if task["status"] == "Done"}.isdisjoint(row["task_id"] for row in upcoming)
        assert len({datetime.fromisoformat(row["start_time"]).astimezone(tz).date() for row in stored}) >= 3
        assert sum(row["is_virtual"] for row in upcoming) >= 3
        events = app.get("/all-day-events", params={"start": today, "end": today + timedelta(days=7)})
        assert any(
            event["start_date"] == (today + timedelta(days=1)).isoformat() for event in events.raise_for_status().json()
        )


def test_busy_fixture_populates_each_starter_dashboard(pg_engine):
    migrate_hosted(pg_engine.url)
    tz = ZoneInfo("America/Los_Angeles")
    day = datetime.now(tz).date() - timedelta(days=1)
    seeded = run_preview_seed(pg_engine, day, tz, "--busy")
    assert seeded.returncode == 0, seeded.stderr
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        boards = app.get("/api/dashboards").raise_for_status().json()
        assert [board["name"] for board in boards] == [
            "Overview",
            "Focus & Activity",
            "Planning & Estimates",
            "Habits & Reviews",
        ]
        results = {}
        for board in boards:
            data = app.post(f"/api/dashboards/{board['id']}/data", json={"timezone": tz.key}).raise_for_status().json()
            assert data["errors"] == {}
            assert len(data["results"]) == board["widget_count"] > 0
            results.update((widget["seed_key"], data["results"][widget["id"]]) for widget in data["widgets"])
        assert results["elapsed_today"]["total"] == 0
        assert results["elapsed_daily"]["total"] > 32
        assert results["unassigned_recorded"]["total"] == pytest.approx(105 / 60)
        comparison = results["ended_daily_comparison"]["rows"]
        assert any(row["value"] > 0 for row in comparison)
        assert any((row["comparison_value"] or 0) > 0 for row in comparison)
        assert len(results["elapsed_hour"]["rows"]) >= 5
        assert len(results["daily_tags"]["rows"]) >= 10
        assert results["recent_estimates"]["total"] > 0
        assert len(results["stored_estimation_buckets"]["rows"]) >= 2
        assert results["inside_schedule"]["total"] == 1
        assert results["outside_schedule"]["total"] > 0
        assert len(results["habit_week"]["rows"]) >= 2
        assert len({row["value"] for row in results["habit_name"]["rows"]}) >= 2
        assert len({row["value"] for row in results["day_rating"]["rows"]}) >= 3


def test_busy_command_refuses_a_schema_with_only_an_all_day_event(pg_engine):
    migrate_hosted(pg_engine.url)
    tz = ZoneInfo("UTC")
    today = datetime.now(tz).date()
    end = today + timedelta(days=1)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        event = (
            app.post(
                "/all-day-events",
                json={"title": "Fictional marker", "start_date": today.isoformat(), "end_date": end.isoformat()},
            )
            .raise_for_status()
            .json()
        )
        refused = run_preview_seed(pg_engine, today - timedelta(days=1), tz, "--busy")
        assert refused.returncode == 2
        assert app.get("/api/tasks?status=all&limit=100").raise_for_status().json() == []
        assert app.get("/habits").raise_for_status().json() == []
        assert agenda(app, today - timedelta(days=3), today + timedelta(days=7), tz) == []
        assert app.get("/all-day-events", params={"start": today, "end": end}).raise_for_status().json() == [event]


@pytest.mark.parametrize("busy", [False, True])
def test_postgres_seed_refuses_non_disposable_targets(busy):
    with pytest.raises(ValueError, match="dedicated loopback Docker database"):
        seed_disposable_postgres(
            "postgresql+psycopg://user:example@postgres.example:5432/production",
            date(2026, 6, 14),
            ZoneInfo("UTC"),
            busy=busy,
        )
