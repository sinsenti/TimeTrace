import os
from pathlib import Path
from urllib.parse import urlencode
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates

from timetrace.core.dashboard_seeds import PERFORMED_TIME_PRESET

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
    if not request.app.state.legacy_ui_enabled:
        return web_page_redirect(request, "/calendar-preview")
    return templates.TemplateResponse(request=request, name="dashboard.html", context={"active_page": "dashboard"})


@router.get("/agenda-view")
def get_agenda_page(request: Request):
    if not request.app.state.legacy_ui_enabled:
        return web_page_redirect(request, "/agenda-preview")
    return templates.TemplateResponse(request=request, name="agenda.html", context={"active_page": "agenda"})


def serve_preview(request: Request, *, page: str, fallback: str):
    index = Path(STATIC_DIR) / "react-agenda" / "index.html"
    legacy_enabled = request.app.state.legacy_ui_enabled
    if index.is_file():
        headers = {"Cache-Control": "no-cache"}
        if legacy_enabled:
            return FileResponse(index, media_type="text/html", headers=headers)
        html = index.read_text(encoding="utf-8").replace(
            '<html lang="en">', '<html lang="en" data-legacy-ui="disabled">', 1
        )
        return HTMLResponse(html, headers=headers)
    return templates.TemplateResponse(
        request,
        "preview_unavailable.html",
        context={"page": page, "fallback": fallback if legacy_enabled else None},
        status_code=503,
    )


@router.get("/agenda-preview", include_in_schema=False)
def get_agenda_preview(request: Request):
    return serve_preview(request, page="Agenda", fallback="/agenda-view")


@router.get("/calendar-preview", include_in_schema=False)
def get_calendar_preview(request: Request):
    return serve_preview(request, page="Calendar", fallback="/dashboard")


@router.get("/task-detail-preview", include_in_schema=False)
def get_task_detail_preview(request: Request, task: str = ""):
    try:
        # A task identity is a UUID, never a path or an arbitrary link target.
        canonical = str(UUID(task))
    except ValueError:
        canonical = None
    fallback = f"/tasks-detail/{task}" if canonical == task else "/tasks"
    return serve_preview(request, page="Task details", fallback=fallback)


@router.get("/timer-settings-preview", include_in_schema=False)
def get_timer_settings_preview(request: Request):
    return serve_preview(request, page="Focus & goals", fallback="/timer-settings")


@router.get("/timer-settings")
def get_timer_settings_page(request: Request):
    if not request.app.state.legacy_ui_enabled:
        return web_page_redirect(request, "/timer-settings-preview")
    return templates.TemplateResponse(
        request=request, name="timer_settings.html", context={"active_page": "timer_settings"}
    )


@router.get("/weekly-review-preview", include_in_schema=False)
def get_weekly_review_preview(request: Request):
    return serve_preview(request, page="Weekly review", fallback="/weekly-review-view")


@router.get("/weekly-review-view")
def get_weekly_review_page(request: Request):
    if not request.app.state.legacy_ui_enabled:
        return web_page_redirect(request, "/weekly-review-preview")
    return templates.TemplateResponse(
        request=request, name="weekly_review.html", context={"active_page": "weekly_review"}
    )


@router.get("/tasks-preview", include_in_schema=False)
def get_tasks_preview(request: Request):
    return serve_preview(request, page="Tasks", fallback="/tasks")


@router.get("/tasks")
@router.get("/kanban")
@router.get("/tasks-view")
def get_tasks_kanban_page(request: Request):
    if not request.app.state.legacy_ui_enabled:
        return web_page_redirect(request, "/tasks-preview")
    return templates.TemplateResponse(request=request, name="tasks.html", context={"active_page": "tasks"})


@router.get("/task-inspector/{task_id}")
@router.get("/tasks-detail/{task_id}")
def get_single_task_detail_page(task_id: str, request: Request):
    if not request.app.state.legacy_ui_enabled:
        try:
            canonical = str(UUID(task_id))
        except ValueError as exc:
            raise HTTPException(status_code=404, detail="Task not found") from exc
        params = [(key, value) for key, value in request.query_params.multi_items() if key != "task"]
        return web_page_redirect(request, "/task-detail-preview", query=urlencode([("task", canonical), *params]))
    return templates.TemplateResponse(
        request=request, name="task_detail.html", context={"active_page": "tasks", "task_id": task_id}
    )


@router.get("/stats-preview", include_in_schema=False)
def get_statistics_preview(request: Request):
    return serve_preview(request, page="Statistics", fallback="/stats")


@router.get("/stats")
def get_stats_dashboard(request: Request):
    if not request.app.state.legacy_ui_enabled:
        return web_page_redirect(request, "/stats-preview")
    return templates.TemplateResponse(
        request=request,
        name="stats.html",
        context={
            "active_page": "stats",
            "performed_time_preset": {
                "title": PERFORMED_TIME_PRESET.title,
                "width": PERFORMED_TIME_PRESET.width,
                "query": PERFORMED_TIME_PRESET.query.model_dump(mode="json"),
            },
        },
    )


@router.get("/habits-preview", include_in_schema=False)
def get_habits_preview(request: Request):
    return serve_preview(request, page="Habits", fallback="/habits-view")


@router.get("/habits-view")
def get_habits_dashboard(request: Request):
    if not request.app.state.legacy_ui_enabled:
        return web_page_redirect(request, "/habits-preview")
    return templates.TemplateResponse(request=request, name="habits.html", context={"active_page": "habits"})


@router.get("/revision-preview", include_in_schema=False)
def get_revision_preview(request: Request):
    return serve_preview(request, page="Revision", fallback="/revision")


@router.get("/revision")
def get_revision_dashboard(request: Request):
    if not request.app.state.legacy_ui_enabled:
        return web_page_redirect(request, "/revision-preview")
    return templates.TemplateResponse(request=request, name="revision.html", context={"active_page": "revision"})


@router.get("/settings-preview", include_in_schema=False)
def get_preferences_preview(request: Request):
    return serve_preview(request, page="Preferences", fallback="/settings")


@router.get("/settings")
@router.get("/settings/ai")
def get_ai_settings_page(request: Request):
    if not request.app.state.legacy_ui_enabled:
        if request.url.path == "/settings/ai":
            query = [(key, value) for key, value in request.query_params.multi_items() if key != "category"]
            return web_page_redirect(request, "/settings-preview", query=urlencode([("category", "ai"), *query]))
        return web_page_redirect(request, "/settings-preview")
    return templates.TemplateResponse(
        request=request,
        name="ai_settings.html",
        context={
            "active_page": "settings_ai",
            "settings_category": "ai" if request.url.path == "/settings/ai" else "browser",
        },
    )


@router.get("/static/{file_path:path}")
def get_static_file(file_path: str):
    full_path = os.path.join(STATIC_DIR, file_path)
    if os.path.exists(full_path) and os.path.isfile(full_path):
        return FileResponse(full_path)
    raise HTTPException(status_code=404, detail="Static asset not found")
