from unittest.mock import Mock

import pytest
from certifi import where
from fastapi.testclient import TestClient

import timetrace.hosted_preview as entrypoint
from timetrace.db.hosted import neon_preview_direct_url

HOST = "timetrace-synthetic.vercel.app"
ORIGIN = f"https://{HOST}"
DIRECT = "ep-synthetic.us-east-2.aws.neon.tech"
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
    pooled = DIRECT.replace("synthetic", "synthetic-pooler")
    with pytest.raises(RuntimeError, match="dedicated Neon preview"):
        neon_preview_direct_url(raw.replace(DIRECT, pooled), pooled)
