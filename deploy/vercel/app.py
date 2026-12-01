"""Vercel's FastAPI entrypoint. Stage this file with prepare-vercel-preview.sh."""

from timetrace.hosted_preview import create_preview_app

app = create_preview_app()
