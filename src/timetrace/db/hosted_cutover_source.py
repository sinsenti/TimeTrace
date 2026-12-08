"""Offline preparation of an explicit, independently archived SQLite snapshot.

This never selects or opens the live source. Callers pass authenticated archive
bytes and must set TIMETRACE_DB_FILE to a separate sandbox before any imports.
No database is uploaded here; production target checks belong to the operator.
"""

import os
import sqlite3
import tempfile
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.util import CommandError
from sqlalchemy.engine import URL
from sqlalchemy.exc import SQLAlchemyError

_HEAD = "0035_dashboard_starters"
_SUPPORTED = {_HEAD, "0032_google_calendar_actions", "0033_goal_direction", "0034_local_all_day_events"}


def _verified_revision(path: Path) -> str:
    with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
        revisions = db.execute("SELECT version_num FROM alembic_version").fetchall()
        if len(revisions) != 1 or revisions[0][0] not in _SUPPORTED:
            raise RuntimeError("Unsupported SQLite revision; never stamp a cutover source.")
        if (
            db.execute("PRAGMA quick_check").fetchall() != [("ok",)]
            or db.execute("PRAGMA foreign_key_check").fetchone()
        ):
            raise RuntimeError("SQLite integrity check failed; keep the original archive unchanged.")
    return revisions[0][0]


def prepare_sqlite_copy(snapshot_bytes: bytes, destination: Path) -> str:
    """Forward-migrate a new private copy and publish it only after verification.

    Return the original revision for the cutover ledger. Existing destinations
    are never overwritten, including if another operator creates one concurrently.
    """
    destination = destination.absolute()
    try:
        with tempfile.TemporaryDirectory(prefix=".source-upgrade-", dir=destination.parent) as temp:
            copied = Path(temp) / "source.db"
            with open(copied, "xb", opener=lambda p, flags: os.open(p, flags, 0o600)) as stream:
                stream.write(snapshot_bytes)
            before = _verified_revision(copied)
            if before != _HEAD:
                config = Config()
                config.set_main_option("script_location", str(Path(__file__).with_name("migrations")))
                url = URL.create("sqlite", database=str(copied)).render_as_string(hide_password=False)
                config.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
                command.upgrade(config, _HEAD)
            if _verified_revision(copied) != _HEAD:
                raise RuntimeError("SQLite working copy did not reach the pinned migration revision.")
            if any(path.is_file() and path != copied for path in copied.parent.iterdir()):
                raise RuntimeError("SQLite copy has unexpected recovery files and cannot be published.")
            os.link(copied, destination)
    except sqlite3.Error, SQLAlchemyError, CommandError:
        raise RuntimeError("SQLite working copy could not be verified and upgraded.") from None
    return before
