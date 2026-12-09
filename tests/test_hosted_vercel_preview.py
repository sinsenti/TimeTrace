import csv
import io
import json
import shutil
import subprocess
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from runpy import run_path
from unittest.mock import Mock
from zoneinfo import ZoneInfo

import pytest
from certifi import where
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine

import timetrace.hosted_preview as entrypoint
from timetrace.db.hosted import hosted_engine, neon_preview_direct_url
from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import Session as SavedSession
from timetrace.hosted import create_hosted_app
from timetrace.preview_seed import _seed_postgres

HOST = "timetrace-synthetic.vercel.app"
ORIGIN = f"https://{HOST}"
DIRECT = "ep-synthetic.us-east-2.aws.neon.tech"
ROOT = Path(__file__).resolve().parents[1]
GIT_APP = ROOT / "deploy/vercel/git_app.py"
RUNTIME_URL = (
    "postgresql://timetrace_runtime:fake@ep-synthetic-pooler.us-east-2.aws.neon.tech/"
    "timetrace_preview?sslmode=verify-full&channel_binding=require"
)


@pytest.fixture(autouse=True)
def preview_settings(monkeypatch):
    monkeypatch.delenv("VERCEL_GIT_PROVIDER", raising=False)
    monkeypatch.delenv("VERCEL_GIT_COMMIT_REF", raising=False)
    for key, value in {
        "VERCEL": "1",
        "VERCEL_ENV": "preview",
        "VERCEL_TARGET_ENV": "preview",
        "VERCEL_URL": HOST,
        "TIMETRACE_PREVIEW_ENABLED": "1",
        "TIMETRACE_HOSTED_DATABASE_URL": RUNTIME_URL,
    }.items():
        monkeypatch.setenv(key, value)


@pytest.fixture
def full_preview_settings(monkeypatch):
    monkeypatch.delenv("TIMETRACE_HOSTED_MIGRATION_URL", raising=False)
    for key, value in {
        "VERCEL_GIT_PROVIDER": "github",
        "VERCEL_GIT_REPO_OWNER": "sinsenti",
        "VERCEL_GIT_REPO_SLUG": "TimeTrace",
        "VERCEL_GIT_COMMIT_REF": "dev",
        "VERCEL_GIT_COMMIT_SHA": "a" * 40,
        "TIMETRACE_FULL_PREVIEW_ENABLED": "1",
        "TIMETRACE_HOSTED_CORRECTION_SECRET": "synthetic-test-signing-secret-not-for-deploy",
        "TIMETRACE_FULL_PREVIEW_DATABASE_URL": RUNTIME_URL.replace(
            "timetrace_preview", "timetrace_full_preview"
        ).replace("timetrace_runtime", "timetrace_full_runtime"),
    }.items():
        monkeypatch.setenv(key, value)


@pytest.fixture
def assets(tmp_path):
    # Put the Git entry alongside a small stand-in for Vite's output. Run the real packager;
    # the opt-in Chromium probe covers the actual Vite output and its lazy chunks.
    shutil.copyfile(GIT_APP, tmp_path / "git_app.py")
    root = tmp_path / "workspace-assets"
    chunks = root / "react-agenda/assets"
    chunks.mkdir(parents=True)
    (chunks / "entry.js").write_text("export {};", encoding="utf-8")
    (chunks / "lazy.js").write_text("export const loaded = true;", encoding="utf-8")
    (chunks / "entry.css").write_text("body {}", encoding="utf-8")
    (chunks.parent / "index.html").write_text(
        '<head><script src="/static/react-agenda/assets/entry.js"></script>'
        '<script src="/static/js/history_export.js?v=ledger92"></script>'
        '<link href="/static/react-agenda/assets/entry.css" rel="stylesheet"></head>',
        encoding="utf-8",
    )
    subprocess.run(
        [
            sys.executable,
            "-P",
            str(ROOT / "src/timetrace/preview_assets.py"),
            str(ROOT / "src/timetrace/interfaces/api/static"),
            str(root),
        ],
        check=True,
    )
    return root


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("VERCEL", ""),
        ("VERCEL_ENV", "production"),
        ("VERCEL_GIT_PROVIDER", "github"),
        ("VERCEL_GIT_COMMIT_REF", "feature/untrusted"),
        ("VERCEL_TARGET_ENV", "production"),
        ("VERCEL_URL", "timetrace.example.com"),
        ("TIMETRACE_PREVIEW_ENABLED", ""),
        ("TIMETRACE_HOSTED_DATABASE_URL", ""),
        ("TIMETRACE_HOSTED_DATABASE_URL", RUNTIME_URL.replace("-pooler", "")),
        ("TIMETRACE_HOSTED_DATABASE_URL", RUNTIME_URL.replace("timetrace_runtime", "neondb_owner")),
        ("TIMETRACE_HOSTED_DATABASE_URL", RUNTIME_URL.replace("verify-full", "require")),
        ("TIMETRACE_HOSTED_DATABASE_URL", RUNTIME_URL + "&host=invalid.test"),
    ],
)
def test_preview_disabled_by_default_and_outside_dedicated_preview(monkeypatch, name, value):
    monkeypatch.setenv(name, value)
    with TestClient(entrypoint.create_preview_app()) as client:
        assert client.get("/health").status_code == 503
        assert client.get("/timers").status_code == 404
        assert client.post("/timers", json={"operation_id": "not-executed"}).status_code == 404


