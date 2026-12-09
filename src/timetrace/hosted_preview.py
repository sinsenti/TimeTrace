"""Private Vercel Preview entrypoints. Vercel Authentication authenticates the owner."""

import os
import re
from pathlib import Path
from time import perf_counter_ns

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from timetrace.db.hosted import FULL_PREVIEW_DATABASE, FULL_PREVIEW_ROLE, postgres_url, with_verified_tls
from timetrace.hosted import create_hosted_app
from timetrace.preview_assets import workspace_assets_ready


def _disabled_preview() -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.get("/health")
    def disabled():
        return JSONResponse(
            status_code=503, content={"detail": "Preview unavailable."}, headers={"Cache-Control": "no-store"}
        )

    return app


def _vercel_preview_origin() -> str | None:
    hostname = os.getenv("VERCEL_URL", "")
    if (
        os.getenv("VERCEL") == "1"
        and os.getenv("VERCEL_ENV") == "preview"
        and os.getenv("VERCEL_TARGET_ENV") == "preview"
        and re.fullmatch(r"[a-z0-9][a-z0-9-]*\.vercel\.app", hostname)
    ):
        return f"https://{hostname}"
    return None


def _runtime_url(env: str, *, database: str, role: str):
    try:
        url = postgres_url(env)
    except RuntimeError:
        return None
    if (
        url.host
        and re.fullmatch(r"ep-[a-z0-9-]+-pooler\.[a-z0-9.-]+\.neon\.tech", url.host)
        and (url.database, url.username) == (database, role)
        and url.password
        and url.port in {None, 5432}
        and url.query.keys() <= {"sslmode", "channel_binding"}
        and url.query.get("sslmode") == "verify-full"
    ):
        return with_verified_tls(url)
    return None


def create_preview_app(*, require_git_branch: bool = False) -> FastAPI:
    """Keep the API-only fallback on its existing configuration and matched database."""
    origin = _vercel_preview_origin()
    git_ref = os.getenv("VERCEL_GIT_COMMIT_REF")
    trusted_git_ref = git_ref == "dev" or (
        not require_git_branch and git_ref is None and not os.getenv("VERCEL_GIT_PROVIDER")
    )
    if origin and trusted_git_ref and os.getenv("TIMETRACE_PREVIEW_ENABLED") == "1":
        url = _runtime_url("TIMETRACE_HOSTED_DATABASE_URL", database="timetrace_preview", role="timetrace_runtime")
        if url is not None:
            return create_hosted_app(url, preview_origin=origin)
    return _disabled_preview()


def create_full_preview_app(assets: Path, *, entry_ns: int | None = None) -> FastAPI:
    """Expose the qualified workspace only in protected Git-connected dev Preview."""
    factory_ns = perf_counter_ns()
    origin = _vercel_preview_origin()
    if (
        origin is None
        or os.getenv("VERCEL_GIT_PROVIDER") != "github"
        or os.getenv("VERCEL_GIT_REPO_OWNER", "").lower() != "sinsenti"
        or os.getenv("VERCEL_GIT_REPO_SLUG", "").lower() != "timetrace"
        or os.getenv("VERCEL_GIT_COMMIT_REF") != "dev"
        or not re.fullmatch(r"[a-f0-9]{40}", os.getenv("VERCEL_GIT_COMMIT_SHA", ""))
        or os.getenv("TIMETRACE_FULL_PREVIEW_ENABLED") != "1"
        or len(os.getenv("TIMETRACE_HOSTED_CORRECTION_SECRET", "").encode()) < 32
        or "TIMETRACE_HOSTED_MIGRATION_URL" in os.environ
        or any(name.startswith("TIMETRACE_PRODUCTION_") for name in os.environ)
    ):
        return _disabled_preview()
    url = _runtime_url("TIMETRACE_FULL_PREVIEW_DATABASE_URL", database=FULL_PREVIEW_DATABASE, role=FULL_PREVIEW_ROLE)
    if url is None or not workspace_assets_ready(assets):
        return _disabled_preview()
    if entry_ns is not None and os.getenv("TIMETRACE_PREVIEW_STARTUP_TIMING") == "1":
        from timetrace.preview_startup_timing import record_construction

        app = create_hosted_app(
            url, preview_origin=origin, workspace_ui=True, workspace_assets=assets, preview_startup_timing=True
        )
        record_construction(entry_ns, factory_ns)
        return app
    return create_hosted_app(url, preview_origin=origin, workspace_ui=True, workspace_assets=assets)
