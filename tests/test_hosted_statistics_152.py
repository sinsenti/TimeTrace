"""Structured Statistics through public HTTP on disposable PostgreSQL."""

import pytest
from fastapi.testclient import TestClient
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.hosted import create_hosted_app


@pytest.fixture
def statistics_url(pg_engine, task_runtime_url):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(
            f"GRANT INSERT, UPDATE, DELETE ON {schema}.dashboard, {schema}.dashboardwidget "
            f"TO {task_runtime_url.username}"
        )
        conn.exec_driver_sql(
            f"GRANT INSERT, UPDATE ON {schema}.dashboard_starter_state TO {task_runtime_url.username}"
        )
    return task_runtime_url


def test_named_structured_dashboard_reopens_after_replacement(statistics_url):
    query = {"source": "tasks", "measure": "task_count", "group_by": ["category"], "chart": "table"}
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        assert app.get("/analytics/capabilities").json()["sql_enabled"] is False
        response = app.post("/api/dashboards", json={"name": "Field evidence"})
        assert response.status_code == 201, response.text
        board = response.json()
        response = app.post(
            f"/api/dashboards/{board['id']}/widgets",
            json={
                "title": "Tasks by category",
                "width": "full",
                "spec": {"mode": "structured", "query": query},
            },
        )
        assert response.status_code == 201, response.text
        widget = response.json()
        response = app.put(f"/api/dashboards/{board['id']}/widgets/{widget['id']}", json={"title": "Saved categories"})
        assert response.status_code == 200, response.text
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        saved = app.get(f"/api/dashboards/{board['id']}").json()
        assert saved["name"] == "Field evidence"
        assert saved["widgets"][0]["id"] == widget["id"]
        assert saved["widgets"][0]["title"] == "Saved categories"
        result = app.post(f"/api/dashboards/{board['id']}/data", json={"timezone": "UTC"})
        assert result.status_code == 200, result.text
        assert result.json()["errors"] == {}
        assert widget["id"] in result.json()["results"]


@pytest.mark.parametrize(
    "measure,attribution,expected",
    [
        ("recorded_task_time", "fan_out", {"#a": 1, "#b": 2}),
        ("recorded_task_time", "split_evenly", {"#a": 0.5, "#b": 1.5}),
        ("elapsed_recorded_time", "fan_out", {"#a": 1, "#b": 1}),
        ("elapsed_recorded_time", "split_evenly", {"#a": 0.5, "#b": 0.5}),
    ],
)
def test_overlapping_work_tag_attribution(statistics_url, pg_engine, measure, attribution, expected):
    from datetime import datetime

    from sqlmodel import Session

    from timetrace.db.models import Session as Work
    from timetrace.db.models import Task

    with Session(pg_engine) as db:
        for tags in ("#a #b", "#b"):
            task = Task(title=tags)
            db.add(task)
            db.flush()
            db.add(
                Work(
                    task_id=task.id,
                    kind="recorded_work",
                    provenance="manual",
                    tags=tags,
                    start_time=datetime(2000, 1, 4, 9),
                    end_time=datetime(2000, 1, 4, 10),
                    duration_seconds=3600,
                )
            )
        db.commit()
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        result = app.post(
            "/analytics/query",
            json={
                "timezone": "UTC",
                "query": {
                    "source": "recorded_work",
                    "measure": measure,
                    "group_by": ["tag"],
                    "date_range": {"preset": "custom", "start_date": "2000-01-04", "end_date": "2000-01-04"},
                    "tag_attribution": attribution,
                },
            },
        )
        assert result.status_code == 200, result.text
        data = result.json()
        assert {r["keys"][0]: r["value"] for r in data["rows"]} == expected
        assert data["total"] == (2 if measure == "recorded_task_time" else 1)