def test_git_entrypoint_requires_commit_ref_even_without_provider_metadata():
    with TestClient(entrypoint.create_preview_app(require_git_branch=True)) as client:
        assert client.get("/health").status_code == 503
        assert client.get("/timers").status_code == 404


@pytest.mark.parametrize("git_connected", [False, True])
def test_preview_schema_checked_before_first_request_without_lifespan_and_after_transient_error(
    monkeypatch, git_connected
):
    if git_connected:
        monkeypatch.setenv("VERCEL_GIT_PROVIDER", "github")
        monkeypatch.setenv("VERCEL_GIT_COMMIT_REF", "dev")
    check = Mock(side_effect=[RuntimeError("private synthetic detail"), None])
    monkeypatch.setattr("timetrace.hosted.require_hosted_schema", check)
    with TestClient(entrypoint.create_preview_app(require_git_branch=git_connected)) as client:
        check.assert_not_called()
        for headers in (
            {"origin": "https://different.example"},
            {"origin": "null"},
            {"origin": ORIGIN, "sec-fetch-site": "same-site"},
        ):
            assert client.post("/timers", json={"operation_id": "not-executed"}, headers=headers).status_code == 403
        assert client.post("/timers", content="{}", headers={"content-type": "text/plain"}).status_code == 403
        check.assert_not_called()
        failed = client.get("/health")
        assert failed.status_code == 503
        assert failed.json() == {"detail": "Preview unavailable."}
        assert failed.headers["cache-control"] == "no-store"
        assert client.get("/health").json() == {"status": "ok"}
        assert check.call_count == 2
        assert client.post("/timers", json={}, headers={"origin": ORIGIN}).status_code == 422
        assert client.get("/docs").status_code == 404
        assert check.call_count == 2


@pytest.mark.usefixtures("full_preview_settings")
@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("VERCEL", ""),
        ("VERCEL_ENV", "production"),
        ("VERCEL_TARGET_ENV", "staging"),
        ("VERCEL_URL", "timetrace.vercel.app.other.invalid"),
        ("VERCEL_GIT_PROVIDER", ""),
        ("VERCEL_GIT_REPO_OWNER", "fork"),
        ("VERCEL_GIT_REPO_SLUG", "other"),
        ("VERCEL_GIT_COMMIT_REF", ""),
        ("VERCEL_GIT_COMMIT_REF", "main"),
        ("VERCEL_GIT_COMMIT_SHA", ""),
        ("TIMETRACE_FULL_PREVIEW_ENABLED", ""),
        ("TIMETRACE_FULL_PREVIEW_DATABASE_URL", ""),
        ("TIMETRACE_FULL_PREVIEW_DATABASE_URL", RUNTIME_URL),
        ("TIMETRACE_FULL_PREVIEW_DATABASE_URL", RUNTIME_URL.replace("-pooler", "")),
        ("TIMETRACE_HOSTED_CORRECTION_SECRET", ""),
        ("TIMETRACE_HOSTED_MIGRATION_URL", ""),
        ("TIMETRACE_PRODUCTION_DATABASE_URL", ""),
    ],
)
def test_git_full_preview_requires_trusted_metadata_and_separate_settings(monkeypatch, assets, key, value):
    monkeypatch.setenv(key, value)
    check = Mock()
    monkeypatch.setattr("timetrace.hosted.require_hosted_schema", check)
    with TestClient(run_path(str(assets.parent / "git_app.py"))["app"]) as client:
        assert client.get("/health").status_code == 503
        assert client.get("/timers").status_code == 404
        assert client.get("/tasks").status_code == 404
        check.assert_not_called()


