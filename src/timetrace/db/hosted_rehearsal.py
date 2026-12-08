"""Offline synthetic rehearsal entrypoints and shared archive/transaction primitives.

The public rehearsal entrypoints are synthetic-only. The Production operator can
use the shared primitives only after its separate identity and provenance checks.
Hosted request handlers must never import this module. Callers stop every writer;
nothing here reconciles file intents, stamps a source, or selects an ambient URL.
"""

import hashlib
import json
import os
import sqlite3
from pathlib import Path

SOURCE_REVISION = "0035_dashboard_starters"
_PRE_STARTER_SOURCE_REVISION = "0034_local_all_day_events"


def _json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def _digest(data):
    return hashlib.sha256(data).hexdigest()


def _private_write(path, data):
    with open(path, "xb", opener=lambda p, f: os.open(p, f, 0o600)) as stream:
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
        if (
            revision not in ([(SOURCE_REVISION,)], [(_PRE_STARTER_SOURCE_REVISION,)])
            or db.execute("PRAGMA foreign_key_check").fetchall()
        ):
            raise RuntimeError("Source revision/foreign keys require operator recovery; never stamp.")
        with sqlite3.connect(destination / "source.db") as backup:
            db.backup(backup)
    os.chmod(destination / "source.db", 0o600)
    _private_write(destination / "active_timer.json", timer.read_bytes())
    manifest = {"synthetic": True, "source_revision": revision[0][0], "files": {}}
    for name in ("source.db", "active_timer.json"):
        manifest["files"][name] = _digest((destination / name).read_bytes())
    _private_write(destination / "manifest.json", _json(manifest).encode())
    return destination


def _target(url):
    import re

    from timetrace.db.hosted import hosted_engine, postgres_url

    if url is None:
        raise RuntimeError("An explicit synthetic PostgreSQL URL is required; no ambient fallback.")
    target = postgres_url("explicit synthetic target", url)
    if (
        target.host != "127.0.0.1"
        or target.database != "tt_spike"
        or not target.port
        or not re.fullmatch(
            r"-c search_path=spike_[a-f0-9]{32} -c statement_timeout=5000", target.query.get("options", "")
        )
        or set(target.query) != {"options"}
    ):
        raise RuntimeError("Rehearsal requires a dedicated loopback tt_spike schema; no cloud or fallback.")
    return hosted_engine(target)


def _tables(connection):
    from sqlalchemy import MetaData, Table

    from timetrace.db.hosted import HOSTED_TABLES, HOSTED_VERSION_TABLE, schema_tables

    if schema_tables(connection) != HOSTED_TABLES:
        raise RuntimeError("Hosted table inventory mismatch; no unaccounted tables may be omitted.")
    # These three hosted caches are generated from the native title. Never import
    # their bytes or relax native-column equality; PostgreSQL rebuilds them on write.
    inspected = MetaData()
    task = Table("task", inspected, autoload_with=connection)
    derived = {
        "launcher_title": "launcher_fold((title)::text)",
        "launcher_literal_grams": "launcher_grams(launcher_fold((title)::text))",
        "launcher_fuzzy_signatures": "launcher_signatures(launcher_fold((title)::text), 2)",
    }
    for name, expression in derived.items():
        column = task.c.get(name)
        if column is None or column.computed is None or not column.computed.persisted:
            raise RuntimeError("Hosted launcher cache is not a stored generated column.")
        if str(column.computed.sqltext) != expression:
            raise RuntimeError("Hosted launcher cache expression mismatch.")
    metadata = MetaData()
    Table("task", metadata, autoload_with=connection, include_columns=[c.name for c in task.c if c.name not in derived])
    metadata.reflect(connection, only=sorted(HOSTED_TABLES - {HOSTED_VERSION_TABLE}))
    return metadata


def _encode(value):
    from datetime import date, datetime

    if isinstance(value, datetime):
        return {"datetime": value.isoformat(timespec="microseconds")}
    if isinstance(value, date):
        return {"date": value.isoformat()}
    if isinstance(value, bytes):
        return {"bytes": value.hex()}
    raise TypeError("Unsupported rehearsal value")