def test_complete_export_refuses_partial_current_or_baseline(statistics_url, pg_engine):
    from datetime import datetime

    from sqlmodel import Session

    from timetrace.db.models import Task

    query = {
        "source": "tasks",
        "measure": "task_count",
        "group_by": ["category"],
        "limit": 1,
        "date_range": {"preset": "custom", "start_date": "2000-01-02", "end_date": "2000-01-02"},
        "comparison": {"mode": "previous_period"},
        "sort": "dimension_asc",
    }
    with Session(pg_engine) as db:
        db.add_all(
            [Task(title=f"Row {i}", category=f"group-{i:04}", created_at=datetime(2000, 1, 2)) for i in range(2000)]
        )
        db.add(Task(title="Earlier", category="earlier-only", created_at=datetime(2000, 1, 1)))
        db.commit()
    body = {"timezone": "America/Los_Angeles", "first_day_of_week": 0, "query": query}
    # UTC timestamps are intentional: the saved zone places these in the previous local day.
    body["timezone"] = "UTC"
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        result = app.post("/analytics/query/export", json=body)
        assert result.status_code == 200, result.text
        data = result.json()
        assert data["query"] == app.post("/analytics/query/export", json=body).json()["query"]
        assert data["query"]["limit"] == 1
        assert data["context"] == {"timezone": "UTC", "first_day_of_week": 0}
        assert data["result"]["row_count"] == 2000
        assert data["result"]["meta"]["truncated"] is False
        assert data["baseline"]["rows"][0]["keys"] == ["earlier-only"]
        assert data["baseline"]["row_count"] == 1
        assert data["result"]["comparison"]["dropped_keys"] == 1
        with Session(pg_engine) as db:
            db.add(Task(title="Over", category="over", created_at=datetime(2000, 1, 2)))
            db.commit()
        refused = app.post("/analytics/query/export", json=body)
        assert refused.status_code == 400, refused.text
        assert refused.json()["code"] == "report_export_too_large"
        # A small primary period must not conceal an over-limit baseline.
        body["query"]["date_range"] = {"preset": "custom", "start_date": "2000-01-03", "end_date": "2000-01-03"}
        assert app.post("/analytics/query/export", json=body).status_code == 400


def test_local_midnight_dst_and_previous_period_export(statistics_url, pg_engine):
    from datetime import datetime

    from sqlmodel import Session

    from timetrace.db.models import Session as StoredSession

    with Session(pg_engine) as db:
        for start, end, seconds in [
            (datetime(2024, 3, 10, 4, 30), datetime(2024, 3, 10, 7, 30), 10800),
            (datetime(2024, 3, 10, 5, 30), datetime(2024, 3, 10, 6, 30), 3600),
            (datetime(2024, 3, 10, 7, 30), datetime(2024, 3, 10, 8, 30), 3600),
            (datetime(2024, 11, 3, 5, 30), datetime(2024, 11, 3, 6, 30), 3600),
            (datetime(2024, 11, 3, 6, 30), datetime(2024, 11, 3, 7, 30), 3600),
        ]:
            db.add(StoredSession(start_time=start, end_time=end, duration_seconds=seconds))
        db.commit()
    body = {
        "timezone": "America/New_York",
        "first_day_of_week": 0,
        "query": {
            "source": "sessions",
            "measure": "sum_duration",
            "group_by": ["day"],
            "date_range": {"preset": "custom", "start_date": "2024-03-10", "end_date": "2024-03-10"},
            "comparison": {"mode": "previous_period"},
            "fill_gaps": True,
            "sort": "dimension_asc",
        },
    }
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        result = app.post("/analytics/query/export", json=body)
        assert result.status_code == 200, result.text
        data = result.json()
        assert [(r["keys"], r["value"], r["comparison_value"], r["delta"]) for r in data["result"]["rows"]] == [
            (["2024-03-10"], 2, 3, -1),
        ]
        assert data["baseline"]["rows"][0]["keys"] == ["2024-03-09"]
        assert data["result"]["meta"]["range_start_utc"] == "2024-03-10T05:00:00"
        assert data["result"]["meta"]["range_end_utc"] == "2024-03-11T04:00:00"
        body["query"].update(
            group_by=["hour_of_day"],
            comparison=None,
            fill_gaps=False,
            date_range={"preset": "custom", "start_date": "2024-11-03", "end_date": "2024-11-03"},
        )
        fold = app.post("/analytics/query/export", json=body)
        assert fold.status_code == 200, fold.text
        assert [(r["keys"], r["value"]) for r in fold.json()["result"]["rows"]] == [(["1"], 2)]
        assert fold.json()["result"]["meta"]["range_start_utc"] == "2024-11-03T04:00:00"
        assert fold.json()["result"]["meta"]["range_end_utc"] == "2024-11-04T05:00:00"


