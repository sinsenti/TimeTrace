"""Hosted timer API slice, shared by the loopback and private preview entrypoints."""

from collections.abc import Iterator
from contextlib import asynccontextmanager
from pathlib import Path
from threading import Lock

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy.engine import URL
from sqlalchemy.exc import SQLAlchemyError
from sqlmodel import Session
from starlette.concurrency import run_in_threadpool

from timetrace.core.exceptions import ConflictError, EntityNotFoundError, TimerError, ValidationError
from timetrace.db.hosted import hosted_engine, postgres_url, require_hosted_schema
from timetrace.db.models import RatingDefinition, Task, TaskStatus
from timetrace.db.session import get_session
from timetrace.interfaces.api.routers.analytics import run_analytics_query
from timetrace.interfaces.api.routers.ratings import list_rating_definitions
from timetrace.interfaces.api.routers.sessions import (
    create_recorded_work,
    get_agenda_occurrence,
    get_legacy_agenda_entry,
    get_recorded_work,
    get_scheduled_session,
    list_agenda,
    preview_recorded_work,
)
from timetrace.interfaces.api.routers.tasks import (
    get_task_by_id,
    get_task_statistics,
    get_task_tree,
    list_task_statuses,
    list_tasks,
    task_launcher,
)
from timetrace.interfaces.api.routers.timers import (
    ActiveTimerListRead,
    TimerMutation,
    association_commit,
    association_preview,
    correction_initialize,
    get_operation,
    get_timer,
    list_timers,
    mutate_timer,
    saved_commit,
    saved_preview,
    start_timer,
    stop_commit,
    stop_preview,
    stop_review,
)
from timetrace.interfaces.api.schemas import (
    AgendaLegacyRead,
    AgendaProjectedPlanRead,
    AgendaRead,
    AgendaRecordedWorkRead,
    AnalyticsQueryResponse,
    PlanRemovalRequest,
    RecordedWorkCreate,
    RecordedWorkCreated,
    RecordedWorkPreview,
    ScheduledOccurrenceUpdate,
    ScheduledSessionCreate,
    ScheduledSessionRead,
    ScheduledSessionUpdate,
    TaskReadResponse,
)
from timetrace.services import HostedPlanService


