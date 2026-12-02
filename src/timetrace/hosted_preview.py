"""API-only Vercel Preview entrypoint. Vercel Deployment Protection authenticates the owner."""

import os
import re

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from timetrace.db.hosted import postgres_url, with_verified_tls
from timetrace.hosted import create_hosted_app


def create_preview_app(*, require_git_branch: bool = False) -> FastAPI:
    # Never activate data routes in production, on an arbitrary platform, or by default.
    hostname = os.getenv("VERCEL_URL", "")
    git_ref = os.getenv("VERCEL_GIT_COMMIT_REF")
    # Manual staged deployments have no Git ref. The connected entrypoint also rejects missing Git metadata.
    trusted_git_ref = git_ref == "dev" or (
        not require_git_branch and git_ref is None and not os.getenv("VERCEL_GIT_PROVIDER")
    )
    if (
        trusted_git_ref
        and os.getenv("VERCEL") == "1"
        and os.getenv("VERCEL_ENV") == "preview"
        and os.getenv("VERCEL_TARGET_ENV") == "preview"
        and os.getenv("TIMETRACE_PREVIEW_ENABLED") == "1"
        and re.fullmatch(r"[a-z0-9][a-z0-9-]*\.vercel\.app", hostname)
    ):
        try:
            url = postgres_url("TIMETRACE_HOSTED_DATABASE_URL")
        except RuntimeError:
            pass
        else:
            if (
                url.host
                and re.fullmatch(r"ep-[a-z0-9-]+-pooler\.[a-z0-9.-]+\.neon\.tech", url.host)
                and (url.database, url.username) == ("timetrace_preview", "timetrace_runtime")
                and url.password
                and url.port in {None, 5432}
                and url.query.keys() <= {"sslmode", "channel_binding"}
                and url.query.get("sslmode") == "verify-full"
            ):
                return create_hosted_app(with_verified_tls(url), preview_origin=f"https://{hostname}")

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.get("/health")
    def disabled():
        return JSONResponse(
            status_code=503, content={"detail": "Preview unavailable."}, headers={"Cache-Control": "no-store"}
        )

    return app