def test_retained_sql_is_unavailable_even_with_daemon_flag(statistics_url, pg_engine, monkeypatch):
    from sqlmodel import Session

    from timetrace.config import settings
    from timetrace.db.models import Dashboard, DashboardWidget
    from timetrace.interfaces.api.schemas import SqlWidgetQuery, SqlWidgetSpec

    monkeypatch.setattr(settings, "sql_widgets_enabled", True)
    spec = SqlWidgetSpec(sql=SqlWidgetQuery(sql="SELECT 1 AS value"))
    with Session(pg_engine) as db:
        board = Dashboard(name="Retained", slug="retained")
        db.add(board)
        db.flush()
        widget = DashboardWidget(dashboard_id=board.id, title="Retained SQL", spec_json=spec.model_dump_json())
        db.add(widget)
        db.commit()
        board_id, widget_id = board.id, widget.id
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        assert app.get("/analytics/capabilities").json()["sql_enabled"] is False
        assert app.post("/analytics/sql", json={"sql": "SELECT 1 AS value"}).status_code == 404
        assert app.get("/analytics/sql/schema").status_code == 404
        result = app.post(f"/api/dashboards/{board_id}/data", json={})
        assert result.status_code == 200, result.text
        assert result.json()["sql_results"] == {}
        assert "unavailable on hosted" in result.json()["errors"][widget_id]
        assert (
            app.post(
                f"/api/dashboards/{board_id}/widgets",
                json={
                    "title": "No SQL",
                    "spec": spec.model_dump(mode="json"),
                },
            ).status_code
            == 400
        )
        assert (
            app.put(
                f"/api/dashboards/{board_id}/widgets/{widget_id}",
                json={
                    "spec": spec.model_dump(mode="json"),
                },
            ).status_code
            == 400
        )

        assert (
            app.put(f"/api/dashboards/{board_id}/widgets/{widget_id}", json={"title": "Stale edit"}).status_code == 400
        )


def test_advertised_structured_sources_execute_on_postgres(statistics_url):
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        # Representative empty sources must still produce valid, complete reports.
        for source in app.get("/analytics/capabilities").json()["sources"]:
            if source["source"] == "recorded_work":
                continue  # Populated work and plan comparisons have dedicated cases.
            for measure in source["measures"]:
                for group in [[]] + [[d["value"]] for d in source["dimensions"]]:
                    if measure["value"] == "estimation_accuracy" and group:
                        continue
                    if measure["value"] == "avg_rating" and group in (["tag"], ["estimation_bucket"]):
                        continue
                    query = {
                        "source": source["source"],
                        "measure": measure["value"],
                        "group_by": group,
                        "date_range": {"preset": "custom", "start_date": "2000-01-04", "end_date": "2000-01-04"},
                    }
                    response = app.post("/analytics/query", json={"timezone": "America/Los_Angeles", "query": query})
                    assert response.status_code == 200, (query, response.text)


