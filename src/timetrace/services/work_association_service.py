"""Explicit association review; the timer receipt funnel owns persistence and recovery."""

import hmac
import json
from uuid import uuid7

from timetrace.core.correction_step import signature
from timetrace.core.exceptions import ConflictError, EntityNotFoundError
from timetrace.db.models import ScheduledSession, Task
from timetrace.db.models import Session as Work
from timetrace.services.session_service import SessionService


class WorkAssociationService:
    def __init__(self, timers):
        self.timers, self.db = timers, timers.db

    def preview(self, work_id, request):
        row = self.db.get(Work, work_id)
        if row is None or row.kind != "recorded_work":
            raise EntityNotFoundError("Recorded work", work_id)
        if row.revision != request["expected_revision"]:
            raise ConflictError("Recorded work changed.", code="revision_stale")
        if not self.timers.postgres:
            from timetrace.services.correction_guards import check_correction_guard
            from timetrace.services.google_publication_service import guard_linked_work_mutation

            check_correction_guard(self.db, work_ids=[work_id])
            guard_linked_work_mutation(self.db, [work_id])
        destination = request.get("scheduled_session_id")
        if destination == row.scheduled_session_id:
            raise ConflictError("Choose a different association.", code="association_unchanged")
        plans = []
        for identity in sorted({i for i in (destination, row.scheduled_session_id) if i}):
            plan = self.db.get(ScheduledSession, identity)
            if plan is None:
                raise EntityNotFoundError("Scheduled session", identity)
            if identity == destination and (
                not row.task_id or row.task_id != plan.task_id or self.db.get(Task, row.task_id) is None
            ):
                raise ConflictError("Association requires the same non-null task.", code="association_task_conflict")
            if identity == destination and plan.revision != request.get("expected_plan_revision"):
                raise ConflictError("Scheduled session changed.", code="revision_stale")
            plans.append(plan.model_dump(mode="json"))
        if destination is None and request.get("expected_plan_revision") is not None:
            raise ConflictError("Detach does not select a destination revision.", code="association_task_conflict")
        envelope = {
            "resource": "/recorded-work/" + work_id,
            "request": request,
            "before": row.model_dump(mode="json"),
            "plans": plans,
        }
        envelope["signature"] = signature(envelope, self.timers.correction_key())
        return envelope

    def accept(self, resource, envelope, operation_id, cutoff):
        if envelope["resource"] != resource or not hmac.compare_digest(
            envelope["signature"], signature(envelope, self.timers.correction_key())
        ):
            raise ConflictError("Association approval is invalid.", code="association_preview_invalid")
        work_id = resource.removeprefix("/recorded-work/")
        if self.preview(work_id, envelope["request"]) != envelope:
            raise ConflictError("Association review changed.", code="association_preview_stale")
        before = envelope["before"]
        after = {
            **before,
            "scheduled_session_id": envelope["request"]["scheduled_session_id"],
            "revision": before["revision"] + 1,
        }
        lineage = SessionService(self.db).correction_lineage(work_id)
        audit = {
            "id": str(uuid7()),
            "operation_id": operation_id,
            "source_identity": "saved:" + work_id,
            "source_work_id": work_id,
            "source_revision": before["revision"],
            "before_json": json.dumps(before),
            "results_json": json.dumps(
                [
                    {
                        "work_id": work_id,
                        "start_utc": before["start_time"],
                        "end_utc": before["end_time"],
                        "scheduled_session_id": after["scheduled_session_id"],
                        "rating_source_work_id": lineage["rating_source_work_id"] if lineage else work_id,
                    }
                ]
            ),
            "cutoff": cutoff,
            "action": "association",
        }
        guard = {
            "work_ids": [work_id],
            "task_ids": [before["task_id"]] if before["task_id"] else [],
            "plan_ids": [p["id"] for p in envelope["plans"]],
            "plans": [{"id": p["id"], "revision": p["revision"], "task_id": p["task_id"]} for p in envelope["plans"]],
        }
        return [{"before": before, "rows": [after]}], [audit], guard
