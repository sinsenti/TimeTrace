"""Git-connected Vercel entrypoint; manual staged builds use app.py instead."""

from pathlib import Path

from timetrace.hosted_preview import create_full_preview_app

app = create_full_preview_app(Path(__file__).with_name("workspace-assets"))