def test_recorded_plan_comparisons_and_unassigned_overlap(statistics_url, pg_engine):
    from datetime import datetime

    from sqlmodel import Session

    from timetrace.db.models import ScheduledSession, Task
    from timetrace.db.models import Session as Work

    with Session(pg_engine) as db:
        task = Task(title="Plan comparison")
        db.add(task)
        db.flush()
        plan = ScheduledSession(
            task_id=task.id,
            start_time=datetime(2000, 1, 4, 9),
            end_time=datetime(2000, 1, 4, 10),
            original_start=datetime(2000, 1, 4, 9),
            original_end=datetime(2000, 1, 4, 10),
        )
        db.add(plan)
        for assigned in (task.id, None, None):
            db.add(
                Work(
                    task_id=assigned,
                    kind="recorded_work",
                    provenance="manual",
                    tags="#a #b",
                    start_time=datetime(2000, 1, 4, 9, 30),
                    end_time=datetime(2000, 1, 4, 10, 30),
                    duration_seconds=3600,
                )
            )
        db.commit()
        plan_id = plan.id
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        for measure, expected in [
            ("inside_scheduled_task_time", 0.5),
            ("outside_scheduled_task_time", 0.5),
            ("plan_fill", 0.5),
            ("unassigned_recorded_time", 2),
        ]:
            query = {
                "source": "recorded_work",
                "measure": measure,
                "date_range": {"preset": "custom", "start_date": "2000-01-04", "end_date": "2000-01-04"},
            }
            if measure != "unassigned_recorded_time":
                query.update(plan_basis="original", plan_ids=[plan_id])
            if measure == "plan_fill":
                query["group_by"] = ["plan_id"]
            response = app.post("/analytics/query", json={"timezone": "UTC", "query": query})
            assert response.status_code == 200, (query, response.text)
            assert response.json()["rows"][0]["value"] == expected


def test_recorded_work_advertised_dimensions_and_predicates(statistics_url, pg_engine):
    from datetime import datetime
    from itertools import combinations

    from sqlmodel import Session

    from timetrace.db.models import Session as Work
    from timetrace.db.models import Task

    with Session(pg_engine) as db:
        task = Task(title="Dimension fixture", category="Focus")
        db.add(task)
        db.flush()
        for assigned in (task.id, None):
            db.add(
                Work(
                    task_id=assigned,
                    kind="recorded_work",
                    provenance="manual",
                    tags="#a #b",
                    start_time=datetime(2000, 1, 4, 9),
                    end_time=datetime(2000, 1, 4, 10),
                    duration_seconds=3600,
                )
            )
        db.commit()
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        source = next(s for s in app.get("/analytics/capabilities").json()["sources"] if s["source"] == "recorded_work")
        for measure in source["measures"]:
            if measure["capabilities"]["plan_selection"]:
                continue
            dims = measure["capabilities"]["dimensions"]
            for group in [[]] + [[d] for d in dims] + [list(pair) for pair in combinations(dims, 2)]:
                query = {
                    "source": "recorded_work",
                    "measure": measure["value"],
                    "group_by": group,
                    "date_range": {"preset": "custom", "start_date": "2000-01-04", "end_date": "2000-01-04"},
                }
                response = app.post("/analytics/query", json={"timezone": "America/Los_Angeles", "query": query})
                assert response.status_code == 200, (query, response.text)
            query.update(group_by=[], filters=[{"field": "has_task", "values": [False]}])
            response = app.post("/analytics/query", json={"timezone": "UTC", "query": query})
            assert response.status_code == 200, (query, response.text)


def test_forward_statistics_upgrade_preserves_existing_workspace(pg_engine):
    from pathlib import Path

    from alembic import command
    from alembic.config import Config
    from sqlmodel import Session

    import timetrace.db.hosted_migrate as migration
    from timetrace.db.models import Task

    config = Config()
    config.set_main_option("script_location", str(Path(migration.__file__).with_name("hosted_migrations")))
    with pg_engine.begin() as conn:
        config.attributes["connection"] = conn
        command.upgrade(config, "0005_focus_goals_150")
        with Session(conn) as db:
            db.add(Task(id="statistics-preserved-task", title="Preserve pre-Statistics history"))
            db.flush()
    migration.migrate_hosted(pg_engine.url)
    migration.migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        assert app.get("/api/tasks/statistics-preserved-task").json()["title"] == "Preserve pre-Statistics history"
        dashboards = app.get("/api/dashboards")
        assert dashboards.json() == []
        assert dashboards.headers["X-TimeTrace-Can-Add-Starters"] == "true"
        assert app.get("/api/workspace/preferences").json()["revision"] == 1