@pytest.mark.usefixtures("full_preview_settings")
@pytest.mark.parametrize(
    "missing", ["workspace-manifest.json", "js/task_launcher.js", "js/history_export.js", "react-agenda/assets/lazy.js"]
)
def test_git_full_preview_refuses_incomplete_artifact(assets, missing):
    (assets / missing).unlink()
    with TestClient(run_path(str(assets.parent / "git_app.py"))["app"]) as client:
        assert client.get("/health").status_code == 503
        assert client.get("/tasks").status_code == 404
        assert client.get("/api/tasks").status_code == 404


@pytest.mark.usefixtures("full_preview_settings")
def test_preview_startup_timing_is_opt_in_and_does_not_repeat_warm_checks(monkeypatch, assets, capsys):
    attempts = []

    def check(_engine, *, require_starters, on_connect=None):
        attempts.append(require_starters)
        if on_connect is not None:
            on_connect(3_500_000)
        if len(attempts) == 1:
            raise RuntimeError("Private failure detail must never enter timing logs.")

    monkeypatch.setattr("timetrace.hosted.require_hosted_schema", check)
    monkeypatch.setenv("TIMETRACE_PREVIEW_STARTUP_TIMING", "1")
    entry = assets.parent / "git_app.py"
    app = run_path(str(entry))["app"]
    assert attempts == []
    with TestClient(app, base_url=ORIGIN) as client:
        assert client.get("/health").status_code == 503
        assert client.get("/health").status_code == 200
        assert client.get("/health").status_code == 200
    assert attempts == [True, True]
    printed = capsys.readouterr().out
    events = [
        json.loads(line.split(" ", 1)[1]) for line in printed.splitlines() if line.startswith("tt-preview-startup ")
    ]
    startup, failure, success = events
    assert set(startup) == {"phase", "entry_to_factory_ms", "factory_ms"} and startup["phase"] == "construct"
    assert set(success) == {"phase", "ok", "readiness_ms", "connect_ms"} and success["phase"] == "readiness"
    assert [failure["ok"], success["ok"]] == [False, True]
    assert [failure["connect_ms"], success["connect_ms"]] == [3.5, 3.5]
    assert "Private failure detail" not in printed

    monkeypatch.setenv("VERCEL_GIT_COMMIT_REF", "main")
    assert TestClient(run_path(str(entry))["app"]).get("/health").status_code == 503
    monkeypatch.setenv("VERCEL_GIT_COMMIT_REF", "dev")
    monkeypatch.delenv("TIMETRACE_PREVIEW_STARTUP_TIMING")
    with TestClient(run_path(str(entry))["app"], base_url=ORIGIN) as client:
        assert client.get("/health").status_code == 200
    assert "tt-preview-startup " not in capsys.readouterr().out


@pytest.mark.usefixtures("full_preview_settings")
@pytest.mark.parametrize("schema", ["missing", "wrong revision", "matching"])
def test_git_artifact_checks_real_schema_before_serving_workspace(pg_engine, assets, monkeypatch, schema, capsys):
    if schema != "missing":
        migrate_hosted(pg_engine.url)
        if schema == "wrong revision":
            with pg_engine.begin() as conn:
                conn.exec_driver_sql("UPDATE timetrace_hosted_version SET version_num = 'wrong'")
    if schema == "matching":
        _seed_postgres(pg_engine.url, date(2025, 1, 2), ZoneInfo("UTC"))
        monkeypatch.setenv("TIMETRACE_PREVIEW_STARTUP_TIMING", "1")
    # Replace only the Neon connection boundary with our real disposable PostgreSQL fixture.
    monkeypatch.setattr("timetrace.hosted.hosted_engine", lambda _url: hosted_engine(pg_engine.url))
    app = run_path(str(assets.parent / "git_app.py"))["app"]
    with TestClient(app, base_url=ORIGIN) as client:
        if schema != "matching":
            for path in ("/health", "/agenda-preview", "/static/react-agenda/assets/lazy.js", "/api/tasks"):
                response = client.get(path)
                assert response.status_code == 503
                assert response.json() == {"detail": "Preview unavailable."}
                assert response.headers["cache-control"] == "no-store"
            return
        assert client.get("/", follow_redirects=False).headers["location"] == "/agenda-preview"
        shell = client.get("/agenda-preview")
        assert shell.status_code == 200 and 'content="hosted-native-plans"' in shell.text
        assert "/static/js/history_export.js?v=ledger92" in shell.text
        assert client.get("/static/js/history_export.js").status_code == 200
        export = "/api/agenda/history-export/preview"
        scope = {"start_date": "2000-04-02", "end_date": "2000-04-02", "timezone": "America/New_York"}
        assert client.post(export, json=scope).status_code == 403
        response = client.post(export, json=scope, headers={"origin": ORIGIN, "sec-fetch-site": "same-origin"})
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["rows"] == []
        chunk = client.get("/static/react-agenda/assets/lazy.js")
        assert chunk.text == "export const loaded = true;"
        assert chunk.headers["cache-control"] == "no-store"
        assert client.get("/static/workspace-manifest.json").status_code == 404
        for path in ("/google-calendar/status", "/api/ai/status", "/analytics/sql", "/docs", "/idle/status"):
            assert client.get(path).status_code == 404
    records = [
        json.loads(line.split(" ", 1)[1])
        for line in capsys.readouterr().out.splitlines()
        if line.startswith("tt-preview-startup ")
    ]
    assert [row["phase"] for row in records] == ["construct", "readiness"]
    assert records[1]["ok"] and 0 <= records[1]["connect_ms"] <= records[1]["readiness_ms"]


