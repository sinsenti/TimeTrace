import os
from pathlib import Path
from urllib.parse import urlencode
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.templating import Jinja2Templates

router = APIRouter(tags=["Web Pages"])
BASE_DIR = os.path.dirname(os.path.dirname(__file__))
TEMPLATES_DIR = os.path.join(BASE_DIR, "templates")
STATIC_DIR = os.path.join(BASE_DIR, "static")

templates = Jinja2Templates(directory=TEMPLATES_DIR)


def web_page_redirect(request: Request, path: str, *, query: str | None = None) -> RedirectResponse:
    query = request.url.query if query is None else query
    return RedirectResponse(f"{path}?{query}" if query else path)


@router.get("/dashboard")
def get_web_dashboard(request: Request):
    return web_page_redirect(request, "/calendar-preview")


@router.get("/agenda-view")
def get_agenda_page(request: Request):
    return web_page_redirect(request, "/agenda-preview")


def serve_preview(request: Request, *, page: str):
    index = Path(STATIC_DIR) / "react-agenda" / "index.html"
    if index.is_file():
        return FileResponse(index, media_type="text/html", headers={"Cache-Control": "no-cache"})
    return templates.TemplateResponse(request, "preview_unavailable.html", context={"page": page}, status_code=503)


@router.get("/agenda-preview", include_in_schema=False)
def get_agenda_preview(request: Request):
    return serve_preview(request, page="Agenda")


@router.get("/calendar-preview", include_in_schema=False)
def get_calendar_preview(request: Request):
    return serve_preview(request, page="Calendar")


@router.get("/task-detail-preview", include_in_schema=False)
def get_task_detail_preview(request: Request, task: str = ""):
    return serve_preview(request, page="Task details")


@router.get("/timer-settings-preview", include_in_schema=False)
def get_timer_settings_preview(request: Request):
    return serve_preview(request, page="Focus & goals")


@router.get("/timer-settings")
def get_timer_settings_page(request: Request):
    return web_page_redirect(request, "/timer-settings-preview")


@router.get("/weekly-review-preview", include_in_schema=False)
def get_weekly_review_preview(request: Request):
    return serve_preview(request, page="Weekly review")


@router.get("/weekly-review-view")
def get_weekly_review_page(request: Request):
    return web_page_redirect(request, "/weekly-review-preview")


@router.get("/tasks-preview", include_in_schema=False)
def get_tasks_preview(request: Request):
    return serve_preview(request, page="Tasks")


@router.get("/tasks")
@router.get("/kanban")
@router.get("/tasks-view")
def get_tasks_kanban_page(request: Request):
    return web_page_redirect(request, "/tasks-preview")


@router.get("/task-inspector/{task_id}")
@router.get("/tasks-detail/{task_id}")
def get_single_task_detail_page(task_id: str, request: Request):
    try:
        canonical = str(UUID(task_id))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Task not found") from exc
    params = [(key, value) for key, value in request.query_params.multi_items() if key != "task"]
    return web_page_redirect(request, "/task-detail-preview", query=urlencode([("task", canonical), *params]))


@router.get("/stats-preview", include_in_schema=False)
def get_statistics_preview(request: Request):
    return serve_preview(request, page="Statistics")


@router.get("/stats")
def get_stats_dashboard(request: Request):
    return web_page_redirect(request, "/stats-preview")


@router.get("/habits-preview", include_in_schema=False)
def get_habits_preview(request: Request):
    return serve_preview(request, page="Habits")


@router.get("/habits-view")
def get_habits_dashboard(request: Request):
    return web_page_redirect(request, "/habits-preview")


@router.get("/revision-preview", include_in_schema=False)
def get_revision_preview(request: Request):
    return serve_preview(request, page="Revision")


@router.get("/revision")
def get_revision_dashboard(request: Request):
    return web_page_redirect(request, "/revision-preview")


@router.get("/settings-preview", include_in_schema=False)
def get_preferences_preview(request: Request):
    return serve_preview(request, page="Preferences")


@router.get("/settings")
@router.get("/settings/ai")
def get_ai_settings_page(request: Request):
    if request.url.path == "/settings/ai":
        query = [(key, value) for key, value in request.query_params.multi_items() if key != "category"]
        return web_page_redirect(request, "/settings-preview", query=urlencode([("category", "ai"), *query]))
    return web_page_redirect(request, "/settings-preview")


@router.get("/static/{file_path:path}")
def get_static_file(file_path: str):
    full_path = os.path.join(STATIC_DIR, file_path)
    if os.path.exists(full_path) and os.path.isfile(full_path):
        return FileResponse(full_path)
    raise HTTPException(status_code=404, detail="Static asset not found")
