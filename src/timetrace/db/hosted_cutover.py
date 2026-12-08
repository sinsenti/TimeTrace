"""Offline Production import; never mounted or selected by the web runtime."""

import io
import json
import re
import tempfile
import zipfile
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from timetrace.db.hosted import hosted_engine, postgres_url, with_verified_tls
from timetrace.db.hosted_cutover_source import _HEAD, prepare_sqlite_copy
from timetrace.db.hosted_rehearsal import _cipher, _digest, _install_sqlite_copy

PRODUCTION_INSTALL_ROLE = "timetrace_production_installer"
PRODUCTION_DATABASE = "timetrace_production"


def production_install_url(url, direct_host):
    """Check the operator-provided endpoint pin before construction or network access."""
    if url is None:
        raise RuntimeError("An explicit Production installer URL is required.")
    target = postgres_url("explicit Production installer", url)
    if (
        not re.fullmatch(r"ep-(?![a-z0-9-]*-pooler\.)[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech", direct_host)
        or target.host != direct_host
        or (target.database, target.username) != (PRODUCTION_DATABASE, PRODUCTION_INSTALL_ROLE)
        or not target.password
        or target.port not in {None, 5432}
        or target.query.keys() - {"sslmode", "channel_binding"}
        or target.query.get("sslmode") != "verify-full"
    ):
        raise RuntimeError("Refusing a mismatched Production installer target.")
    return with_verified_tls(target)


def _production_engine(url, direct_host):
    return hosted_engine(production_install_url(url, direct_host))


def _read_archive(archive, key_file):
    from cryptography.fernet import InvalidToken

    try:
        data = _cipher(key_file).decrypt(Path(archive).read_bytes())
        names = {"source.db", "active_timer.json"}
        with zipfile.ZipFile(io.BytesIO(data)) as decoded:
            if sorted(decoded.namelist()) != sorted(names | {"manifest.json"}):
                raise ValueError
            manifest = json.loads(decoded.read("manifest.json"))
            if set(manifest["files"]) != names:
                raise ValueError
            sqlite_bytes = decoded.read("source.db")
            timer_bytes = decoded.read("active_timer.json")
            if (
                _digest(sqlite_bytes) != manifest["files"]["source.db"]
                or _digest(timer_bytes) != manifest["files"]["active_timer.json"]
            ):
                raise ValueError
        return sqlite_bytes, json.loads(timer_bytes), manifest["source_revision"]
    except OSError, InvalidToken, zipfile.BadZipFile, ValueError, KeyError, TypeError:
        raise RuntimeError("Frozen source archive authentication or integrity failed.") from None


def _verify_session(connection):
    actual = connection.execute(text("SELECT current_database(), session_user, current_user, current_schema()")).one()
    if tuple(actual) != (PRODUCTION_DATABASE, PRODUCTION_INSTALL_ROLE, PRODUCTION_INSTALL_ROLE, "public"):
        raise RuntimeError("The Production installer session identity did not match.")


def import_production_archive(archive, key_file, *, url, direct_host, preferences, scratch, stopped=False):
    """Install exactly once into an empty migrated target after external identity verification.

    This is not a writer fence. Before use, verify the project and direct endpoint independently
    and keep the Production runtime unconnected. The installer will not seed or issue runtime
    grants, and neither the URL nor the returned data ledger belongs in public logs.
    """
    if stopped is not True:
        raise RuntimeError("Explicit source and target writer freeze is required.")
    engine = _production_engine(url, direct_host)
    try:
        sqlite_bytes, state, expected_revision = _read_archive(archive, key_file)
        with tempfile.TemporaryDirectory(prefix="cutover-sqlite-", dir=scratch) as root:
            prepared = Path(root) / "prepared.db"
            if prepare_sqlite_copy(sqlite_bytes, prepared) != expected_revision:
                raise RuntimeError("Frozen source archive revision mismatch.")
            result = _install_sqlite_copy(prepared, _HEAD, state, preferences, engine, verify_target=_verify_session)
            return {"source_revision": expected_revision, **result}
    except SQLAlchemyError:
        raise RuntimeError("Production install failed verification or rolled back; inspect before retrying.") from None
    finally:
        engine.dispose()