@pytest.mark.usefixtures("full_preview_settings")
def test_full_preview_waits_for_explicit_starters_and_never_resurrects_deleted_boards(pg_engine, assets, monkeypatch):
    migrate_hosted(pg_engine.url)
    monkeypatch.setattr("timetrace.hosted.hosted_engine", lambda _url: hosted_engine(pg_engine.url))

    def opening():
        return TestClient(run_path(str(assets.parent / "git_app.py"))["app"], base_url=ORIGIN)

    with opening() as client:
        for path in ("/health", "/stats-preview", "/static/react-agenda/assets/lazy.js", "/api/dashboards"):
            refused = client.get(path)
            assert refused.status_code == 503
            assert refused.headers["cache-control"] == "no-store"
        assert client.post("/api/tasks", headers={"origin": ORIGIN}, json={"title": "Too early"}).status_code == 503
        # Operator provisioning succeeds on the same fresh target: denied requests wrote nothing.
        _seed_postgres(pg_engine.url, date(2025, 1, 2), ZoneInfo("UTC"))
        assert client.get("/health").status_code == 200
        boards = client.get("/api/dashboards").json()
        assert {board["name"] for board in boards} >= {
            "Overview",
            "Focus & Activity",
            "Planning & Estimates",
            "Habits & Reviews",
        }
        for board in boards:
            deleted = client.delete(f"/api/dashboards/{board['id']}", headers={"origin": ORIGIN})
            assert deleted.status_code == 204, deleted.text
    with opening() as client:
        assert client.get("/health").status_code == 200
        assert client.get("/api/dashboards").json() == []


@pytest.mark.usefixtures("full_preview_settings")
@pytest.mark.parametrize("prefix", ["\\" * 3400, "🧪" * 1600], ids=["escaping", "multibyte"])
def test_packaged_history_export_bounds_serialized_json_and_keeps_exact_selection(
    pg_engine, plan_runtime_url, assets, monkeypatch, prefix
):
    _seed_postgres(pg_engine.url, date(2000, 4, 2), ZoneInfo("UTC"))
    # Both raw artifact pairs are below 4 MiB; JSON escapes and repeats notes, encoded as UTF-8.
    note = prefix + 'é🧪\n"' * 40
    with Session(pg_engine) as db, db.begin():
        start = datetime(2001, 1, 2, 1)
        rows = [
            SavedSession(
                start_time=start + timedelta(minutes=i),
                end_time=start + timedelta(minutes=i + 1),
                kind="recorded_work",
                provenance="manual",
                notes=note,
                duration_seconds=60,
            )
            for i in range(220)
        ]
        db.add_all(rows)
        first_id = rows[0].id
    monkeypatch.setattr("timetrace.hosted.hosted_engine", lambda _url: hosted_engine(plan_runtime_url))
    app = run_path(str(assets.parent / "git_app.py"))["app"]
    path = "/api/agenda/history-export/preview"
    scope = {"start_date": "2001-01-02", "end_date": "2001-01-02", "timezone": "UTC", "mode": "filtered"}
    headers = {"origin": ORIGIN, "sec-fetch-site": "same-origin"}
    with TestClient(app, base_url=ORIGIN) as client:
        refused = client.post(path, headers=headers, json=scope)
        assert refused.status_code == 400, (
            f"unexpected {refused.status_code} with {len(refused.content):,} wire bytes / {len(refused.text):,} chars"
        )
        assert refused.headers["cache-control"] == "no-store"
        assert set(refused.json()) == {"detail"}
        assert "response limit" in refused.json()["detail"]
        assert "narrow dates or filters" in refused.json()["detail"]
        selected = client.post(path, headers=headers, json={**scope, "mode": "selected", "selected_ids": [first_id]})
        assert selected.status_code == 200
        assert selected.headers["cache-control"] == "no-store"
        assert int(selected.headers["content-length"]) == len(selected.content) < 4_000_000
        assert len(selected.content) > len(selected.text)  # Actual UTF-8 bytes, not character count.
        body = selected.json()
        assert [row["id"] for row in body["rows"]] == [first_id]
        assert body["rows"][0]["note"] == note
        assert [row["note"] for row in csv.DictReader(io.StringIO(body["csv"]["content"]))] == [note]
        assert "é🧪&#10;&quot;" in body["markdown"]["content"]
        assert all(len(body[k]["content"].encode()) == body[k]["byte_count"] for k in ("csv", "markdown"))