def test_concurrent_named_dashboards_have_unique_slugs_and_positions(statistics_url):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    barrier = Barrier(2, timeout=5)

    def create(_):
        with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
            barrier.wait()
            response = app.post("/api/dashboards", json={"name": "Concurrent"})
            assert response.status_code == 201, response.text
            return response.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        boards = list(pool.map(create, range(2)))
    assert {board["slug"] for board in boards} == {"concurrent", "concurrent-2"}
    assert {board["position"] for board in boards} == {0, 1}


@pytest.mark.parametrize(
    "mode,baseline",
    [
        ("previous_period", "2026-04-14"),
        ("same_period_last_year", "2025-04-15"),
        ("custom", "2026-01-08"),
    ],
)
def test_comparison_modes_preserve_null_and_empty_group_identity(statistics_url, pg_engine, mode, baseline):
    from datetime import datetime, timedelta

    from sqlmodel import Session

    from timetrace.db.models import Session as StoredSession
    from timetrace.db.models import Task

    with Session(pg_engine) as db:
        empty = Task(title="Empty category", category="")
        db.add(empty)
        db.flush()
        for day, amounts in [("2026-04-15", (1, 2)), (baseline, (5, 3))]:
            for task_id, hours in zip((None, empty.id), amounts, strict=True):
                start = datetime.fromisoformat(day + "T12:00:00")
                db.add(
                    StoredSession(
                        task_id=task_id,
                        start_time=start,
                        end_time=start + timedelta(hours=hours),
                        duration_seconds=hours * 3600,
                    )
                )
        db.commit()
    comparison = {"mode": mode}
    if mode == "custom":
        comparison.update(start_date=baseline, end_date=baseline)
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        response = app.post(
            "/analytics/query/export",
            json={
                "timezone": "UTC",
                "query": {
                    "source": "sessions",
                    "measure": "sum_duration",
                    "group_by": ["category"],
                    "sort": "value_asc",
                    "date_range": {"preset": "custom", "start_date": "2026-04-15", "end_date": "2026-04-15"},
                    "comparison": comparison,
                },
            },
        )
        assert response.status_code == 200, response.text
        rows = response.json()["result"]["rows"]
        assert [r["value"] for r in rows] == [1, 2]
        assert [r["comparison_value"] for r in rows] == [5, 3]
        assert [r["delta"] for r in rows] == [-4, -1]
        assert response.json()["result"]["comparison"]["dropped_keys"] == 0


def test_report_request_bounds_are_explicit(statistics_url):
    with TestClient(create_hosted_app(statistics_url, workspace_ui=True)) as app:
        query = {
            "source": "sessions",
            "measure": "sum_duration",
            "group_by": ["day"],
            "fill_gaps": True,
            "sort": "dimension_asc",
            "limit": 2000,
            "date_range": {"preset": "custom", "start_date": "2000-01-01", "end_date": "2001-02-03"},
        }
        result = app.post("/analytics/query", json={"query": query})
        assert result.status_code == 200, result.text
        assert result.json()["row_count"] == 400
        query["date_range"]["end_date"] = "2001-02-04"
        assert app.post("/analytics/query", json={"query": query}).status_code == 400
        query["limit"] = 2001
        assert app.post("/analytics/query", json={"query": query}).status_code == 422
        assert (
            app.post("/analytics/query/batch", json={"queries": {str(i): query for i in range(41)}}).status_code == 422
        )
