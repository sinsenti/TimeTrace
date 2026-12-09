"""Production configuration checks with fictional metadata and no database connections."""

import json
from pathlib import Path
from runpy import run_path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from test_hosted_cutover import _DIRECT, _PREFS
from test_hosted_cutover import _URL as INSTALLER_URL
from test_hosted_cutover import fake_frozen_archive as fake_frozen_archive
from test_hosted_vercel_preview import assets as assets
from test_postgres_spike import pg_engine as pg_engine

import timetrace.hosted_production as production
from timetrace.db import hosted_cutover
from timetrace.db.hosted_migrate import migrate_hosted

_HOST = "timetrace-production-test.vercel.app"
_POOLER = "ep-synthetic-production-pooler.eu-central-1.aws.neon.tech"
_URL = f"postgresql://timetrace_production_runtime:synthetic@{_POOLER}/timetrace_production?sslmode=verify-full"


@pytest.fixture
def production_settings(monkeypatch):
    variables = {
        "VERCEL": "1",
        "VERCEL_ENV": "production",
        "VERCEL_TARGET_ENV": "production",
        "VERCEL_GIT_PROVIDER": "github",
        "VERCEL_GIT_REPO_OWNER": "sinsenti",
        "VERCEL_GIT_REPO_SLUG": "timetrace",
        "VERCEL_GIT_COMMIT_REF": "main",
        "VERCEL_GIT_COMMIT_SHA": "a" * 40,
        "VERCEL_PROJECT_PRODUCTION_URL": _HOST,
        "TIMETRACE_PRODUCTION_HOST": _HOST,
        "TIMETRACE_PRODUCTION_POOLER_HOST": _POOLER,
        "TIMETRACE_PRODUCTION_ENABLED": "1",
        "TIMETRACE_PRODUCTION_DATABASE_URL": _URL,
        "TIMETRACE_HOSTED_CORRECTION_SECRET": "f" * 32,
    }
    for key in production._DISALLOWED_ENV:
        monkeypatch.delenv(key, raising=False)
    for key, value in variables.items():
        monkeypatch.setenv(key, value)


@pytest.fixture
def gate(monkeypatch, tmp_path, production_settings):
    monkeypatch.setattr(production, "workspace_assets_ready", lambda assets: assets == tmp_path)
    calls = []

    def compose(url, **options):
        calls.append((url, options))
        app = FastAPI()

        @app.get("/health")
        def health():
            return {"status": "ok"}

        return app

    monkeypatch.setattr(production, "create_hosted_app", compose)
    return tmp_path, calls


def test_production_constructs_only_for_the_canonical_host(gate):
    assets, calls = gate
    app = production.create_production_app(assets)
    [(url, options)] = calls
    assert url.host == _POOLER
    assert url.query["sslmode"] == "verify-full" and url.query["sslrootcert"]
    assert options == {
        "preview_origin": f"https://{_HOST}",
        "workspace_ui": True,
        "workspace_assets": assets,
        "require_imported_workspace": True,
    }
    assert TestClient(app, base_url=f"https://{_HOST}").get("/health").json() == {"status": "ok"}
    assert TestClient(app, base_url="https://immutable-deploy.vercel.app").get("/health").status_code == 400


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("VERCEL", None),
        ("VERCEL_ENV", "preview"),
        ("VERCEL_TARGET_ENV", "preview"),
        ("VERCEL_GIT_PROVIDER", None),
        ("VERCEL_GIT_REPO_OWNER", "wrong-owner"),
        ("VERCEL_GIT_REPO_SLUG", "wrong-repo"),
        ("VERCEL_GIT_COMMIT_REF", "dev"),
        ("VERCEL_GIT_COMMIT_SHA", "short"),
        ("VERCEL_PROJECT_PRODUCTION_URL", "different.vercel.app"),
        ("TIMETRACE_PRODUCTION_HOST", f"https://{_HOST}"),
        ("TIMETRACE_PRODUCTION_POOLER_HOST", "ep-synthetic-production.eu-central-1.aws.neon.tech"),
        ("TIMETRACE_PRODUCTION_ENABLED", None),
        ("TIMETRACE_HOSTED_CORRECTION_SECRET", "too short"),
        ("TIMETRACE_PRODUCTION_DATABASE_URL", None),
        ("TIMETRACE_PRODUCTION_DATABASE_URL", _URL.replace(_POOLER, "ep-other-pooler.eu-central-1.aws.neon.tech")),
        ("TIMETRACE_PRODUCTION_DATABASE_URL", _URL.replace("/timetrace_production?", "/timetrace_full_preview?")),
        ("TIMETRACE_PRODUCTION_DATABASE_URL", _URL.replace("timetrace_production_runtime", "timetrace_full_runtime")),
        ("TIMETRACE_PRODUCTION_DATABASE_URL", _URL.replace("verify-full", "require")),
        ("TIMETRACE_PRODUCTION_DATABASE_URL", _URL + "&options=-c+search_path%3Dwrong"),
        ("TIMETRACE_HOSTED_MIGRATION_URL", ""),
        ("TIMETRACE_FULL_PREVIEW_DATABASE_URL", ""),
        ("TIMETRACE_FULL_PREVIEW_ENABLED", "0"),
    ],
)
def test_production_refuses_incomplete_or_mixed_config(gate, monkeypatch, name, value):
    assets, calls = gate
    if value is None:
        monkeypatch.delenv(name)
    else:
        monkeypatch.setenv(name, value)
    client = TestClient(production.create_production_app(assets))
    response = client.get("/health")
    assert response.status_code == 503
    assert response.json() == {"detail": "Production unavailable."}
    assert response.headers["cache-control"] == "no-store"
    assert not calls


