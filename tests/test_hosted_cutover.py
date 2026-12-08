"""Production-shaped import on fictional data and a disposable loopback cluster."""

import io
import json
import zipfile

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import create_engine, text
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


def test_import_old_encrypted_archive_checks_live_identity_and_refuses_overwrite(pg_engine, tmp_path, monkeypatch):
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
    main = pg_engine.url.set(query={})
    admin = create_engine(main, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text("CREATE DATABASE timetrace_production"))
        conn.execute(text("CREATE ROLE timetrace_production_installer LOGIN PASSWORD 'synthetic-only'"))
    setup = main.set(database="timetrace_production")
    installer = setup.set(username="timetrace_production_installer", password="synthetic-only")
    try:
        migrate_hosted(setup)
        owner = create_engine(setup)
        try:
            with owner.begin() as conn:
                conn.execute(
                    text(
                        "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public"
                        " TO timetrace_production_installer"
                    )
                )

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
            assert result["source_revision"] == manifest["source_revision"]
            assert result["imported"]["taskstatus"]["count"] == 5
            assert "aisettings" in result["archived"]
            assert source.read_bytes() == files["source.db"]
            with pytest.raises(RuntimeError, match="empty"):
                run()
        finally:
            owner.dispose()
    finally:
        with admin.connect() as conn:
            conn.execute(text("DROP DATABASE timetrace_production WITH (FORCE)"))
            conn.execute(text("DROP ROLE timetrace_production_installer"))
        admin.dispose()
