"""Explicit hosted task capability; never mount the daemon's aggregate router."""

from collections.abc import Iterator

from fastapi import Depends, FastAPI, Header, Query, Request, Response
from sqlalchemy.engine import Engine
from sqlmodel import Session, text

from timetrace.core.exceptions import EntityNotFoundError
from timetrace.db.models import Task, TaskStatus
from timetrace.db.postgres_timer_store import PostgresTimerStore
from timetrace.interfaces.api.schemas import (
    ClearScheduledSessionsRequest,
    ClearScheduledSessionsResponse,
    TaskCreate,
    TaskReadResponse,
    TaskStatusCreate,
    TaskStatusUpdate,
    TaskUpdate,
    TaskWithPolicyResponse,
)
from timetrace.interfaces.api.utils import ensure_utc
from timetrace.services.hosted_task_service import HostedTaskService


def install_hosted_tasks(app: FastAPI, engine: Engine) -> None:
    def transaction(request: Request) -> Iterator[Session]:
        # TaskService commits stay inside this outer transaction: the state lock covers
        # validation, graph writes, completion-policy construction and the returned token.
        with engine.begin() as connection:
            # List datetime normalization must not autoflush during recurrence lookups on a GET.
            with Session(connection, join_transaction_mode="rollback_only", autoflush=request.method != "GET") as db:
                if request.method == "GET":
                    db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
                else:
                    PostgresTimerStore(db).reserve()
                yield db

    def receipt[T](db: Session, response: Response, result: T) -> T:
        response.headers["ETag"] = HostedTaskService(db).revision()
        return result

    dependency = Depends(transaction, scope="function")

    @app.get("/api/tasks/statuses", response_model=list[TaskStatus])
    def statuses(response: Response, db: Session = dependency):
        return receipt(db, response, HostedTaskService(db).list_statuses())

    @app.post("/api/tasks/statuses", response_model=TaskStatus, status_code=201)
    def create_status(
        req: TaskStatusCreate, response: Response, if_match: str | None = Header(None), db: Session = dependency
    ):
        service = HostedTaskService(db)
        service.require_revision(if_match)
        return receipt(db, response, service.create_status(req))

    @app.put("/api/tasks/statuses/{status_id}", response_model=TaskStatus)
    def update_status(
        status_id: str,
        req: TaskStatusUpdate,
        response: Response,
        if_match: str | None = Header(None),
        db: Session = dependency,
    ):
        service = HostedTaskService(db)
        service.require_revision(if_match)
        return receipt(db, response, service.update_status(status_id, req))

    @app.delete("/api/tasks/statuses/{status_id}", status_code=204)
    def delete_status(
        status_id: str, response: Response, if_match: str | None = Header(None), db: Session = dependency
    ):
        service = HostedTaskService(db)
        service.require_revision(if_match)
        service.delete_status(status_id)
        receipt(db, response, None)

    @app.get("/api/tasks", response_model=list[TaskReadResponse])
    def tasks(
        response: Response,
        status_filter: str | None = Query(None, alias="status"),
        category_filter: str | None = Query(None, alias="category"),
        assigned_date: str | None = None,
        due_before: str | None = None,
        sort_by: str = Query("smart_gap_filler", alias="sort"),
        title_contains: str | None = Query(None, max_length=200),
        tag_contains: str | None = Query(None, max_length=200),
        limit: int | None = Query(None, ge=1, le=200),
        db: Session = dependency,
    ):
        return receipt(
            db,
            response,
            HostedTaskService(db).list_tasks(
                status_filter=status_filter,
                category_filter=category_filter,
                assigned_date=assigned_date,
                due_before=due_before,
                sort_by=sort_by,
                title_contains=title_contains,
                tag_contains=tag_contains,
                limit=limit,
            ),
        )

    @app.post("/api/tasks", response_model=Task, status_code=201)
    def create_task(req: TaskCreate, response: Response, if_match: str | None = Header(None), db: Session = dependency):
        service = HostedTaskService(db)
        if req.parent_id:
            service.require_revision(if_match)
        return receipt(db, response, service.create_task(req))

    @app.get("/api/tasks/{task_id}", response_model=Task)
    def task(task_id: str, response: Response, db: Session = dependency):
        row = db.get(Task, task_id)
        if row is None:
            raise EntityNotFoundError("Task", task_id)
        saved = row.model_copy(update={"created_at": ensure_utc(row.created_at), "due_date": ensure_utc(row.due_date)})
        return receipt(db, response, saved)

    @app.put("/api/tasks/{task_id}", response_model=TaskWithPolicyResponse)
    def update_task(
        task_id: str, req: TaskUpdate, response: Response, if_match: str | None = Header(None), db: Session = dependency
    ):
        service = HostedTaskService(db)
        service.require_revision(if_match)
        return receipt(db, response, service.update_task(task_id, req))

    @app.post("/api/tasks/{task_id}/clear-scheduled-sessions", response_model=ClearScheduledSessionsResponse)
    def clear(
        task_id: str,
        req: ClearScheduledSessionsRequest,
        response: Response,
        if_match: str | None = Header(None),
        db: Session = dependency,
    ):
        service = HostedTaskService(db)
        service.require_revision(if_match)
        return receipt(db, response, service.clear_scheduled_sessions(task_id, req))

    @app.delete("/api/tasks/{task_id}", status_code=204)
    def delete_task(task_id: str, response: Response, if_match: str | None = Header(None), db: Session = dependency):
        service = HostedTaskService(db)
        service.require_revision(if_match)
        service.delete_task(task_id)
        receipt(db, response, None)
