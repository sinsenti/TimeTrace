"""Native task management for the opt-in PostgreSQL qualification workspace."""

import hashlib
import json

from sqlmodel import or_, select, text

from timetrace.core.exceptions import ConflictError, EntityNotFoundError, ValidationError
from timetrace.core.inline_parser import parse_inline_task
from timetrace.core.recurrence import PRESET_TO_RRULE
from timetrace.db.models import RatingEntry, RecurrenceException, ScheduledSession, Task, TaskReview, TaskStatus
from timetrace.db.models import Session as Work
from timetrace.db.postgres_timer_store import PostgresTimerStore
from timetrace.interfaces.api.schemas import TaskCreate, TaskUpdate, TaskWithPolicyResponse
from timetrace.interfaces.api.utils import ensure_utc
from timetrace.services.recurrence_service import RecurrenceService
from timetrace.services.task_service import TaskService, apply_quick_task_syntax, parse_title_estimation


class HostedTaskService(TaskService):
    def get_task_detail(self, task_id: str) -> Task:
        row = self.db.get(Task, task_id)
        if row is None:
            raise EntityNotFoundError("Task", task_id)
        return row.model_copy(update={"created_at": ensure_utc(row.created_at), "due_date": ensure_utc(row.due_date)})

    def revision(self) -> str:
        """Conservative workspace token, not a per-field merge or durable operation receipt."""
        # Generated launcher arrays are derived from title, not native workspace
        # state. Project every native Task column before JSON conversion so ETag
        # reads never detoast/hash the potentially much larger search caches.
        native_task_columns = ", ".join(f'"{column.name}"' for column in Task.__table__.columns)
        graph = {
            model.__tablename__: self.db.execute(
                text(
                    "SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id), '[]'::jsonb) FROM "
                    + (f"(SELECT {native_task_columns} FROM task)" if model is Task else model.__tablename__)
                    + " r"
                )
            ).scalar_one()
            for model in (Task, TaskStatus, ScheduledSession, Work, RecurrenceException, TaskReview, RatingEntry)
        }
        graph["timers"] = PostgresTimerStore(self.db).inspect()
        return '"' + hashlib.sha256(json.dumps(graph, sort_keys=True).encode()).hexdigest() + '"'

    def require_revision(self, expected: str | None) -> None:
        if expected is None or expected != self.revision():
            raise ConflictError(
                "Saved workspace changed or no revision was supplied. Reopen the editor before trying again.",
                code="task_workspace_stale",
            )

    @staticmethod
    def _require_supported(fields: dict) -> None:
        if "title" in fields:
            if not fields["title"] or not fields["title"].strip():
                raise ValidationError("Task title is required.")
            if parse_inline_task(fields["title"]).get("schedule_session_at") is not None:
                raise ValidationError("Hosted task management does not yet support title scheduling.")

    def _require_valid_recurrence(self, fields: dict, before: Task | None = None) -> None:
        if (
            before is not None
            and before.recurrence_dtstart is not None
            and "recurrence_dtstart" in fields
            and ensure_utc(fields["recurrence_dtstart"]) != ensure_utc(before.recurrence_dtstart)
        ):
            raise ValidationError("Recurrence DTSTART is immutable once established.")
        newly_active = fields.get("is_recurring") is True and (before is None or not before.is_recurring)
        if not newly_active and not any(key.startswith("recurrence_") for key in fields):
            return
        duration = fields.get("recurrence_duration_minutes")
        if duration is not None and duration <= 0:
            raise ValidationError("Recurrence duration must be positive.")
        if "recurrence_rule" in fields and fields["recurrence_rule"] not in PRESET_TO_RRULE:
            raise ValidationError("Choose a supported recurrence preset or submit a valid RRULE.")
        if "recurrence_rrule" in fields and not fields["recurrence_rrule"]:
            raise ValidationError("Recurrence rule is empty.")
        # Share title parsing and recurrence defaults with the writer, including paused rule edits.
        # This detached candidate never rewrites an unsubmitted legacy rule on ordinary edits.
        effective_fields = dict(fields)
        if "title" in effective_fields:
            apply_quick_task_syntax(effective_fields, allow_schedule=False)
            title, estimate = parse_title_estimation(effective_fields["title"])
            effective_fields["title"] = title
            if estimate is not None:
                effective_fields["estimated_minutes"] = estimate
        candidate = Task.model_validate({**(before.model_dump() if before else {}), **effective_fields})
        candidate.is_recurring = True
        RecurrenceService(self.db).apply_recurrence_fields(candidate, effective_fields)
        if candidate.recurrence_duration_minutes is None or candidate.recurrence_duration_minutes <= 0:
            raise ValidationError("Recurrence duration must be positive.")

    def _require_status_selection(self, fields: dict) -> None:
        status_id = fields.get("status_id")
        by_id = self.db.get(TaskStatus, status_id) if status_id is not None else None
        if status_id is not None and by_id is None:
            raise EntityNotFoundError("TaskStatus", status_id)
        if "status" not in fields:
            return
        by_name = self.db.exec(select(TaskStatus).where(TaskStatus.name == fields["status"])).first()
        if by_name is None or (by_id is not None and by_id.id != by_name.id):
            raise ConflictError(
                "Task status changed or is unavailable. Refresh saved statuses before trying again.",
                code="task_status_stale",
            )

    def create_task(self, req: TaskCreate) -> Task:
        fields = req.model_dump(exclude_unset=True)
        self._require_supported(fields)
        self._require_status_selection(fields)
        self._require_valid_recurrence(fields)
        return super().create_task(req, allow_title_schedule=False)

    def update_task(self, task_id: str, req: TaskUpdate) -> TaskWithPolicyResponse:
        fields = req.model_dump(exclude_unset=True)
        self._require_supported(fields)
        self._require_status_selection(fields)
        before = self.db.get(Task, task_id)
        if before is None:
            raise EntityNotFoundError("Task", task_id)
        self._require_valid_recurrence(fields, before)
        was_completed, was_scheduled = self._identity_status_flags(before)
        result = super().update_task(task_id, req, allow_title_schedule=False)
        after = self.db.get(Task, task_id)
        if not after.is_recurring:
            now_completed, now_scheduled = self._identity_status_flags(after)
            reason = (
                "completed"
                if not was_completed and now_completed
                else ("left_scheduled" if was_scheduled and not now_scheduled and not now_completed else None)
            )
            result.completion_policy = self._build_completion_policy(after, reason) if reason else None
        return result

    def _identity_status_flags(self, task: Task) -> tuple[bool, bool]:
        status = self.db.get(TaskStatus, task.status_id) if task.status_id else None
        return (status.is_completed, status.is_scheduled_trigger) if status else self._status_flags(task.status)

    def delete_status(self, status_id: str) -> None:
        status = self.db.get(TaskStatus, status_id)
        if status is None:
            raise EntityNotFoundError("TaskStatus", status_id)
        # Retain the loose status text contract, but never leave a dangling PostgreSQL FK.
        for task in self.db.exec(select(Task).where(Task.status_id == status_id)):
            task.status_id = None
            self.db.add(task)
        self.db.flush()
        self.db.delete(status)
        self.db.commit()

    def delete_task(self, task_id: str, *, allow_plan_detachment: bool = True) -> None:
        task = self.db.get(Task, task_id)
        if task is None:
            raise EntityNotFoundError("Task", task_id)
        scope = {task_id, *self._collect_subtree_ids(task_id)}
        state = PostgresTimerStore(self.db).inspect()
        for timer in state["timers"].values():
            if timer["state"] == "stopped":
                continue
            contexts = [timer, *timer.get("segments", []), *timer.get("idle_gaps", [])]
            if any(context.get("task_id") in scope for context in contexts):
                raise ConflictError("A task in this subtree has unfinished timer work.", code="task_timer_protected")
        recurring = (
            self.db.exec(
                select(Task.id).where(
                    Task.id.in_(scope),
                    or_(Task.is_recurring == True, Task.recurrence_rrule.is_not(None)),  # noqa: E712
                )
            ).first()
            is not None
        )
        rated = (
            self.db.exec(
                select(RatingEntry.id).where(RatingEntry.target_type == "task", RatingEntry.target_id.in_(scope))
            ).first()
            is not None
        )
        if (
            recurring
            or rated
            or any(
                self.db.exec(select(model.id).where(model.task_id.in_(scope))).first() is not None
                for model in (ScheduledSession, Work, RecurrenceException, TaskReview)
            )
        ):
            raise ConflictError(
                "This subtree has saved plans, sessions, recurrence or reviews. "
                "Deletion is unavailable; history and links were kept.",
                code="task_history_protected",
            )
        # Deleting only empty trees is intentional: no implicit task/work/plan detachment.
        self.db.delete(task)
        self.db.commit()
