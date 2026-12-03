"""Representative synthetic PG17 public API limits/latency; not a production SLO."""

import json
from datetime import UTC, datetime, timedelta
from time import perf_counter

from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_task_management import runtime_url as runtime_url
from test_hosted_task_management import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import ScheduledSession, Task
from timetrace.db.models import Session as Work
from timetrace.hosted import create_hosted_app


def test_representative_ten_thousand_tasks_are_ranked_before_bounding(runtime_url, pg_engine, tmp_path):
    now = datetime.now(UTC).replace(tzinfo=None)
    actions = ["Reading research", "Building designs", "Training review", "Meeting planning", "Writing notes"]
    with Session(pg_engine) as seed:
        tasks = [
            Task(
                title=f"{actions[i % 5]} {i:05}",
                priority="high" if i % 3 == 0 else "low",
            )
            for i in range(10_000)
        ]
        seed.add_all(tasks)
        seed.flush()
        selected = tasks[-1]
        selected.title = "Reading"
        selected.priority = "high"
        selected_id = selected.id
        for i, task in enumerate(tasks[::10]):
            start = now - timedelta(days=i % 25 + 1, hours=2)
            seed.add(
                Work(
                    task_id=task.id,
                    kind="recorded_work",
                    provenance="manual",
                    start_time=start,
                    end_time=start + timedelta(hours=1),
                    duration_seconds=3600,
                )
            )
        seed.add(
            Work(
                task_id=selected_id,
                kind="recorded_work",
                provenance="manual",
                start_time=now - timedelta(hours=4),
                end_time=now - timedelta(hours=1),
                duration_seconds=10800,
            )
        )
        seed.add(
            ScheduledSession(
                task_id=selected_id,
                start_time=now - timedelta(minutes=1),
                end_time=now + timedelta(minutes=30),
                original_start=now - timedelta(minutes=1),
                original_end=now + timedelta(minutes=30),
            )
        )
        seed.commit()
    with pg_engine.begin() as connection:
        connection.exec_driver_sql("SET LOCAL statement_timeout = '60000ms'")
        connection.exec_driver_sql("ANALYZE task")
    results = {}
    with TestClient(create_hosted_app(runtime_url, workspace_ui=True)) as client:
        for query in ["", "Reading", "read", "raeding", "zzqxx-no-match", "x", "ing"]:
            samples = []
            for _ in range(3):
                start = perf_counter()
                response = client.get("/api/tasks/launcher", params={"q": query, "limit": 20})
                samples.append(round((perf_counter() - start) * 1000, 2))
                assert response.status_code == 200, response.text
                rows = response.json()["suggestions"]
                assert len(rows) <= 20
                if query in ["", "Reading"]:
                    assert rows[0]["id"] == selected_id
                if query == "raeding":
                    assert any(row["id"] == selected_id and row["match_kind"] == "fuzzy" for row in rows)
                if query == "zzqxx-no-match":
                    assert rows == []
            results[query] = {"milliseconds": samples, "rows": len(rows)}
            print(query, samples, flush=True)
    (tmp_path / "launcher-latency.json").write_text(
        json.dumps({"tasks": 10000, "work": 1001, "plans": 1, "queries": results}, indent=2)
    )
    print(json.dumps(results))
