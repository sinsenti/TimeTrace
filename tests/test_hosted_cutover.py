"""Production-shaped import on fictional data and a disposable loopback cluster."""

import io
import json
import zipfile
from pathlib import Path

import psycopg
import pytest
from cryptography.fernet import Fernet
from sqlalchemy import create_engine, text
from sqlalchemy.exc import ProgrammingError
from test_hosted_rehearsal_155 import replacement as replacement
from test_hosted_rehearsal_155 import sqlite_source
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db import hosted_cutover as cutover
from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.hosted_rehearsal import _digest

_DIRECT = "ep-synthetic-production.eu-central-1.aws.neon.tech"
_URL = f"postgresql://timetrace_production_installer:synthetic@{_DIRECT}/timetrace_production?sslmode=verify-full"
_PREFS = {
    "appearance": "dark",
    "lightTheme": "stone",
    "theme": "nord",
    "defaultView": "timeGridWeek",
    "firstDayOfWeek": 0,
    "slotDuration": 30,
    "calendarDensity": 72,
    "autoScrollNow": False,
    "reportingTimezone": "America/New_York",
}


def test_production_installer_url_accepts_only_the_pinned_direct_target():
    url = cutover.production_install_url(_URL, _DIRECT)
    assert url.host == _DIRECT and url.query["sslrootcert"]
    for wrong in (
        None,
        _URL.replace(_DIRECT, "ep-other.eu-central-1.aws.neon.tech"),
        _URL.replace("timetrace_production_installer", "timetrace_production_runtime"),
        _URL.replace("/timetrace_production?", "/timetrace_full_preview?"),
        _URL.replace("verify-full", "require"),
        _URL + "&options=-c+search_path%3Dwrong",
    ):
        with pytest.raises(RuntimeError):
            cutover.production_install_url(wrong, _DIRECT)
    pooler = _DIRECT.replace(".eu-", "-pooler.eu-")
    with pytest.raises(RuntimeError, match="mismatched"):
        cutover.production_install_url(_URL.replace(_DIRECT, pooler), pooler)


@pytest.fixture
def fake_frozen_archive(tmp_path):
    source, timer = sqlite_source(tmp_path, revision="0032_google_calendar_actions")
    files = {"source.db": source.read_bytes(), "active_timer.json": timer.read_bytes()}
    manifest = {"source_revision": "0032_google_calendar_actions", "files": {k: _digest(v) for k, v in files.items()}}
    archive, key_file = tmp_path / "private.sealed", tmp_path / "private.key"
    key = Fernet.generate_key()
    key_file.write_bytes(key)
    key_file.chmod(0o600)
    plain = io.BytesIO()
    with zipfile.ZipFile(plain, "w") as z:
        for name, value in files.items():
            z.writestr(name, value)
        z.writestr("manifest.json", json.dumps(manifest))
    archive.write_bytes(Fernet(key).encrypt(plain.getvalue()))
    return archive, key_file, source, files["source.db"]


