"""Capability boundary for ordinary native plans; domain writes stay in shared services."""

from sqlmodel import Session, select

from timetrace.core.exceptions import EntityNotFoundError, ValidationError
from timetrace.db.models import MutationOperation, RecurrenceException, ScheduledSession, Task
from timetrace.db.session import lock_planning_writer
from timetrace.interfaces.api.schemas import (
    PlanRemovalRequest,
    ScheduledSessionCreate,
    ScheduledSessionRead,
    ScheduledSessionUpdate,
)
from timetrace.services.plan_removal_service import PlanRemovalService
from timetrace.services.session_service import SessionService


class HostedPlanService:
    def __init__(self, db: Session):
        self.db = db

    def _require_supported_task(self, task_id: str | None) -> None:
        task = self.db.get(Task, task_id) if task_id else None
        if task_id and task is None:
            raise EntityNotFoundError("Task", task_id)
        if task and (task.is_recurring or task.recurrence_rrule or task.recurrence_rule):
            raise ValidationError("Hosted native planning does not yet support recurrence.")

    def _require_native_plan(self, plan_id: str) -> None:
        if plan_id.startswith(("virt:", "gplan:")):
            raise ValidationError("Only ordinary native plans are supported by this capability.")
        plan = self.db.get(ScheduledSession, plan_id)
        if plan is None:
            raise EntityNotFoundError("Scheduled session", plan_id)
        if self.db.exec(select(RecurrenceException).where(RecurrenceException.scheduled_session_id == plan_id)).first():
            raise ValidationError("Hosted native planning does not yet support recurrence.")
        self._require_supported_task(plan.task_id)

    def create(self, req: ScheduledSessionCreate) -> ScheduledSessionRead:
        lock_planning_writer(self.db)
        self._require_supported_task(req.task_id)
        result = SessionService(self.db).stage_scheduled_session(req, publish=False)
        self.db.commit()
        return result

    def update(self, plan_id: str, req: ScheduledSessionUpdate, scope: str) -> ScheduledSessionRead:
        if scope != "only_this" or req.model_fields_set & {"task_id"}:
            raise ValidationError("Hosted native planning supports only this plan without reassignment.")
        lock_planning_writer(self.db)
        self._require_native_plan(plan_id)
        return SessionService(self.db).update_scheduled_session(plan_id, req, scope)

    def preview_removal(self, plan_id: str) -> dict:
        lock_planning_writer(self.db)
        self._require_native_plan(plan_id)
        return PlanRemovalService(self.db).preview(plan_id)

    def remove(self, plan_id: str, req: PlanRemovalRequest) -> dict:
        if req.action != "remove_schedule":
            raise ValidationError("Only Remove schedule, preserving recorded work, is enabled here.")
        lock_planning_writer(self.db)
        if self.db.get(MutationOperation, "plan-removal:" + req.operation_id) is None:
            self._require_native_plan(plan_id)
        return PlanRemovalService(self.db).apply(plan_id, req)