def test_full_preview_allows_same_origin_bodyless_delete_without_loosening_writes(pg_engine, tmp_path):
    migrate_hosted(pg_engine.url)
    _seed_postgres(pg_engine.url, date(2025, 1, 2), ZoneInfo("UTC"))
    app = create_hosted_app(pg_engine.url, preview_origin=ORIGIN, workspace_ui=True, workspace_assets=tmp_path)
    same_origin = {"origin": ORIGIN, "sec-fetch-site": "same-origin"}
    with TestClient(app, base_url=ORIGIN) as client:
        created = client.post("/api/tasks", headers=same_origin, json={"title": "Synthetic disposable task"})
        assert created.status_code == 201
        url = f"/api/tasks/{created.json()['id']}"
        condition = {"if-match": client.get(url).headers["etag"]}
        for headers, kwargs in (
            ({}, {}),
            ({"origin": "https://other.invalid"}, {}),
            ({**same_origin, "sec-fetch-site": "cross-site"}, {}),
            (same_origin, {"content": b"not empty"}),
            ({**same_origin, "content-type": "text/plain"}, {}),
        ):
            refused = client.request("DELETE", url, headers={**condition, **headers}, **kwargs)
            assert refused.status_code == 403
            assert refused.headers["cache-control"] == "no-store"
        assert client.put(url, headers={**condition, **same_origin}).status_code == 403
        assert client.post("/api/tasks", json={"title": "Not accepted without origin"}).status_code == 403
        assert client.get(url).status_code == 200
        assert client.delete(url, headers=same_origin).status_code == 409  # Still requires If-Match.
        assert client.delete(url, headers={**same_origin, **condition}).status_code == 204
        assert client.get(url).status_code == 404


def test_neon_operator_url_requires_matching_dedicated_direct_endpoint():
    raw = f"postgresql://preview_owner:fake@{DIRECT}/timetrace_preview?sslmode=require"
    url = neon_preview_direct_url(raw, DIRECT)
    assert url.query == {"sslmode": "verify-full", "sslrootcert": where()}
    for wrong in (
        raw.replace("timetrace_preview", "neondb"),
        raw.replace("preview_owner", "timetrace_runtime"),
        raw.replace("synthetic", "another"),
        raw + "&host=elsewhere.test",
    ):
        with pytest.raises(RuntimeError, match="dedicated Neon preview"):
            neon_preview_direct_url(wrong, DIRECT)
    full = raw.replace("timetrace_preview", "timetrace_full_preview")
    with pytest.raises(RuntimeError, match="dedicated Neon preview"):
        neon_preview_direct_url(full, DIRECT)
    with pytest.raises(RuntimeError, match="dedicated Neon preview"):
        neon_preview_direct_url(raw, DIRECT, full_preview=True)
    assert neon_preview_direct_url(full, DIRECT, full_preview=True).query["sslmode"] == "verify-full"
    with pytest.raises(RuntimeError, match="dedicated Neon preview"):
        neon_preview_direct_url(full.replace("preview_owner", "timetrace_full_runtime"), DIRECT, full_preview=True)
    pooled = DIRECT.replace("synthetic", "synthetic-pooler")
    with pytest.raises(RuntimeError, match="dedicated Neon preview"):
        neon_preview_direct_url(raw.replace(DIRECT, pooled), pooled)