def _rows(connection, table):
    return [dict(row) for row in connection.execute(table.select()).mappings()]


def _canonical(rows):
    return json.dumps(
        sorted(rows, key=lambda row: json.dumps(row, sort_keys=True, default=_encode)),
        sort_keys=True,
        separators=(",", ":"),
        default=_encode,
    )


def _inventory(rows):
    return {"count": len(rows), "sha256": _digest(_canonical(rows).encode())}


def _gate(state, receipts):
    if (
        not isinstance(state, dict)
        or state.get("version") != 2
        or type(state.get("revision")) is not int
        or state["revision"] < 0
        or not isinstance(state.get("timers"), dict)
        or "pending_operation" not in state
        or state["pending_operation"] is not None
        or state.get("idle_detection_enabled") is not False
        or any(row["file_finalized"] is not True for row in receipts)
    ):
        raise RuntimeError(
            "Unresolved timer/receipt or unsupported idle state: recover source explicitly; never replay."
        )
    # Validate v2 identities without creating a store, reading defaults or reconciling.
    for identity, timer in state["timers"].items():
        if (
            not isinstance(timer, dict)
            or timer.get("id") != identity
            or timer.get("state") not in {"running", "paused", "frozen", "stopped"}
            or not isinstance(timer.get("segments"), list)
            or not isinstance(timer.get("idle_gaps"), list)
        ):
            raise RuntimeError("Unresolved timer identity; preserve source for recovery.")
    _check_timer_receipts(state, receipts)


def _check_timer_receipts(state, receipts):
    snapshots = {}
    for receipt in receipts:
        try:
            after = json.loads(receipt["after_state_json"])
            result = json.loads(receipt["result_json"])
        except TypeError, ValueError:
            raise RuntimeError("Timer snapshot has ambiguous receipt evidence; preserve source for recovery.") from None
        if not isinstance(result, dict):
            raise RuntimeError("Timer snapshot has ambiguous receipt result evidence.")
        # Domain-only receipts use this sentinel and have unrelated resource revisions.
        if after == {}:
            if "timer" in result or "timer_store_revision" in result:
                raise RuntimeError("Timer snapshot has contradictory database-only receipt evidence.")
            continue
        before_revision, after_revision = receipt["before_revision"], receipt["after_revision"]
        if (
            not isinstance(after, dict)
            or after.get("version") != 2
            or type(before_revision) is not int
            or before_revision < 0
            or type(after_revision) is not int
            or after_revision != before_revision + 1
            or type(after.get("revision")) is not int
            or after["revision"] != after_revision
            or not isinstance(after.get("timers"), dict)
            or "pending_operation" not in after
            or after["pending_operation"] is not None
            or (
                "timer_store_revision" in result
                and (
                    type(result["timer_store_revision"]) is not int or result["timer_store_revision"] != after_revision
                )
            )
        ):
            raise RuntimeError("Timer snapshot has ambiguous receipt generations; preserve source for recovery.")
        if after_revision in snapshots:
            # The timer funnel advances once per operation, even for a no-op/selection.
            raise RuntimeError("Timer snapshot has ambiguous same-generation receipts; preserve source for recovery.")
        snapshots[after_revision] = after
    if snapshots:
        latest = max(snapshots)
        if state["revision"] < latest or (state["revision"] == latest and state != snapshots[latest]):
            raise RuntimeError(
                "Timer snapshot conflicts with finalized receipt evidence; preserve source for recovery."
            )
        # A later file generation can include file-only transitions. Old receipts are
        # a lower bound, not authority to replace that later state with saved JSON.


