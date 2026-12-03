"""Synthetic operator workflow and public readback on disposable PostgreSQL."""

import json
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from test_postgres_spike import pg_engine as pg_engine


def sqlite_source(tmp_path):
    path = tmp_path / "source.db"
    cfg = Config("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", f"sqlite:///{path}")
    command.upgrade(cfg, "head")
    timer = tmp_path / "active_timer.json"
    timer.write_text(json.dumps({"version": 2, "revision": 0, "timers": {},
                                 "pending_operation": None, "idle_detection_enabled": False}))
    return path, timer


def test_snapshot_requires_explicit_stopped_synthetic_source_and_is_read_only(tmp_path):
    from timetrace.db.hosted_rehearsal import snapshot_sqlite

    source, timer = sqlite_source(tmp_path)
    original = source.read_bytes(), timer.read_bytes()
    with pytest.raises(RuntimeError, match="stopped synthetic"):
        snapshot_sqlite(source, timer, tmp_path / "refused", stopped_synthetic=False)
    snapshot = snapshot_sqlite(source, timer, tmp_path / "archive", stopped_synthetic=True)
    assert (source.read_bytes(), timer.read_bytes()) == original
    assert (snapshot / "source.db").is_file()
    assert (snapshot / "active_timer.json").read_bytes() == original[1]
    assert json.loads((snapshot / "manifest.json").read_text())["source_revision"] == "0034_local_all_day_events"
