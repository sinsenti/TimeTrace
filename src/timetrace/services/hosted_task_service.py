"""The deliberately bounded create contract of the hosted Tasks qualification slice."""

from timetrace.core.exceptions import ValidationError
from timetrace.core.inline_parser import parse_inline_task
from timetrace.db.models import Task
from timetrace.interfaces.api.schemas import TaskCreate
from timetrace.services.task_service import TaskService


class HostedTaskService(TaskService):
    def create_task(self, req: TaskCreate) -> Task:
        if (
            req.parent_id
            or req.is_recurring
            or any(value is not None for key, value in req.model_dump().items() if key.startswith("recurrence_"))
        ):
            raise ValidationError("Hosted task creation does not yet support subtasks or recurrence.")
        if not req.title.strip():
            raise ValidationError("Task title is required.")
        if parse_inline_task(req.title).get("schedule_session_at") is not None:
            raise ValidationError("Hosted task creation does not yet support scheduling.")
        return super().create_task(req, allow_title_schedule=False)