def _empty_target(connection, metadata):
    from sqlalchemy import text

    # Lock all installed native tables, including the timer row, before checking emptiness.
    connection.execute(
        text(
            "LOCK TABLE " + ", ".join('"' + t.name + '"' for t in metadata.sorted_tables) + " IN ACCESS EXCLUSIVE MODE"
        )
    )
    for table in metadata.sorted_tables:
        if table.name in {"taskstatus", "workspace_preferences", "hosted_timer_state"}:
            continue
        if connection.execute(table.select().limit(1)).first() is not None:
            raise RuntimeError("Import/restore requires an empty freshly migrated target.")
    state = connection.execute(metadata.tables["hosted_timer_state"].select()).mappings().one()["state"]
    if state != {"version": 2, "revision": 0, "timers": {}, "pending_operation": None, "idle_detection_enabled": False}:
        raise RuntimeError("Import/restore requires empty timer state.")
    pref = connection.execute(metadata.tables["workspace_preferences"].select()).mappings().one()
    if pref["revision"] != 1:
        raise RuntimeError("Import/restore requires empty Preferences history.")
    statuses = _rows(connection, metadata.tables["taskstatus"])
    expected_statuses = [
        ("To Do", False, False, "#2563eb"),
        ("Ongoing", False, False, "#d97706"),
        ("Scheduled", False, True, "#7c3aed"),
        ("Done", True, False, "#059669"),
        ("Backlog", False, False, "#64748b"),
    ]
    actual_statuses = [
        (row["name"], row["is_completed"], row["is_scheduled_trigger"], row["color"])
        for row in sorted(statuses, key=lambda row: row["position"])
    ]
    if actual_statuses != expected_statuses or any(
        row["is_hide_by_default"] != row["is_completed"] for row in statuses
    ):
        raise RuntimeError("Refusing modified bootstrap statuses; use a fresh target.")
    for name in ("taskstatus", "workspace_preferences", "hosted_timer_state"):
        connection.execute(metadata.tables[name].delete())


def _install(connection, metadata, rows):
    _empty_target(connection, metadata)
    for table in metadata.sorted_tables:
        batch = rows[table.name]
        if table.name == "task":
            # Parent FKs are immediate; source physical row order need not be topological.
            pending = {row["id"]: row for row in batch}
            inserted = set()
            while pending:
                ready = [row for row in pending.values() if row["parent_id"] is None or row["parent_id"] in inserted]
                if not ready:
                    raise RuntimeError("Task hierarchy is cyclic or has a missing parent.")
                connection.execute(table.insert(), ready)
                for row in ready:
                    inserted.add(row["id"])
                    del pending[row["id"]]
        elif batch:
            connection.execute(table.insert(), batch)
    for table in metadata.sorted_tables:
        if _canonical(_rows(connection, table)) != _canonical(rows[table.name]):
            raise RuntimeError("Exact import/restore verification failed; transaction rolled back.")


def import_snapshot(snapshot, url, *, preferences, stopped_synthetic=False):
    """Install the supported native cohort atomically; retain every excluded table in archive.

    Preferences are an explicit supported browser export, never inferred from host defaults.
    Signing/encryption keys are NOT read or imported by this operation.
    """
    if stopped_synthetic is not True:
        raise RuntimeError("An explicitly stopped synthetic source and target are required.")
    snapshot = Path(snapshot)
    manifest = json.loads((snapshot / "manifest.json").read_text())
    revision = manifest.get("source_revision")
    if manifest.get("synthetic") is not True or revision not in (SOURCE_REVISION, _PRE_STARTER_SOURCE_REVISION):
        raise RuntimeError("Invalid synthetic snapshot manifest.")
    for name in ("source.db", "active_timer.json"):
        if _digest((snapshot / name).read_bytes()) != manifest["files"][name]:
            raise RuntimeError("Snapshot integrity failure.")
    state = json.loads((snapshot / "active_timer.json").read_text())
    target = _target(url)
    try:
        return _install_sqlite_copy(snapshot / "source.db", revision, state, preferences, target)
    finally:
        target.dispose()


