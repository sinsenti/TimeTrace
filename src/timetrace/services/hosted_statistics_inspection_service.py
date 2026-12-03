"""Bounded read-only evidence for the existing hosted Overview inspectors."""

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfoNotFoundError

from sqlalchemy import case, func
from sqlmodel import Session, select, text

from timetrace.core.exceptions import ValidationError
from timetrace.core.timezones import reporting_timezone
from timetrace.db.models import Session as StoredSession
from timetrace.db.models import Task
from timetrace.db.session import planning_read_snapshot
from timetrace.interfaces.api.schemas import (
    StatisticsEstimationEvidence,
    StatisticsEvidenceTask,
    StatisticsInspectionRequest,
    StatisticsInspectionResponse,
    StatisticsSessionEvidence,
)
from timetrace.interfaces.api.utils import ensure_utc


class HostedStatisticsInspectionService:
    def __init__(self, db: Session):
        self.db = db

    def read(self, request: StatisticsInspectionRequest) -> StatisticsInspectionResponse:
        try:
            zone = reporting_timezone(request.timezone)
        except ValueError, ZoneInfoNotFoundError:
            raise ValidationError("Expected an IANA reporting timezone.") from None
        if request.kind == "estimation":
            if request.value not in {"accurate", "underestimated", "overestimated"}:
                raise ValidationError("Unknown estimation bucket.")
            actual = func.sum(StoredSession.duration_seconds)
            estimate = func.coalesce(func.nullif(Task.estimated_minutes, 0), 15)
            ratio = actual * 1.0 / (estimate * 60)
            bucket = case(
                (ratio.between(0.85, 1.15), "accurate"), (ratio > 1.15, "underestimated"), else_="overestimated"
            )
            with planning_read_snapshot(self.db):
                self.db.execute(text("SET LOCAL statement_timeout = '5000ms'"))
                rows = self.db.exec(
                    select(Task, estimate, actual)
                    .join(StoredSession, StoredSession.task_id == Task.id)
                    .group_by(Task.id)
                    .having(actual != 0, bucket == request.value)
                    .order_by(Task.id)
                    .limit(2001)
                ).all()
                if len(rows) > 2000:
                    raise ValidationError(
                        "Inspection exceeds 2000 items; no partial evidence is returned.",
                        code="report_inspection_too_large",
                    )
                return StatisticsInspectionResponse(
                    kind=request.kind,
                    value=request.value,
                    timezone=request.timezone,
                    tasks=[
                        StatisticsEstimationEvidence(
                            task=StatisticsEvidenceTask(id=task.id, title=task.title, status=task.status),
                            estimate=estimate,
                            actual=actual,
                        )
                        for task, estimate, actual in rows
                    ],
                )
        start = end = None
        statement = select(StoredSession, Task).outerjoin(Task, Task.id == StoredSession.task_id)
        if request.kind == "day":
            try:
                day = date.fromisoformat(request.value)
                if day.isoformat() != request.value:
                    raise ValueError
                local_start = datetime.combine(day, time.min, zone)
                start = local_start.astimezone(UTC).replace(tzinfo=None)
                end = (local_start + timedelta(days=1)).astimezone(UTC).replace(tzinfo=None)
            except ValueError, OverflowError:
                raise ValidationError("Expected a supported YYYY-MM-DD inspection date.") from None
            statement = statement.where(StoredSession.start_time >= start, StoredSession.start_time < end)
        else:
            statement = statement.where(StoredSession.tags.contains(request.value, autoescape=True))
        with planning_read_snapshot(self.db):
            self.db.execute(text("SET LOCAL statement_timeout = '5000ms'"))
            rows = self.db.exec(statement.order_by(StoredSession.start_time, StoredSession.id).limit(2001)).all()
            if len(rows) > 2000:
                raise ValidationError(
                    "Inspection exceeds 2000 items; no partial evidence is returned.",
                    code="report_inspection_too_large",
                )
            return StatisticsInspectionResponse(
                kind=request.kind,
                value=request.value,
                timezone=request.timezone,
                total_hours=round(sum(row.duration_seconds or 0 for row, _ in rows) / 3600, 2)
                if request.kind == "day"
                else None,
                range_start_utc=ensure_utc(start),
                range_end_utc=ensure_utc(end),
                sessions=[
                    StatisticsSessionEvidence(
                        id=row.id,
                        task_id=row.task_id,
                        start_time=ensure_utc(row.start_time),
                        end_time=ensure_utc(row.end_time),
                        duration_seconds=row.duration_seconds,
                        tags=row.tags,
                        notes=row.notes,
                        kind=row.kind,
                        task=StatisticsEvidenceTask(id=task.id, title=task.title, status=task.status) if task else None,
                    )
                    for row, task in rows
                ],
            )
