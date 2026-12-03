"""Forward migration/import/restore operator seams with public search readback."""

from pathlib import Path
from time import perf_counter

import pytest
from alembic import command
from alembic.config import Config
from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlmodel import Session, create_engine
from test_hosted_rehearsal_155 import read_only_runtime, sqlite_source
from test_hosted_rehearsal_155 import replacement as replacement
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.hosted_rehearsal import backup_postgres, import_snapshot, restore_postgres, snapshot_sqlite
from timetrace.db.models import Task
from timetrace.hosted import create_hosted_app

PREFERENCES = {
    "appearance": "light",
    "lightTheme": "refined",
    "theme": "midnight",
    "defaultView": "auto",
    "firstDayOfWeek": 1,
    "slotDuration": "auto",
    "calendarDensity": 88,
    "autoScrollNow": True,
    "reportingTimezone": "UTC",
}


def titles(client, query):
    response = client.get("/api/tasks/launcher", params={"q": query})
    assert response.status_code == 200, response.text
    return [(row["id"], row["title"], row["match_kind"]) for row in response.json()["suggestions"]]


def test_forward_upgrade_backfills_unicode_and_repeated_migration_preserves_native_identity(pg_engine):
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "src/timetrace/db/hosted_migrations"))
    with pg_engine.begin() as conn:
        config.attributes["connection"] = conn
        command.upgrade(config, "0006_statistics_152")
    with Session(pg_engine) as seed:
        task = Task(title="Straße Reading", description="Native data161", tags="#original")
        seed.add(task)
        seed.commit()
        task_id = task.id
    start = perf_counter()
    migrate_hosted(pg_engine.url)
    migrate_hosted(pg_engine.url)
    print("upgrade-and-rerun-ms", round((perf_counter() - start) * 1000, 2))
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as client:
        before = client.get("/api/tasks/" + task_id).json()
        assert before["description"] == "Native data161" and before["tags"] == "#original"
        assert titles(client, "STRASSE READING") == [(task_id, "Straße Reading", "exact")]
        assert titles(client, "raeding") == [(task_id, "Straße Reading", "fuzzy")]
        revision = client.get("/api/tasks?status=all").headers["etag"]
        start = perf_counter()
        response = client.put("/api/tasks/" + task_id, json={"title": "ŉotes"}, headers={"If-Match": revision})
        print("rename-ms", round((perf_counter() - start) * 1000, 2))
        assert response.status_code == 200, response.text
        assert titles(client, "ʼNOTES") == [(task_id, "ŉotes", "exact")]
        assert titles(client, "Reading") == []
        after = client.get("/api/tasks/" + task_id).json()
        assert {k: v for k, v in after.items() if k != "title"} == {k: v for k, v in before.items() if k != "title"}


def test_import_and_encrypted_restore_rebuild_only_verified_derived_search_fields(pg_engine, replacement, tmp_path):
    source, timer = sqlite_source(tmp_path)
    local = create_engine("sqlite:///" + str(source))
    with Session(local) as seed:
        task = Task(title="Straße Reading", description="Preserve161", tags="#literal")
        seed.add(task)
        seed.commit()
        task_id = task.id
    local.dispose()
    snapshot = snapshot_sqlite(source, timer, tmp_path / "snapshot", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    migrate_hosted(replacement.url)
    imported = import_snapshot(snapshot, pg_engine.url, preferences=PREFERENCES, stopped_synthetic=True)
    assert imported["imported"]["task"]["count"] == 1
    key = tmp_path / "key"
    key.write_bytes(Fernet.generate_key())
    key.chmod(0o600)
    backup = tmp_path / "backup.enc"
    captured = backup_postgres(pg_engine.url, backup, key, stopped_synthetic=True)
    assert restore_postgres(backup, replacement.url, key, stopped_synthetic=True) == captured
    for engine in (pg_engine, replacement):
        with read_only_runtime(engine) as url, TestClient(create_hosted_app(url, workspace_ui=True)) as client:
            assert titles(client, "STRASSE READING") == [(task_id, "Straße Reading", "exact")]
            assert titles(client, "raeding") == [(task_id, "Straße Reading", "fuzzy")]
            read = client.get("/api/tasks/" + task_id).json()
            assert read["description"] == "Preserve161" and read["tags"] == "#literal"


@pytest.mark.parametrize("fault", ["not_generated", "wrong_expression", "extra_native_column"])
def test_operator_does_not_ignore_unverified_generated_or_native_columns(pg_engine, tmp_path, fault):
    source, timer = sqlite_source(tmp_path)
    snapshot = snapshot_sqlite(source, timer, tmp_path / "snapshot", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    with pg_engine.begin() as conn:
        if fault == "not_generated":
            conn.exec_driver_sql("ALTER TABLE task ALTER COLUMN launcher_title DROP EXPRESSION")
        elif fault == "wrong_expression":
            conn.exec_driver_sql("ALTER TABLE task DROP COLUMN launcher_title")
            conn.exec_driver_sql("ALTER TABLE task ADD COLUMN launcher_title text GENERATED ALWAYS AS (title) STORED")
        else:
            conn.exec_driver_sql("ALTER TABLE task ADD COLUMN native161 text")
    with pytest.raises(RuntimeError, match="generated column|expression mismatch|Native schema mismatch"):
        import_snapshot(snapshot, pg_engine.url, preferences=PREFERENCES, stopped_synthetic=True)
    with TestClient(create_hosted_app(pg_engine.url)) as client:
        assert client.get("/api/tasks?status=all").json() == []
