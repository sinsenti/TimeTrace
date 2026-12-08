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
from timetrace.db.hosted_rehearsal import (
    _backup_native,
    _cipher,
    _compare_native_rows,
    _digest,
    _install_sqlite_copy,
    _open_native_backup,
    _restore_native,
)

PRODUCTION_INSTALL_ROLE = "timetrace_production_installer"
PRODUCTION_BACKUP_ROLE = "timetrace_production_backup"
PRODUCTION_DATABASE = "timetrace_production"


def production_install_url(url, direct_host):
    """Check the operator-provided endpoint pin before construction or network access."""
    return _production_url(url, direct_host, role=PRODUCTION_INSTALL_ROLE)


def _production_url(url, direct_host, *, role):
    if url is None:
        raise RuntimeError("An explicit Production operator URL is required.")
    target = postgres_url("explicit Production installer", url)
    if (
        not re.fullmatch(r"ep-(?![a-z0-9-]*-pooler\.)[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech", direct_host)
        or target.host != direct_host
        or (target.database, target.username) != (PRODUCTION_DATABASE, role)
        or not target.password
        or target.port not in {None, 5432}
        or target.query.keys() - {"sslmode", "channel_binding"}
        or target.query.get("sslmode") != "verify-full"
    ):
        kind = "installer" if role == PRODUCTION_INSTALL_ROLE else "backup"
        raise RuntimeError(f"Refusing a mismatched Production {kind} target.")
    return with_verified_tls(target)


def _production_engine(url, direct_host, *, role=PRODUCTION_INSTALL_ROLE):
    return hosted_engine(_production_url(url, direct_host, role=role))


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


def _verify_session(connection, *, role=PRODUCTION_INSTALL_ROLE):
    actual = connection.execute(text("SELECT current_database(), session_user, current_user, current_schema()")).one()
    if tuple(actual) != (PRODUCTION_DATABASE, role, role, "public"):
        raise RuntimeError("The Production database session identity did not match.")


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


def backup_production(*, url, direct_host, destination, key_file, stopped=False):
    """Write a verified encrypted copy with the exact source endpoint authenticated inside it."""
    if stopped is not True:
        raise RuntimeError("Explicit Production writer freeze is required before backup.")
    engine = _production_engine(url, direct_host, role=PRODUCTION_BACKUP_ROLE)
    try:
        return _backup_native(
            engine,
            destination,
            key_file,
            identity={"production_source": direct_host},
            verify_target=lambda conn: _verify_session(conn, role=PRODUCTION_BACKUP_ROLE),
        )
    except SQLAlchemyError:
        raise RuntimeError("Production backup failed; do not rely on an unverified archive.") from None
    finally:
        engine.dispose()


def _open_production_backup(archive, key_file):
    from cryptography.fernet import InvalidToken

    try:
        payload = _open_native_backup(archive, key_file)
        if set(payload) != {"format", "revision", "rows", "production_source"} or not payload["production_source"]:
            raise ValueError
        return payload
    except OSError, InvalidToken, ValueError, TypeError:
        raise RuntimeError("Production backup could not be authenticated.") from None


def restore_production(archive, key_file, *, url, direct_host, stopped=False):
    """Restore to a separate independently verified, freshly migrated endpoint."""
    if stopped is not True:
        raise RuntimeError("Explicit Production writer freeze is required before restore.")
    payload = _open_production_backup(archive, key_file)
    if direct_host == payload["production_source"]:
        raise RuntimeError("Production restore requires a different endpoint.")
    engine = _production_engine(url, direct_host, role=PRODUCTION_INSTALL_ROLE)
    try:
        return _restore_native(engine, payload["rows"], verify_target=_verify_session)
    except SQLAlchemyError:
        raise RuntimeError("Production restore failed verification or rolled back; inspect before retrying.") from None
    finally:
        engine.dispose()


def production_rollback_accounting(baseline, latest, key_file):
    """Account for changes between authenticated snapshots of the same original authority."""
    before, after = (_open_production_backup(path, key_file) for path in (baseline, latest))
    if before["production_source"] != after["production_source"]:
        raise RuntimeError("Production snapshots must be from the same source endpoint.")
    return _compare_native_rows(before["rows"], after["rows"])
