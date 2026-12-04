"""Shared qualification and protected Preview shell, not the daemon."""

import re
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse

from timetrace.interfaces.api.routers import web
from timetrace.preview_assets import INDEX, SHARED_ASSETS

router = APIRouter()


def _asset_root(request: Request) -> Path:
    return request.app.state.workspace_assets or Path(web.STATIC_DIR)


def _workspace_redirect(request: Request, destination: str):
    return RedirectResponse(destination + (f"?{request.url.query}" if request.url.query else ""))


@router.get("/settings")
@router.get("/settings/ai")
def preferences_redirect():
    return RedirectResponse("/settings-preview")


@router.get("/tasks")
def tasks_redirect(request: Request):
    return _workspace_redirect(request, "/tasks-preview")


@router.get("/agenda-view")
def agenda_redirect(request: Request):
    return _workspace_redirect(request, "/agenda-preview")


@router.get("/dashboard")
def calendar_redirect(request: Request):
    return _workspace_redirect(request, "/calendar-preview")


@router.get("/revision")
def revision_redirect(request: Request):
    query = request.url.query
    return RedirectResponse("/revision-preview" + (f"?{query}" if query else ""))


@router.get("/timer-settings")
def focus_redirect(request: Request):
    return _workspace_redirect(request, "/timer-settings-preview")


@router.get("/stats")
def statistics_redirect(request: Request):
    return _workspace_redirect(request, "/stats-preview")


@router.get("/habits-view")
def habits_redirect(request: Request):
    return _workspace_redirect(request, "/habits-preview")


@router.get("/weekly-review-view")
def weekly_redirect(request: Request):
    return _workspace_redirect(request, "/weekly-review-preview")


@router.get("/weekly-review-preview")
@router.get("/stats-preview")
@router.get("/timer-settings-preview")
@router.get("/habits-preview")
@router.get("/settings-preview")
@router.get("/tasks-preview")
@router.get("/agenda-preview")
@router.get("/calendar-preview")
@router.get("/all-day-events-preview")
@router.get("/task-detail-preview")
@router.get("/revision-preview")
def workspace_shell(request: Request):
    index = _asset_root(request) / INDEX
    if not index.is_file():
        raise HTTPException(503, "Build the React UI before running local qualification.")
    html = index.read_text()
    # Keep the built entry, appearance/dialog helpers and shared timer controller/launcher.
    # Do not load daemon runtime scripts or unsupported feature presenters.
    html = re.sub(
        r'<script\b[^>]*src="/static/([^"?]+)(?:\?[^\"]*)?"[^>]*></script>',
        lambda match: match[0] if match[1] in SHARED_ASSETS or match[1].startswith("react-agenda/") else "",
        html,
    )
    return HTMLResponse(
        html.replace(
            "</head>",
            '<meta name="timetrace-workspace" content="hosted-native-plans">'
            '<meta name="timetrace-timer-controls" content="start-pause-resume">'
            '<meta name="timetrace-task-management" content="enabled"></head>',
        )
    )


@router.get("/static/{file_path:path}")
def workspace_asset(request: Request, file_path: str):
    root = _asset_root(request).resolve()
    path = (root / file_path).resolve()
    if (
        not path.is_relative_to(root)
        or not (file_path in SHARED_ASSETS or file_path.startswith("react-agenda/assets/"))
        or not path.is_file()
    ):
        raise HTTPException(404, "Static asset not found")
    return FileResponse(path)