def create_hosted_app(
    database_url: str | URL | None = None,
    *,
    preview_origin: str | None = None,
    workspace_ui: bool = False,
    workspace_assets: Path | None = None,
    require_imported_workspace: bool = False,
    preview_startup_timing: bool = False,
) -> FastAPI:
    if workspace_ui and preview_origin is not None and workspace_assets is None:
        raise RuntimeError("Without packaged assets the workspace is for local qualification only.")
    url = postgres_url("TIMETRACE_HOSTED_DATABASE_URL", database_url)
    engine = hosted_engine(url)
    schema_lock = Lock()
    schema_ready = False

    def check_preview_schema():
        # Function imports must not connect, and some ASGI adapters skip lifespan.
        nonlocal schema_ready
        with schema_lock:
            if not schema_ready:
                if require_imported_workspace:
                    require_hosted_schema(engine, require_workspace_state=True)
                elif workspace_ui and preview_startup_timing:
                    from timetrace.preview_startup_timing import measure_readiness

                    measure_readiness(
                        lambda on_connect: require_hosted_schema(engine, require_starters=True, on_connect=on_connect)
                    )
                elif workspace_ui:
                    require_hosted_schema(engine, require_starters=True)
                else:
                    require_hosted_schema(engine)
                schema_ready = True

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        try:
            if preview_origin is None:
                await run_in_threadpool(require_hosted_schema, engine)
            yield
        finally:
            await run_in_threadpool(engine.dispose)

    app = FastAPI(title="TimeTrace hosted slice", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)

    def hosted_session() -> Iterator[Session]:
        with Session(engine) as session:
            yield session

    app.dependency_overrides[get_session] = hosted_session

    @app.exception_handler(ValidationError)
    @app.exception_handler(TimerError)
    @app.exception_handler(EntityNotFoundError)
    @app.exception_handler(ConflictError)
    async def domain_error(request: Request, exc: Exception):
        status = 409 if isinstance(exc, ConflictError) else 404 if isinstance(exc, EntityNotFoundError) else 400
        content = {"detail": str(exc)}
        if isinstance(exc, (ConflictError, ValidationError)) and exc.code:
            content["code"] = exc.code
        return JSONResponse(status_code=status, content=content)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, exc: RequestValidationError):
        # Do not echo request inputs or request-specific validation messages.
        return JSONResponse(status_code=422, content={"detail": "Invalid request."})

    @app.exception_handler(SQLAlchemyError)
    async def database_unavailable(request: Request, exc: SQLAlchemyError):
        return JSONResponse(status_code=503, content={"detail": "Hosted database unavailable."})

    @app.middleware("http")
    async def private_responses(request: Request, call_next):
        if preview_origin is not None:
            headers = {"Cache-Control": "no-store"}
            if request.method not in {"GET", "HEAD", "OPTIONS"}:
                origin = request.headers.get("origin")
                site = request.headers.get("sec-fetch-site")
                content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
                if workspace_ui:
                    allowed = origin == preview_origin and site in {None, "same-origin"}
                    if allowed and request.method == "DELETE":
                        # These routes take identifiers/revisions, not a document. Inspect the ASGI
                        # body rather than trusting Content-Length, and stop at the first nonempty chunk.
                        allowed = "content-type" not in request.headers
                        if allowed:
                            async for chunk in request.stream():
                                if chunk:
                                    allowed = False
                                    break
                    else:
                        allowed = allowed and content_type == "application/json"
                else:
                    allowed = (
                        origin in {None, preview_origin}
                        and site in {None, "same-origin", "none"}
                        and content_type == "application/json"
                    )
                if not allowed:
                    return JSONResponse(status_code=403, content={"detail": "Request not allowed."}, headers=headers)
            try:
                await run_in_threadpool(check_preview_schema)
            except RuntimeError:
                return JSONResponse(status_code=503, content={"detail": "Preview unavailable."}, headers=headers)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/health")
    def health():
        return {"status": "ok"}

    @app.post("/timers/{timer_id}/stop")
    def stop(timer_id: str, req: TimerMutation, db: Session = Depends(get_session)):
        return mutate_timer(timer_id, "stop", req, db)

    @app.post("/timers/{timer_id}/pause")
    def pause(timer_id: str, req: TimerMutation, db: Session = Depends(get_session)):
        return mutate_timer(timer_id, "pause", req, db)

    @app.post("/timers/{timer_id}/resume")
    def resume(timer_id: str, req: TimerMutation, db: Session = Depends(get_session)):
        return mutate_timer(timer_id, "resume", req, db)

    @app.post("/timers/{timer_id}/resolve")
    def resolve(timer_id: str, req: TimerMutation, db: Session = Depends(get_session)):
        return mutate_timer(timer_id, "resolve", req, db)

    app.add_api_route("/timers", list_timers, methods=["GET"], response_model=ActiveTimerListRead)
    app.add_api_route("/timers", start_timer, methods=["POST"])
    app.add_api_route("/timers/{timer_id}", get_timer, methods=["GET"])
    app.add_api_route("/operations/{operation_id}", get_operation, methods=["GET"])
    app.add_api_route(
        "/recorded-work/{work_id}", get_recorded_work, methods=["GET"], response_model=AgendaRecordedWorkRead
    )
    app.add_api_route("/analytics/query", run_analytics_query, methods=["POST"], response_model=AnalyticsQueryResponse)

    if workspace_ui:
        from timetrace.interfaces.api.routers import timers as focus_routes
        from timetrace.interfaces.api.routers.all_day_events import router as all_day_events_router
        from timetrace.interfaces.api.routers.analytics import (
            export_agenda_briefing,
            get_analytics_capabilities,
            preview_hosted_history_export,
            run_analytics_query_batch,
        )
        from timetrace.interfaces.api.routers.dashboards import router as dashboards_router
        from timetrace.interfaces.api.routers.goals import change_reporting_context, reporting_context, weekly_review
        from timetrace.interfaces.api.routers.goals import router as goals_router
        from timetrace.interfaces.api.routers.habits import router as habits_router
        from timetrace.interfaces.api.routers.hosted_calendar import router as calendar_router
        from timetrace.interfaces.api.routers.hosted_reviews import router as reviews_router
        from timetrace.interfaces.api.routers.hosted_statistics import router as statistics_router
        from timetrace.interfaces.api.routers.hosted_tasks import install_hosted_tasks
        from timetrace.interfaces.api.routers.hosted_workspace import router as workspace_router
        from timetrace.interfaces.api.routers.workspace_preferences import router as preferences_router
        from timetrace.services.timer_focus_service import FocusEvaluator, TimerNotificationService

        app.include_router(statistics_router)
        app.state.dashboard_list_read_only = preview_origin is not None
        app.include_router(dashboards_router)
        app.add_api_route("/analytics/capabilities", get_analytics_capabilities, methods=["GET"])
        app.add_api_route("/analytics/query/batch", run_analytics_query_batch, methods=["POST"])
        app.add_api_route("/timer-focus/defaults", focus_routes.focus_defaults, methods=["GET"])
        app.add_api_route("/timer-focus/defaults", focus_routes.set_focus_defaults, methods=["POST"])
        app.add_api_route("/timer-focus/initialize", focus_routes.focus_initialize, methods=["POST"])
        app.add_api_route("/timers/{timer_id}/focus-settings", focus_routes.focus_settings, methods=["POST"])
        app.add_api_route("/timers/{timer_id}/focus-action", focus_routes.focus_action, methods=["POST"])
        app.add_api_route("/timer-notifications/{event_id}/ack", focus_routes.notification_ack, methods=["POST"])

        @app.get("/timer-notifications/capability")
        def in_app_capability():
            return {
                "available": False,
                "sound_supported": False,
                "in_app_only": True,
                "reason": "Hosted notices are in-app only while this page is open. "
                "No automatic pauses or closed-page delivery.",
            }

        @app.get("/timer-notifications", response_model=focus_routes.TimerNotificationListRead)
        def interactive_notices(db: Session = Depends(get_session)):
            # A fresh execution epoch can catch up but can never infer continuous activity.
            FocusEvaluator(db).evaluate()
            return TimerNotificationService(db).list_notices()

        app.include_router(goals_router)
        app.add_api_route("/weekly-review", weekly_review, methods=["GET"])
        app.add_api_route("/api/agenda/export", export_agenda_briefing, methods=["GET"])
        app.add_api_route(
            "/api/agenda/history-export/preview",
            preview_hosted_history_export,
            methods=["POST"],
            name="preview_history_export",
        )
        app.add_api_route("/goal-reporting-context", reporting_context, methods=["GET"])
        app.add_api_route("/goal-reporting-context", change_reporting_context, methods=["PUT"])
        app.add_api_route("/recorded-work/{work_id}/association-preview", association_preview, methods=["POST"])
        app.add_api_route("/recorded-work/{work_id}/association", association_commit, methods=["POST"])
        app.add_api_route("/timers/correction-initialize", correction_initialize, methods=["POST"])
        app.add_api_route("/recorded-work/{work_id}/correction-preview", saved_preview, methods=["POST"])
        app.add_api_route("/recorded-work/{work_id}/correction", saved_commit, methods=["POST"])
        app.include_router(preferences_router)
        app.add_api_route("/timers/{timer_id}/stop-review", stop_review, methods=["POST"])
        app.add_api_route("/timers/{timer_id}/stop-preview", stop_preview, methods=["POST"])
        app.add_api_route("/timers/{timer_id}/stop-commit", stop_commit, methods=["POST"])
        app.state.workspace_assets = workspace_assets
        app.include_router(workspace_router)
        app.include_router(calendar_router)
        if workspace_assets is not None:

            @app.get("/")
            def workspace_home():
                return RedirectResponse("/agenda-preview")

        app.add_api_route(
            "/agenda/legacy/{session_id}", get_legacy_agenda_entry, methods=["GET"], response_model=AgendaLegacyRead
        )
        app.include_router(all_day_events_router)
        app.include_router(reviews_router)
        app.include_router(habits_router)
        app.add_api_route(
            "/recorded-work/preview", preview_recorded_work, methods=["POST"], response_model=RecordedWorkPreview
        )

        @app.post("/recorded-work", response_model=RecordedWorkCreated, status_code=201)
        def create_workspace_recorded_work(req: RecordedWorkCreate, db: Session = Depends(get_session)):
            # Keep daemon compatibility, but hosted writes must use the reviewed receipt path.
            if req.operation_id is None or not req.operation_id.strip():
                raise ValidationError(
                    "Reviewed recording requires an operation ID.", code="recording_operation_required"
                )
            return create_recorded_work(req, db)

        # Register before the task-id route so "launcher" is never treated as an ID.
        from timetrace.interfaces.api.schemas import TaskLauncherRead

        app.add_api_route("/api/tasks/launcher", task_launcher, methods=["GET"], response_model=TaskLauncherRead)
        install_hosted_tasks(app, engine)

        @app.post("/scheduled-sessions", response_model=ScheduledSessionRead, status_code=201)
        def create_workspace_plan(req: ScheduledSessionCreate, db: Session = Depends(get_session)):
            return HostedPlanService(db).create(req)

        @app.put("/scheduled-sessions/{plan_id}", response_model=ScheduledSessionRead)
        def update_workspace_plan(
            plan_id: str,
            req: ScheduledSessionUpdate | ScheduledOccurrenceUpdate,
            scope: str = "only_this",
            db: Session = Depends(get_session),
        ):
            return HostedPlanService(db).update(plan_id, req, scope)

        @app.get("/scheduled-sessions/{plan_id}/removal-preview")
        def preview_workspace_plan_removal(plan_id: str, db: Session = Depends(get_session)):
            return HostedPlanService(db).preview_removal(plan_id)

        @app.post("/scheduled-sessions/{plan_id}/removal")
        def remove_workspace_plan(plan_id: str, req: PlanRemovalRequest, db: Session = Depends(get_session)):
            return HostedPlanService(db).remove(plan_id, req)

    # Reuse the local response contracts without mounting other workspace writers or provider routes.
    if not workspace_ui:
        app.add_api_route("/api/tasks/statuses", list_task_statuses, methods=["GET"], response_model=list[TaskStatus])
        app.add_api_route("/api/tasks", list_tasks, methods=["GET"], response_model=list[TaskReadResponse])
        app.add_api_route("/api/tasks/{task_id}", get_task_by_id, methods=["GET"], response_model=Task)
    app.add_api_route("/api/tasks/{task_id}/stats", get_task_statistics, methods=["GET"])
    app.add_api_route("/api/tasks/{task_id}/tree", get_task_tree, methods=["GET"])
    app.add_api_route(
        "/rating-definitions", list_rating_definitions, methods=["GET"], response_model=list[RatingDefinition]
    )
    app.add_api_route("/agenda", list_agenda, methods=["GET"], response_model=AgendaRead)
    app.add_api_route(
        "/agenda/occurrences/{occurrence_id}",
        get_agenda_occurrence,
        methods=["GET"],
        response_model=ScheduledSessionRead | AgendaProjectedPlanRead | AgendaLegacyRead,
    )
    app.add_api_route(
        "/scheduled-sessions/{plan_id}",
        get_scheduled_session,
        methods=["GET"],
        response_model=ScheduledSessionRead | AgendaProjectedPlanRead,
    )
    return app
