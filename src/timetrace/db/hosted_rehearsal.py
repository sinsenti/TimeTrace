"""Synthetic-only, offline operator rehearsal. Never imported by hosted request handlers.

Callers stop every source/target writer before capture or installation. This module
never reconciles file intents, migrates/stamps a source, or selects an ambient URL.
"""

import hashlib
import json
import os
import sqlite3
from pathlib import Path


SOURCE_REVISION = "0034_local_all_day_events"


def _json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def _digest(data):
    return hashlib.sha256(data).hexdigest()


def _private_write(path, data):
    with Path(path).open("xb", opener=lambda p, f: os.open(p, f, 0o600)) as stream:
        stream.write(data)


def snapshot_sqlite(source, timer, destination, *, stopped_synthetic=False):
    """SQLite backup API plus an explicit separate timer file; no inferred key paths."""
    if stopped_synthetic is not True:
        raise RuntimeError("An explicitly stopped synthetic source is required.")
    source, timer, destination = Path(source), Path(timer), Path(destination)
    if not source.is_file() or source.is_symlink() or not timer.is_file() or timer.is_symlink():
        raise RuntimeError("Supply regular source and timer files explicitly.")
    destination.mkdir(mode=0o700)
    with sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True) as db:
        revision = db.execute("SELECT version_num FROM alembic_version").fetchall()
        if revision != [(SOURCE_REVISION,)] or db.execute("PRAGMA foreign_key_check").fetchall():
            raise RuntimeError("Source revision/foreign keys require operator recovery; never stamp.")
        with sqlite3.connect(destination / "source.db") as backup:
            db.backup(backup)
    os.chmod(destination / "source.db", 0o600)
    _private_write(destination / "active_timer.json", timer.read_bytes())
    manifest = {"synthetic": True, "source_revision": SOURCE_REVISION, "files": {}}
    for name in ("source.db", "active_timer.json"):
        manifest["files"][name] = _digest((destination / name).read_bytes())
    _private_write(destination / "manifest.json", _json(manifest).encode())
    return destination
