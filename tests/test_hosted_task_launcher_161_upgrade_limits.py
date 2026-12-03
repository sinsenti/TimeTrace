"""Representative existing-data forward migration with exact public readback."""

import json
from pathlib import Path
from time import perf_counter

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_rehearsal_155 import read_only_runtime
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import Task
from timetrace.hosted import create_hosted_app


def test_existing_ten_thousand_tasks_backfill_without_discarding_native_values(pg_engine, tmp_path):
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "src/timetrace/db/hosted_migrations"))
    with pg_engine.begin() as conn:
        config.attributes["connection"] = conn
        command.upgrade(config, "0006_statistics_152")
    with Session(pg_engine) as seed:
        seed.add_all(Task(title=f"Synthetic upgrade161 {i:05}") for i in range(9999))
        task = Task(title="Straße Reading", description="Native migration161", tags="#retained", priority="high")
        seed.add(task)
        seed.commit()
        task_id = task.id
    # Operator migration budget is explicit, never a request/runtime timeout change.
    options = pg_engine.url.query["options"].replace("statement_timeout=5000", "statement_timeout=120000")
    start = perf_counter()
    migrate_hosted(pg_engine.url.update_query_dict({"options": options}))
    elapsed_ms = round((perf_counter() - start) * 1000, 2)
    metrics = {"migration_ms": elapsed_ms}
    print("existing-10000-upgrade-ms", elapsed_ms, flush=True)
    with read_only_runtime(pg_engine) as url, TestClient(create_hosted_app(url, workspace_ui=True)) as client:
        for query, kind in [("STRASSE READING", "exact"), ("raeding", "fuzzy")]:
            response = client.get("/api/tasks/launcher", params={"q": query})
            assert response.status_code == 200, response.text
            rows = response.json()["suggestions"]
            assert [(row["id"], row["match_kind"]) for row in rows] == [(task_id, kind)]
        path = "/api/tasks/" + task_id
        start = perf_counter()
        response = client.get(path)
        metrics["detail_ms"] = round((perf_counter() - start) * 1000, 2)
        assert response.status_code == 200, response.text
        read = response.json()
        assert read["description"] == "Native migration161" and read["tags"] == "#retained"
        original_revision = response.headers["etag"]
        schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.task, {schema}.hosted_timer_state TO {url.username}")
        start = perf_counter()
        edited = client.put(path, json={"description": "Edited161"}, headers={"If-Match": original_revision})
        metrics["native_edit_ms"] = round((perf_counter() - start) * 1000, 2)
        assert edited.status_code == 200, edited.text
        assert edited.headers["etag"] != original_revision
        stale = client.put(path, json={"title": "Must not save"}, headers={"If-Match": original_revision})
        assert stale.status_code == 409 and stale.json()["code"] == "task_workspace_stale"
        start = perf_counter()
        renamed = client.put(path, json={"title": "ŉotes"}, headers={"If-Match": edited.headers["etag"]})
        metrics["rename_ms"] = round((perf_counter() - start) * 1000, 2)
        assert renamed.status_code == 200, renamed.text
        assert renamed.headers["etag"] != edited.headers["etag"]
        response = client.get("/api/tasks/launcher", params={"q": "ʼNOTES"})
        assert response.status_code == 200, response.text
        assert [(row["id"], row["match_kind"]) for row in response.json()["suggestions"]] == [(task_id, "exact")]
        response = client.get("/api/tasks/launcher", params={"q": "raeding"})
        assert response.status_code == 200, response.text
        assert response.json()["suggestions"] == []
        response = client.get(path)
        assert response.status_code == 200, response.text
        assert response.json()["description"] == "Edited161" and response.json()["tags"] == "#retained"
    (tmp_path / "existing-upgrade-ms.txt").write_text(str(elapsed_ms))
    (tmp_path / "existing-upgrade-metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps(metrics), flush=True)