def test_import_old_encrypted_archive_checks_live_identity_and_refuses_overwrite(
    pg_engine, tmp_path, monkeypatch, fake_frozen_archive
):
    archive, key_file, source, frozen_bytes = fake_frozen_archive
    main = pg_engine.url.set(query={})
    admin = create_engine(main, isolation_level="AUTOCOMMIT")
    roles = ("owner", "installer", "backup", "runtime")
    with admin.connect() as conn:
        for role in roles:
            conn.execute(text(f"CREATE ROLE timetrace_production_{role} LOGIN PASSWORD 'synthetic-only'"))
        conn.execute(text("CREATE DATABASE timetrace_production OWNER timetrace_production_owner"))
    setup = main.set(database="timetrace_production", username="timetrace_production_owner")
    installer = setup.set(username="timetrace_production_installer")
    try:
        migrate_hosted(setup)
        owner = create_engine(setup)
        try:
            grants = Path(__file__).resolve().parents[1] / "deploy/vercel/production-grants.sql"
            sql = "\n".join(line for line in grants.read_text().splitlines() if not line.startswith("\\set "))
            with psycopg.connect(
                host=setup.host,
                port=setup.port,
                dbname=setup.database,
                user=setup.username,
                password=setup.password,
                autocommit=True,
            ) as conn:
                conn.execute(sql, prepare=False)

            def run():
                return cutover.import_production_archive(
                    archive, key_file, url=_URL, direct_host=_DIRECT, preferences=_PREFS, scratch=tmp_path, stopped=True
                )

            # Replace only the HTTPS/TLS connection boundary: the operator must still verify the real SQL identity.
            monkeypatch.setattr(cutover, "_production_engine", lambda *_: create_engine(setup))
            with pytest.raises(RuntimeError, match="session identity"):
                run()
            monkeypatch.setattr(cutover, "_production_engine", lambda *_: create_engine(installer))
            valid = archive.read_bytes()
            archive.write_bytes(b"not an authenticated archive")
            with pytest.raises(RuntimeError, match="authentication or integrity"):
                run()
            archive.write_bytes(valid)
            result = run()
            assert result["source_revision"] == "0032_google_calendar_actions"
            assert result["imported"]["taskstatus"]["count"] == 5
            assert "aisettings" in result["archived"]
            assert source.read_bytes() == frozen_bytes
            with pytest.raises(RuntimeError, match="empty"):
                run()
            backup = create_engine(setup.set(username="timetrace_production_backup"))
            runtime = create_engine(setup.set(username="timetrace_production_runtime"))
            try:
                with backup.connect() as conn:
                    assert conn.scalar(text("SELECT count(*) FROM taskstatus")) == 5
                    with pytest.raises(ProgrammingError):
                        conn.execute(text("UPDATE taskstatus SET color = NULL"))
                with runtime.connect() as conn, pytest.raises(ProgrammingError):
                    conn.execute(text("UPDATE timetrace_hosted_version SET version_num = 'wrong'"))
            finally:
                backup.dispose()
                runtime.dispose()
        finally:
            owner.dispose()
    finally:
        with admin.connect() as conn:
            conn.execute(text("DROP DATABASE timetrace_production WITH (FORCE)"))
            for role in roles:
                conn.execute(text(f"DROP ROLE timetrace_production_{role}"))
        admin.dispose()


def test_production_latest_backup_restores_accepted_work_on_a_separate_server(
    pg_engine, replacement, tmp_path, monkeypatch
):
    from fastapi.testclient import TestClient
    from test_hosted_manual_recording import reviewed

    from timetrace.hosted import create_hosted_app

    other_host = "ep-fictional-replacement.eu-central-1.aws.neon.tech"
    backup_url = _URL.replace("_installer", "_backup")
    replacement_url = _URL.replace(_DIRECT, other_host)
    migrate_hosted(pg_engine.url)
    migrate_hosted(replacement.url)

    def loopback(url, direct_host, *, role):
        cutover._production_url(url, direct_host, role=role)
        return create_engine(pg_engine.url if direct_host == _DIRECT else replacement.url)

    monkeypatch.setattr(cutover, "_production_engine", loopback)
    # Preserve the data-plane seam while translating the disposable cluster's role/schema names.
    monkeypatch.setattr(cutover, "_verify_session", lambda conn, **_: conn.execute(text("SELECT current_schema()")))
    key = tmp_path / "backup.key"
    key.write_bytes(Fernet.generate_key())
    key.chmod(0o600)
    baseline, latest = tmp_path / "baseline.enc", tmp_path / "latest.enc"
    for filename in (baseline, latest):
        if filename == latest:
            with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
                task = app.post("/api/tasks", json={"title": "Accepted after cutover"}).json()
                request = reviewed(
                    app,
                    {
                        "task_id": task["id"],
                        "start_time": "2025-01-02T09:00:00.123456Z",
                        "end_time": "2025-01-02T10:00:00.654321Z",
                    },
                )
                saved = app.post("/recorded-work", json=request)
                assert saved.status_code == 201
                work_path = "/recorded-work/" + saved.json()["id"]
                receipt_path = "/operations/recorded-work:" + request["operation_id"]
                work = app.get(work_path).json()
                receipt = app.get(receipt_path).json()
        cutover.backup_production(url=backup_url, direct_host=_DIRECT, destination=filename, key_file=key, stopped=True)
    assert b"Accepted after cutover" not in latest.read_bytes()
    ledger = cutover.production_rollback_accounting(baseline, latest, key)
    assert ledger["session"]["added"] == [work["id"]]
    with pytest.raises(RuntimeError, match="different"):
        cutover.restore_production(latest, key, url=_URL, direct_host=_DIRECT, stopped=True)
    with pytest.raises(RuntimeError, match="installer target"):
        cutover.restore_production(
            latest, key, url=backup_url.replace(_DIRECT, other_host), direct_host=other_host, stopped=True
        )
    cutover.restore_production(latest, key, url=replacement_url, direct_host=other_host, stopped=True)
    with TestClient(create_hosted_app(replacement.url, workspace_ui=True)) as restored:
        assert restored.get(work_path).json() == work
        assert restored.get(receipt_path).json() == receipt
