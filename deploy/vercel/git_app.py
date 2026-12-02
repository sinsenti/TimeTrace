"""Git-connected Vercel entrypoint; manual staged builds use app.py instead."""

from timetrace.hosted_preview import create_preview_app

app = create_preview_app(require_git_branch=True)
