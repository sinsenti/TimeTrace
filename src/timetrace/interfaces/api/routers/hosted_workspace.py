"""Opt-in local qualification shell, not the daemon or a cloud entrypoint."""

import re
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse

from timetrace.interfaces.api.routers import web

router = APIRouter()
_SHARED_ASSETS = frozenset(
    {
        "js/settings.js",
        "js/app_dialogs.js",
        "css/appearance.css",
        "css/app_dialogs.css",
        "images/favicon.png",
        "js/multiple_timers.js",
        "js/task_launcher.js",
        "js/timer_corrections.js",
    }
)


@router.get("/tasks")
def tasks_redirect():
    return RedirectResponse("/tasks-preview")


@router.get("/tasks-preview")
def tasks_shell():
    index = Path(web.STATIC_DIR) / "react-agenda" / "index.html"
    if not index.is_file():
        raise HTTPException(503, "Build the React UI before running local qualification.")
    html = index.read_text()
    # Keep the built entry, appearance/dialog helpers and shared timer controller/launcher.
    # Do not load daemon runtime scripts or unsupported feature presenters.
    html = re.sub(
        r'<script\b[^>]*src="/static/([^"?]+)(?:\?[^\"]*)?"[^>]*></script>',
        lambda match: match[0] if match[1] in _SHARED_ASSETS or match[1].startswith("react-agenda/") else "",
        html,
    )
    return HTMLResponse(
        html.replace(
            "</head>",
            '<meta name="timetrace-workspace" content="hosted-task-create-read">'
            '<meta name="timetrace-timer-controls" content="start-pause-resume"></head>',
        )
    )


@router.get("/static/{file_path:path}")
def workspace_asset(file_path: str):
    root = Path(web.STATIC_DIR).resolve()
    path = (root / file_path).resolve()
    if (
        not path.is_relative_to(root)
        or not (file_path in _SHARED_ASSETS or file_path.startswith("react-agenda/assets/"))
        or not path.is_file()
    ):
        raise HTTPException(404, "Static asset not found")
    return FileResponse(path)