def _install_sqlite_copy(path, revision, state, preferences, target, *, verify_target=None):
    """Shared transactional installer; only offline callers may supply a prevalidated target."""
    from sqlalchemy import MetaData, create_engine
    from sqlalchemy.engine import URL

    from timetrace.core.workspace_preferences import WorkspacePreferences
    from timetrace.db.hosted import require_hosted_schema

    preferences = WorkspacePreferences.model_validate(preferences).model_dump()
    source_url = URL.create("sqlite", database=Path(path).resolve().as_uri(), query={"mode": "ro", "uri": "true"})
    source = create_engine(source_url)
    try:
        require_hosted_schema(target)
        with source.connect() as local, target.begin() as remote:
            if verify_target is not None:
                verify_target(remote)
            if local.exec_driver_sql("SELECT version_num FROM alembic_version").all() != [(revision,)]:
                raise RuntimeError("Snapshot revision mismatch.")
            local_metadata = MetaData()
            local_metadata.reflect(local)
            metadata = _tables(remote)
            rows = {}
            for table in metadata.sorted_tables:
                if table.name == "workspace_preferences":
                    rows[table.name] = [{"singleton": True, "revision": 1, "preferences": preferences}]
                elif table.name == "hosted_timer_state":
                    rows[table.name] = [{"id": 1, "state": state}]
                elif table.name == "dashboard_starter_state" and revision == _PRE_STARTER_SOURCE_REVISION:
                    if table.name in local_metadata.tables:
                        raise RuntimeError("Unexpected starter state in the pre-starter snapshot.")
                    rows[table.name] = [{"id": 1, "installed": False, "overview_id": None}]
                else:
                    source_table = local_metadata.tables[table.name]
                    if set(source_table.c.keys()) != set(table.c.keys()):
                        raise RuntimeError("Native schema mismatch; no columns may be discarded.")
                    rows[table.name] = _rows(local, source_table)
                    if table.name == "dashboard_starter_state" and not rows[table.name]:
                        # A transferred workspace is existing, even if Statistics was never opened.
                        rows[table.name] = [{"id": 1, "installed": False, "overview_id": None}]
            _gate(state, rows["mutation_operation"])
            archived = {
                name: _inventory(_rows(local, table))
                for name, table in local_metadata.tables.items()
                if name not in rows
            }
            _install(remote, metadata, rows)
            return {"imported": {name: _inventory(batch) for name, batch in rows.items()}, "archived": archived}
    finally:
        source.dispose()


def _cipher(key_file):
    import stat

    from cryptography.fernet import Fernet

    path = Path(key_file)
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600:
        raise RuntimeError("Supply a separate owner-only 0600 encryption key file, not a symlink.")
    return Fernet(path.read_bytes())


def backup_postgres(url, destination, key_file, *, stopped_synthetic=False):
    """Authenticated encrypted native-data backup; schema comes from pinned forward migrations.

    This is not a cluster/roles dump. Secrets and the complete excluded SQLite archive
    stay separately protected; neither runtime credentials nor signing keys enter this file.
    """
    if stopped_synthetic is not True:
        raise RuntimeError("An explicitly stopped synthetic target is required.")
    engine = _target(url)
    try:
        return _backup_native(engine, destination, key_file, identity={"synthetic": True})
    finally:
        engine.dispose()


def _backup_native(engine, destination, key_file, *, identity, verify_target=None):
    from sqlalchemy import text

    from timetrace.db.hosted import HOSTED_REVISION, require_hosted_schema

    cipher = _cipher(key_file)
    require_hosted_schema(engine)
    with engine.begin() as conn:
        conn.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
        if verify_target is not None:
            verify_target(conn)
        metadata = _tables(conn)
        rows = {table.name: _rows(conn, table) for table in metadata.sorted_tables}
    if identity.get("production_source"):
        _gate(rows["hosted_timer_state"][0]["state"], rows["mutation_operation"])
    payload = {"format": 1, "revision": HOSTED_REVISION, "rows": rows, **identity}
    data = json.dumps(payload, sort_keys=True, default=_encode).encode()
    _private_write(destination, cipher.encrypt(data))
    # Verify the actual written bytes, not just the pre-write plaintext.
    if cipher.decrypt(Path(destination).read_bytes()) != data:
        raise RuntimeError("Encrypted backup verification failed.")
    return {name: _inventory(batch) for name, batch in rows.items()}


