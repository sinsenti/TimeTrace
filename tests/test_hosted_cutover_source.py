"""Exercise the frozen source version using only Alembic-built fictional SQLite files."""

import sqlite3
import stat

import pytest
from alembic import command
from alembic.config import Config

from timetrace.db.hosted_cutover_source import prepare_sqlite_copy


def test_prepare_migrates_a_copy_of_the_older_source_without_touching_original(tmp_path):
    source = tmp_path / "archive.db"
    config = Config("alembic.ini")
    config.set_main_option("sqlalchemy.url", f"sqlite:///{source}")
    command.upgrade(config, "0032_google_calendar_actions")
    with sqlite3.connect(source) as db:
        db.execute("UPDATE taskstatus SET color = '#f59e0b' WHERE name = 'Done'")
    frozen = source.read_bytes()
    destination = tmp_path / "prepared.db"
    assert prepare_sqlite_copy(frozen, destination) == "0032_google_calendar_actions"
    assert stat.S_IMODE(destination.stat().st_mode) == 0o600
    assert source.read_bytes() == frozen
    with sqlite3.connect(destination) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchall() == [("0035_dashboard_starters",)]
        assert db.execute("SELECT color FROM taskstatus WHERE name = 'Done'").fetchall() == [("#f59e0b",)]
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    installed = destination.read_bytes()
    with pytest.raises(FileExistsError):
        prepare_sqlite_copy(frozen, destination)
    assert destination.read_bytes() == installed


def test_prepare_rejects_unknown_revision_and_does_not_publish_a_copy(tmp_path):
    source = tmp_path / "archive.db"
    with sqlite3.connect(source) as db:
        db.execute("CREATE TABLE alembic_version (version_num TEXT)")
        db.execute("INSERT INTO alembic_version VALUES ('unknown')")
    destination = tmp_path / "prepared.db"
    with pytest.raises(RuntimeError, match="Unsupported SQLite revision"):
        prepare_sqlite_copy(source.read_bytes(), destination)
    assert not destination.exists()
    assert not list(tmp_path.glob(".source-upgrade-*"))