def test_git_function_exclusions_fit_vercel_project_schema():
    root = Path(__file__).resolve().parents[1]
    config = json.loads((root / "vercel.json").read_text())
    assert len(config["functions"]["deploy/vercel/git_app.py"]["excludeFiles"]) <= 256


def test_production_refuses_missing_seal(gate):
    assets, calls = gate
    assert TestClient(production.create_production_app(assets / "unsealed")).get("/health").status_code == 503
    assert not calls


def test_git_entrypoint_dispatches_only_matching_production_configuration(gate, monkeypatch, capsys):
    _, calls = gate
    monkeypatch.setenv("TIMETRACE_PREVIEW_STARTUP_TIMING", "1")
    entrypoint = Path(__file__).resolve().parents[1] / "deploy/vercel/git_app.py"
    monkeypatch.setattr(
        production, "workspace_assets_ready", lambda assets: assets == entrypoint.with_name("workspace-assets")
    )
    app = run_path(str(entrypoint))["app"]
    assert TestClient(app, base_url=f"https://{_HOST}").get("/health").status_code == 200
    assert len(calls) == 1
    monkeypatch.setenv("VERCEL_TARGET_ENV", "preview")
    app = run_path(str(entrypoint))["app"]
    assert TestClient(app).get("/health").status_code == 503
    assert len(calls) == 1
    assert "tt-preview-startup " not in capsys.readouterr().out


@pytest.mark.usefixtures("production_settings")
def test_production_serves_the_imported_workspace_without_seeding_starters(
    assets, pg_engine, monkeypatch, fake_frozen_archive, tmp_path
):
    from timetrace.db.hosted import hosted_engine

    monkeypatch.setattr("timetrace.hosted.hosted_engine", lambda _url: hosted_engine(pg_engine.url))
    app = run_path(str(assets.parent / "git_app.py"))["app"]
    with TestClient(app, base_url=f"https://{_HOST}") as client:
        assert client.get("/agenda-preview").status_code == 503
        migrate_hosted(pg_engine.url)
        assert client.get("/agenda-preview").status_code == 503
        archive, key_file, _, _ = fake_frozen_archive
        monkeypatch.setattr(hosted_cutover, "_production_engine", lambda *_: hosted_engine(pg_engine.url))
        monkeypatch.setattr(hosted_cutover, "_verify_session", lambda _: None)
        ledger = hosted_cutover.import_production_archive(
            archive,
            key_file,
            url=INSTALLER_URL,
            direct_host=_DIRECT,
            preferences=_PREFS,
            scratch=tmp_path,
            stopped=True,
        )
        assert ledger["imported"]["dashboard"]["count"] == 0
        assert client.get("/health").status_code == 200
        assert client.get("/agenda-preview").status_code == 200
        assert client.get("/static/react-agenda/assets/lazy.js").status_code == 200
        assert client.get("/api/workspace/preferences").json()["preferences"] == _PREFS
        assert client.post("/timers", json={}, headers={"origin": "https://different.vercel.app"}).status_code == 403
    with TestClient(app, base_url="https://immutable-deploy.vercel.app") as client:
        assert client.get("/agenda-preview").status_code == 400