def _open_native_backup(backup, key_file):
    from timetrace.db.hosted import HOSTED_REVISION

    payload = json.loads(_cipher(key_file).decrypt(Path(backup).read_bytes()))
    if payload.get("format") != 1 or payload.get("revision") != HOSTED_REVISION:
        raise RuntimeError("Backup format/release mismatch; use the exact qualified artifact.")
    return payload


def _open_backup(backup, key_file):
    payload = _open_native_backup(backup, key_file)
    if payload.get("synthetic") is not True or "production_source" in payload:
        raise RuntimeError("Backup format/release mismatch; use the exact qualified artifact.")
    return payload["rows"]


def restore_postgres(backup, url, key_file, *, stopped_synthetic=False):
    """Restore to a fresh migrated isolated PG target, never overwrite a live authority."""
    if stopped_synthetic is not True:
        raise RuntimeError("An explicitly stopped synthetic replacement is required.")
    rows = _open_backup(backup, key_file)
    engine = _target(url)
    try:
        return _restore_native(engine, rows)
    finally:
        engine.dispose()


def _restore_native(engine, rows, *, verify_target=None):
    from datetime import date, datetime

    from sqlalchemy import Date, DateTime

    from timetrace.db.hosted import require_hosted_schema

    _gate(rows["hosted_timer_state"][0]["state"], rows["mutation_operation"])
    require_hosted_schema(engine)
    with engine.begin() as conn:
        if verify_target is not None:
            verify_target(conn)
        metadata = _tables(conn)
        if set(rows) != set(metadata.tables):
            raise RuntimeError("Backup table inventory mismatch.")
        for table in metadata.sorted_tables:
            for row in rows[table.name]:
                if set(row) != set(table.c.keys()):
                    raise RuntimeError("Backup column inventory mismatch.")
                for column in table.c:
                    value = row[column.name]
                    if value is not None and isinstance(column.type, DateTime):
                        row[column.name] = datetime.fromisoformat(value["datetime"])
                    elif value is not None and isinstance(column.type, Date):
                        row[column.name] = date.fromisoformat(value["date"])
        _install(conn, metadata, rows)
    return {name: _inventory(batch) for name, batch in rows.items()}


def rollback_accounting(baseline, latest, key_file):
    """Account for ALL table changes since cutover, not just new work or a receipt suffix.

    Restore latest to a replacement PG authority and verify public readbacks before
    reopening writes. Baseline is for comparison only, not permission to lose changes.
    """
    return _compare_native_rows(_open_backup(baseline, key_file), _open_backup(latest, key_file))


def _compare_native_rows(before, after):
    result = {}
    for name in sorted(set(before) | set(after)):

        def keyed(rows):
            return {str(row.get("id", row.get("operation_id", row.get("singleton")))): row for row in rows}

        old, new = keyed(before.get(name, [])), keyed(after.get(name, []))
        result[name] = {
            "added": sorted(new.keys() - old.keys()),
            "removed": sorted(old.keys() - new.keys()),
            "changed": sorted(key for key in old.keys() & new.keys() if old[key] != new[key]),
        }
    return result


def protect_file(source, destination, key_file):
    """Protect an explicitly named archive/key separately; never discover sibling secrets."""
    import stat

    path = Path(source)
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600:
        raise RuntimeError("Archive/key input must be an owner-only 0600 regular file.")
    data = path.read_bytes()
    cipher = _cipher(key_file)
    _private_write(destination, cipher.encrypt(data))
    if cipher.decrypt(Path(destination).read_bytes()) != data:
        raise RuntimeError("Protected file verification failed.")


def recover_file(source, destination, key_file):
    """Explicit exclusive 0600 recovery, separate from database restore and runtime env."""
    _private_write(destination, _cipher(key_file).decrypt(Path(source).read_bytes()))
