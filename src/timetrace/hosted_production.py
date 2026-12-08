"""Fail-closed Production composition for the trusted Git entrypoint.

Vercel Authentication (all deployments) must be verified outside the app. System
metadata and the canonical host check here are not owner authentication.
"""

import os
import re
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from timetrace.db.hosted import postgres_url, with_verified_tls
from timetrace.hosted import create_hosted_app
from timetrace.preview_assets import workspace_assets_ready

PRODUCTION_DATABASE = "timetrace_production"
PRODUCTION_RUNTIME_ROLE = "timetrace_production_runtime"
_PRODUCTION_DB_ENV = "TIMETRACE_PRODUCTION_DATABASE_URL"
_DISALLOWED_ENV = {
    "TIMETRACE_FULL_PREVIEW_ENABLED",
    "TIMETRACE_FULL_PREVIEW_DATABASE_URL",
    "TIMETRACE_PREVIEW_ENABLED",
    "TIMETRACE_HOSTED_DATABASE_URL",
    "TIMETRACE_HOSTED_MIGRATION_URL",
}


def _unavailable() -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.get("/health")
    def unavailable():
        return JSONResponse(
            status_code=503, content={"detail": "Production unavailable."}, headers={"Cache-Control": "no-store"}
        )

    return app


def create_production_app(assets: Path) -> FastAPI:
    """Compose the hosted workspace only for the explicit Production target."""
    host = os.getenv("TIMETRACE_PRODUCTION_HOST", "")
    pooler = os.getenv("TIMETRACE_PRODUCTION_POOLER_HOST", "")
    if (
        os.getenv("VERCEL") != "1"
        or os.getenv("VERCEL_ENV") != "production"
        or os.getenv("VERCEL_TARGET_ENV") != "production"
        or os.getenv("VERCEL_GIT_PROVIDER") != "github"
        or os.getenv("VERCEL_GIT_REPO_OWNER", "").lower() != "sinsenti"
        or os.getenv("VERCEL_GIT_REPO_SLUG", "").lower() != "timetrace"
        or os.getenv("VERCEL_GIT_COMMIT_REF") != "main"
        or not re.fullmatch(r"[a-f0-9]{40}", os.getenv("VERCEL_GIT_COMMIT_SHA", ""))
        or not re.fullmatch(r"[a-z0-9][a-z0-9-]*\.vercel\.app", host)
        or host != os.getenv("VERCEL_PROJECT_PRODUCTION_URL")
        or not re.fullmatch(r"ep-[a-z0-9-]+-pooler\.[a-z0-9.-]+\.neon\.tech", pooler)
        or os.getenv("TIMETRACE_PRODUCTION_ENABLED") != "1"
        or len(os.getenv("TIMETRACE_HOSTED_CORRECTION_SECRET", "").encode()) < 32
        or _DISALLOWED_ENV.intersection(os.environ)
    ):
        return _unavailable()
    try:
        url = postgres_url(_PRODUCTION_DB_ENV)
    except RuntimeError:
        return _unavailable()
    if (
        url.host != pooler
        or (url.database, url.username) != (PRODUCTION_DATABASE, PRODUCTION_RUNTIME_ROLE)
        or not url.password
        or url.port not in {None, 5432}
        or url.query.keys() - {"sslmode", "channel_binding"}
        or url.query.get("sslmode") != "verify-full"
        or not workspace_assets_ready(assets)
    ):
        return _unavailable()
    app = create_hosted_app(
        with_verified_tls(url),
        preview_origin=f"https://{host}",
        workspace_ui=True,
        workspace_assets=assets,
        require_imported_workspace=True,
    )
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=[host], www_redirect=False)
    return app
