"""Series projection, exceptions and materialization for recurring tasks.

The DB no longer holds pre-generated session rows for a recurring task. It holds one master
RRULE per task (`Task.recurrence_rrule` + `recurrence_dtstart`/`recurrence_duration_minutes`/
`recurrence_timezone`) and a `recurrenceexception` row for every occurrence that deviates from
it (`kind="skip"` = cancelled, `kind="override"` = materialized into a real session row).

This service is the only place that turns a rule into occurrences. `core/recurrence.py` stays
pure; everything DB-shaped lives here. Projection is deliberately **future-only**: a past
occurrence with no session row means it did not happen, and emitting it would double-render
every past day that already has a real logged row.
"""

import json
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Any

from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from timetrace.core.exceptions import ConflictError, EntityNotFoundError, ValidationError
from timetrace.core.recurrence import (
    MAX_OCCURRENCES_PER_SERIES,
    MAX_WINDOW_DAYS,
    Occurrence,
    RecurrenceSpec,
    expand,
    expand_overlapping,
    following_until,
    format_occurrence_id,
    next_occurrence,
    occurrence_at,
    parse_occurrence_id,
    preset_to_rrule,
    rrule_to_preset,
    set_until,
    validate_rrule,
)
from timetrace.core.timezones import (
    daemon_timezone_name,
    daemon_tzinfo,
    from_local_naive,
    resolve_timezone,
    to_local_naive,
)
from timetrace.db.models import RatingEntry, RecurrenceException, ScheduledSession, Task, TaskStatus
from timetrace.db.models import Session as SessionModel
from timetrace.db.session import lock_planning_writer, lock_sqlite_writer
from timetrace.interfaces.api.utils import ensure_utc

# Fingerprint written only by the removed pre-generator (see migration `0006` and the
# the `timetrace recurrence audit` command). Adoption in
# `reconcile_series` must only ever claim rows carrying this marker -- never an arbitrary real
# session that happens to sit on a projected occurrence's instant, which could just as easily be
# the user's own unrelated work coinciding with the series' usual time.
_LEGACY_PLACEHOLDER_PREFIX = "Recurring: "

_RECURRENCE_REQUEST_FIELDS = (
    "is_recurring",
    "recurrence_rule",
    "recurrence_rrule",
    "recurrence_dtstart",
    "recurrence_duration_minutes",
    "recurrence_timezone",
)


def _now_naive() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None, microsecond=0)


def _naive_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return ensure_utc(value).replace(tzinfo=None)


@dataclass(frozen=True)
class ProjectedOccurrence:
    """One virtual (not-yet-real) occurrence of a series, shaped like a session row."""

    occurrence_id: str
    task_id: str
    task_title: str
    start_utc: datetime  # naive UTC == the RECURRENCE-ID
    end_utc: datetime
    duration_seconds: int
    tags: str
    projection_revision: str

    def to_dict(self) -> dict[str, Any]:
        """The same keys a real row gets from `SessionService.list_sessions`, plus the virtual
        markers. Keeping the shape identical is what lets the calendar render both with one
        code path."""
        return {
            "id": self.occurrence_id,
            "task_id": self.task_id,
            "start_time": ensure_utc(self.start_utc).isoformat(),
            "end_time": ensure_utc(self.end_utc).isoformat(),
            "duration_seconds": self.duration_seconds,
            "tags": self.tags,
            "notes": "",
            "review_skipped": False,
            "timezone": None,
            "external_sync_id": None,
            "external_provider": None,
            "extended_properties_json": None,
            "is_virtual": True,
            "series_task_id": self.task_id,
            "occurrence_start": ensure_utc(self.start_utc).isoformat(),
            "task_title": self.task_title,
        }


def _legacy_derived_duration_seconds(estimated_minutes: int | None) -> int:
    """Duration the removed pre-generator would have written for a task.

    Mirrors the old `TaskService.schedule_recurrent_sessions_three_months`:
    `30 if estimated_minutes > 120 else estimated_minutes`, defaulting to 15 like the model.
    """
    est = 15 if estimated_minutes is None else estimated_minutes
    return (30 if est > 120 else est) * 60


def _has_legacy_placeholder_fingerprint(row: SessionModel) -> bool:
    return (row.notes or "").startswith(_LEGACY_PLACEHOLDER_PREFIX)


class RecurrenceService:
    def __init__(self, db: Session):
        self.db = db

    def preview_legacy_placeholder_audit(self, ids: set[str] | None = None) -> list[dict[str, Any]]:
        """Read-only diagnostic for the removed pre-generator, never for typed work."""
        # The DB stores naive UTC; compare naive-to-naive, never against an aware datetime.
        now_naive_utc = _now_naive()
        tz = daemon_tzinfo()

        query = (
            select(SessionModel, Task)
            .join(Task, SessionModel.task_id == Task.id, isouter=True)
            .where(SessionModel.notes.like(f"{_LEGACY_PLACEHOLDER_PREFIX}%"))
            .where(SessionModel.kind == "legacy_uncertain", SessionModel.start_time <= now_naive_utc)
            .order_by(SessionModel.start_time)
        )
        if ids is not None:
            query = query.where(SessionModel.id.in_(ids))
        rows = self.db.exec(query).all()
        linked_ids = set(
            self.db.exec(
                select(RecurrenceException.session_id).where(
                    RecurrenceException.session_id.in_([row.id for row, _ in rows])
                )
            )
        )

        rated_ids = set(self.db.exec(select(RatingEntry.target_id).where(RatingEntry.target_type == "session")).all())

        candidates = []
        for sess, task in rows:
            if not _has_legacy_placeholder_fingerprint(sess):
                continue
            duration = sess.duration_seconds or 0
            derived = _legacy_derived_duration_seconds(task.estimated_minutes) if task else None
            stamp_match = bool(task and sess.start_time.time() == task.created_at.time())
            has_rating = sess.id in rated_ids
            duration_match = derived is not None and duration == derived
            expected_notes = f"{_LEGACY_PLACEHOLDER_PREFIX}{task.title}" if task else None

            candidates.append(
                {
                    "session_id": sess.id,
                    "task_id": sess.task_id,
                    "task_title": task.title if task else None,
                    "start_local": to_local_naive(sess.start_time, tz),
                    "end_local": to_local_naive(sess.end_time, tz) if sess.end_time else None,
                    "start_time_utc": sess.start_time.isoformat(),
                    "end_time_utc": sess.end_time.isoformat() if sess.end_time else None,
                    "duration_seconds": duration,
                    "derived_duration_seconds": derived,
                    "notes": sess.notes or "",
                    "timezone": sess.timezone,
                    "external_sync_id": sess.external_sync_id,
                    "external_provider": sess.external_provider,
                    "extended_properties_json": sess.extended_properties_json,
                    "revision": sess.revision,
                    "tags": sess.tags or "",
                    "task_tags": (task.tags or "") if task else None,
                    "review_skipped": bool(sess.review_skipped),
                    "fingerprint_match": True,
                    "created_at_stamp_match": stamp_match,
                    "duration_matches_derived": duration_match,
                    "has_rating_entry": has_rating,
                    "notes_match_task_default": expected_notes is not None and (sess.notes or "") == expected_notes,
                    "tags_differ_from_task": task is not None and (sess.tags or "") != (task.tags or ""),
                    "counts_as_logged": bool(sess.end_time and sess.end_time <= now_naive_utc),
                    "eligible": bool(
                        stamp_match
                        and duration_match
                        and not sess.review_skipped
                        and not has_rating
                        and sess.end_time
                        and sess.end_time <= now_naive_utc
                        and sess.id not in linked_ids
                    ),
                }
            )
        return candidates

    def delete_audited_placeholders(
        self, preview: list[dict[str, Any]], backup: Callable[[list[dict[str, Any]]], None]
    ) -> int:
        """Revalidate the entire confirmed selection, then back it up and delete atomically."""
        confirmed = {row["session_id"]: row for row in preview if row["eligible"]}
        if not confirmed:
            return 0
        lock_sqlite_writer(self.db)
        try:
            current = self.preview_legacy_placeholder_audit(set(confirmed))
            if {row["session_id"]: row for row in current} != confirmed:
                raise ConflictError("The confirmed placeholders changed; no rows deleted. Run the audit again.")
            backup(current)
            for session_id in confirmed:
                self.db.delete(self.db.get(SessionModel, session_id))
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise
        return len(confirmed)

    # --- spec plumbing ---------------------------------------------------------------

    def spec_for_task(self, task: Task | None) -> RecurrenceSpec | None:
        """The series spec, or `None` if this task does not project.

        Fails closed: no fallback to `recurrence_rule`, `created_at` or `assigned_date`. Those
        implicit anchors are exactly what produced the old generator's 12:29:01.544567 schedule.
        """
        if not task or not task.is_recurring:
            return None
        if not task.recurrence_rrule or not task.recurrence_dtstart:
            return None
        duration = task.recurrence_duration_minutes or 0
        if duration <= 0:
            return None
        return RecurrenceSpec(
            rrule=task.recurrence_rrule,
            dtstart_utc=_naive_utc(task.recurrence_dtstart).replace(microsecond=0),
            duration_minutes=duration,
            timezone_name=task.recurrence_timezone or daemon_timezone_name(),
        )

    @staticmethod
    def touches_recurrence(incoming: dict[str, Any] | None) -> bool:
        """True when a task create/update payload carries any recurrence field."""
        if not incoming:
            return False
        return any(field in incoming for field in _RECURRENCE_REQUEST_FIELDS)

    def apply_recurrence_fields(self, task: Task, incoming: dict[str, Any] | None) -> None:
        """Single write-side normalizer for the recurrence columns.

        Called from `TaskService.create_task` and `update_task` after the incoming values have
        been assigned to `task`. `incoming` is only consulted to know what the caller *asked*
        for; the authoritative values are read back off `task`.

        `recurrence_dtstart` is derived exactly once, at first activation, and never recomputed
        by a later update -- two competing anchors are what doubled the live series.
        """
        incoming = incoming or {}

        if incoming.get("recurrence_rrule"):
            task.recurrence_rrule = str(incoming["recurrence_rrule"]).strip()
        elif incoming.get("recurrence_rule") and "recurrence_rrule" not in incoming:
            task.recurrence_rrule = preset_to_rrule(incoming["recurrence_rule"])

        if task.recurrence_dtstart is not None:
            task.recurrence_dtstart = _naive_utc(task.recurrence_dtstart).replace(microsecond=0)

        if not task.is_recurring:
            # Leave the recurrence columns intact so re-enabling restores the same series;
            # `project_range` filters on `is_recurring`, so nothing projects meanwhile.
            if task.recurrence_rrule:
                task.recurrence_rule = rrule_to_preset(task.recurrence_rrule)
            return

        if not task.recurrence_rrule:
            task.recurrence_rrule = preset_to_rrule(task.recurrence_rule)
        task.recurrence_rule = rrule_to_preset(task.recurrence_rrule)

        if not task.recurrence_timezone:
            task.recurrence_timezone = daemon_timezone_name()

        if not task.recurrence_duration_minutes or task.recurrence_duration_minutes <= 0:
            est = task.estimated_minutes or 15
            task.recurrence_duration_minutes = 30 if est > 120 else est

        if task.recurrence_dtstart is None:
            task.recurrence_dtstart = self._derive_dtstart(task)

        validate_rrule(task.recurrence_rrule, task.recurrence_dtstart, task.recurrence_timezone)

    def _derive_dtstart(self, task: Task) -> datetime:
        """First-activation anchor: `assigned_date` at 09:00 **local** if it parses, else
        `created_at`, else now. Second precision."""
        tz = resolve_timezone(task.recurrence_timezone)
        if task.assigned_date:
            raw = str(task.assigned_date).strip().replace(" ", "T")
            try:
                if "T" not in raw:
                    raw = f"{raw}T09:00:00"
                local_naive = datetime.fromisoformat(raw).replace(tzinfo=None)
                return from_local_naive(local_naive, tz).replace(second=0, microsecond=0)
            except ValueError:
                pass
        base = _naive_utc(task.created_at) or _now_naive()
        return base.replace(second=0, microsecond=0)

    def list_recurring_tasks(self) -> list[Task]:
        """Active recurring tasks: `is_recurring`, a rule, and not on a completed status."""
        tasks = list(
            self.db.exec(
                select(Task).where(
                    Task.is_recurring == True,  # noqa: E712 -- SQL boolean, not Python truthiness
                    Task.recurrence_rrule.is_not(None),
                )
            ).all()
        )
        if not tasks:
            return []
        completed = self._completed_status_names()
        return [t for t in tasks if (t.status or "").strip().lower() not in completed]

    def _completed_status_names(self) -> set[str]:
        names = {"done", "completed"}
        for st in self.db.exec(select(TaskStatus).where(TaskStatus.is_completed == True)).all():  # noqa: E712
            if st.name:
                names.add(st.name.strip().lower())
        return names

    # --- projection ------------------------------------------------------------------

    def project_range(
        self,
        start: datetime,
        end: datetime,
        *,
        overlap: bool = False,
        task_ids: set[str] | None = None,
        live_after: datetime | None = None,
    ) -> list[ProjectedOccurrence]:
        """Live projections in a bounded window. Legacy Calendar selects by start; planning by overlap."""
        lower_req, upper = _naive_utc(start), _naive_utc(end)
        if (upper - lower_req) > timedelta(days=MAX_WINDOW_DAYS):
            raise ValidationError(f"Requested range exceeds the maximum of {MAX_WINDOW_DAYS} days.")
        now = _now_naive()
        if lower_req >= upper or (upper <= now and not overlap):
            return []

        candidates = []
        for task in self.list_recurring_tasks():
            if task_ids is not None and task.id not in task_ids:
                continue
            spec = self.spec_for_task(task)
            if not spec:
                continue
            if overlap:
                occurrences = expand_overlapping(
                    spec, lower_req, upper, task.id, live_after=now if live_after is None else live_after
                )
            else:
                lower = max(lower_req, now - timedelta(minutes=spec.duration_minutes))
                cutoff = max(now, lower_req)
                occurrences = [occ for occ in expand(spec, lower, upper, task.id) if occ.end_utc > cutoff]
            candidates.extend((task, occ) for occ in occurrences)
        if not candidates:
            return []

        task_ids = list({task.id for task, _ in candidates})
        first_start = min(occ.start_utc for _, occ in candidates)
        last_end = max(occ.end_utc for _, occ in candidates)
        exceptions = self._exceptions_in_window(task_ids, first_start, upper)
        # A legacy interval can suppress a projection even when the legacy interval starts
        # after the requested window ends. Use the same interval as single-occurrence reads.
        intervals = self._real_session_intervals(task_ids, first_start, last_end if overlap else upper)
        result = [
            self._to_projected(task, occ.start_utc, occ.end_utc)
            for task, occ in candidates
            if (task.id, occ.start_utc) not in exceptions
            and not self._occurrence_covered(intervals.get(task.id, ()), occ.start_utc, occ.end_utc)
        ]
        result.sort(key=lambda occurrence: occurrence.start_utc)
        return result

    def project_task(self, task: Task, start: datetime, end: datetime) -> list[ProjectedOccurrence]:
        """Virtual occurrences of one series (still future-only)."""
        spec = self.spec_for_task(task)
        if not spec:
            return []
        lower = max(_naive_utc(start), _now_naive())
        upper = _naive_utc(end)
        if lower >= upper:
            return []
        exceptions = self._exceptions_in_window([task.id], lower, upper)
        intervals = self._real_session_intervals([task.id], lower, upper).get(task.id, ())
        return [
            self._to_projected(task, occ.start_utc, occ.end_utc)
            for occ in expand(spec, lower, upper, task.id)
            if (task.id, occ.start_utc) not in exceptions
            and not self._occurrence_covered(intervals, occ.start_utc, occ.end_utc)
        ]

    def next_upcoming(self, within_days: int = 30) -> ProjectedOccurrence | None:
        """The soonest future occurrence across every active series, skipping exceptions."""
        now = _now_naive()
        horizon = now + timedelta(days=min(within_days, MAX_WINDOW_DAYS))
        # No adoption pass here: `/timer/status` is polled every few seconds and this is a
        # display-only lookup, so it must stay read-only and cheap.
        occurrences = self.project_range(now, horizon)
        return occurrences[0] if occurrences else None

    def next_occurrence_for_task(self, task: Task, after: datetime | None = None) -> ProjectedOccurrence | None:
        """The next occurrence of one series, skipping `skip` exceptions.

        Used for the Target Day badge (settled owner decision Q1: the badge shows the next
        occurrence rather than a stored, mutated `assigned_date`). Pure rule arithmetic plus at
        most a handful of exception lookups -- no expansion over a wide window.
        """
        spec = self.spec_for_task(task)
        if not spec:
            return None
        cursor = _naive_utc(after) if after else _now_naive()
        for _ in range(32):
            occ = next_occurrence(spec, cursor, task.id)
            if occ is None:
                return None
            exc = self.get_exception(task.id, occ.start_utc)
            if exc is None:
                intervals = self._real_session_intervals([task.id], occ.start_utc, occ.end_utc).get(task.id, ())
                if not self._occurrence_covered(intervals, occ.start_utc, occ.end_utc):
                    return self._to_projected(task, occ.start_utc, occ.end_utc)
            cursor = occ.start_utc
        return None

    def _to_projected(self, task: Task, start_utc: datetime, end_utc: datetime) -> ProjectedOccurrence:
        occurrence_id = format_occurrence_id(task.id, start_utc)
        # A virtual has no stored revision; detect changes to its projection and source rule.
        basis = (
            occurrence_id,
            end_utc.isoformat(),
            task.title,
            task.tags or "",
            task.recurrence_rrule,
            task.recurrence_dtstart.isoformat(),
            task.recurrence_timezone,
        )
        if self.db.get_bind().dialect.name == "sqlite":
            from timetrace.services.google_plan_scope_service import overlays

            policies = overlays(self.db, task_id=task.id)
            if policies:
                basis += ([(p.id, p.changes_json, p.reset) for p in policies],)
        return ProjectedOccurrence(
            occurrence_id=occurrence_id,
            task_id=task.id,
            task_title=task.title,
            start_utc=start_utc,
            end_utc=end_utc,
            duration_seconds=int((end_utc - start_utc).total_seconds()),
            tags=task.tags or "",
            projection_revision=sha256(json.dumps(basis).encode()).hexdigest(),
        )

    def _exceptions_in_window(
        self, task_ids: list[str], lower: datetime, upper: datetime
    ) -> dict[tuple[str, datetime], RecurrenceException]:
        if not task_ids:
            return {}
        rows = self.db.exec(
            select(RecurrenceException).where(
                RecurrenceException.task_id.in_(task_ids),
                RecurrenceException.occurrence_start >= lower,
                RecurrenceException.occurrence_start < upper,
            )
        ).all()
        return {(r.task_id, _naive_utc(r.occurrence_start)): r for r in rows}

    def _real_session_intervals(
        self, task_ids: list[str], lower: datetime, upper: datetime
    ) -> dict[str, list[tuple[datetime, datetime]]]:
        """Real (non-virtual) session rows of `task_ids` whose interval can overlap `[lower,
        upper)`, keyed by task id. Used only to *suppress* a projected occurrence at display
        time -- never to adopt/claim the row -- so `reconcile_series`'s narrowed adoption stays
        the only path that can make a session deletable via the series.
        """
        if not task_ids:
            return {}
        rows = self.db.exec(
            select(SessionModel).where(
                SessionModel.task_id.in_(task_ids),
                SessionModel.kind == "legacy_uncertain",
                SessionModel.start_time < upper,
            )
        ).all()
        intervals: dict[str, list[tuple[datetime, datetime]]] = {}
        for row in rows:
            if not row.start_time or not row.task_id:
                continue
            row_start = _naive_utc(row.start_time)
            row_end = _naive_utc(row.end_time) if row.end_time else row_start
            if row_end <= row_start:
                # Zero-duration / still-open row: treat as covering at least an instant so an
                # occurrence starting exactly there is still suppressed.
                row_end = row_start + timedelta(seconds=1)
            if row_end <= lower:
                continue
            intervals.setdefault(row.task_id, []).append((row_start, row_end))
        return intervals

    @staticmethod
    def _occurrence_covered(
        intervals: list[tuple[datetime, datetime]] | tuple[()], occ_start: datetime, occ_end: datetime
    ) -> bool:
        """True if a real session interval overlaps the occurrence's `[occ_start, occ_end)`.

        Overlap, not exact-start equality: a user's 09:00-11:00 block plainly covers a
        09:00-09:30 occurrence and would otherwise still render a duplicate ghost inside it.
        """
        return any(s < occ_end and occ_start < e for s, e in intervals)

    def get_exception(self, task_id: str, occurrence_start: datetime) -> RecurrenceException | None:
        return self.db.exec(
            select(RecurrenceException).where(
                RecurrenceException.task_id == task_id,
                RecurrenceException.occurrence_start == _naive_utc(occurrence_start),
            )
        ).first()

    def exception_for_session(self, session_id: str) -> RecurrenceException | None:
        return self.db.exec(select(RecurrenceException).where(RecurrenceException.session_id == session_id)).first()

    def exception_for_plan(self, plan_id: str) -> RecurrenceException | None:
        return self.db.exec(
            select(RecurrenceException).where(RecurrenceException.scheduled_session_id == plan_id)
        ).one_or_none()

    # --- exceptions / materialization ------------------------------------------------

    def resolve_occurrence(self, occurrence_id: str, *, planning: bool = False) -> tuple[Task, datetime]:
        parsed = parse_occurrence_id(occurrence_id)
        if not parsed:
            raise ValidationError(f"'{occurrence_id}' is not a recurrence occurrence id.")
        task_id, occurrence_start = parsed
        task = self.db.get(Task, task_id)
        if not task:
            raise EntityNotFoundError("Task", task_id)
        if not self.spec_for_task(task):
            if planning:
                raise EntityNotFoundError("Occurrence", occurrence_id)
            raise ValidationError(f"Task '{task_id}' has no active recurrence to project.")
        return task, occurrence_start

    def _occurrence_at(self, task: Task | None, start: datetime) -> Occurrence | None:
        spec = self.spec_for_task(task)
        return occurrence_at(spec, start, task.id) if task is not None and spec is not None else None

    def occurrence_exists(self, task: Task | None, occurrence_start: datetime) -> bool:
        return self._occurrence_at(task, occurrence_start) is not None

    def projected_occurrence(
        self, occurrence_id: str, *, planning: bool = False, accepted_at: datetime | None = None
    ) -> ProjectedOccurrence:
        """Read without materializing; accepted_at is only for replaying durable timer intent.

        Replay checks liveness at acceptance, but still validates the current task graph,
        exception, coverage and projection token. Ordinary planning reads use the present.
        """
        task, occurrence_start = self.resolve_occurrence(occurrence_id, planning=planning)
        existing = self.get_exception(task.id, occurrence_start)
        if existing:
            raise EntityNotFoundError("Occurrence", occurrence_id)
        occurrence = self._occurrence_at(task, occurrence_start)
        if occurrence is None:
            raise EntityNotFoundError("Occurrence", occurrence_id)
        end = occurrence.end_utc
        if planning:
            cutoff = accepted_at.astimezone(UTC).replace(tzinfo=None) if accepted_at is not None else _now_naive()
            effective_end = end
            if self.db.get_bind().dialect.name == "sqlite":
                from timetrace.services.google_plan_scope_service import native_fields

                effective, _ = native_fields(self.db, task.id, occurrence_start, end)
                effective_end = datetime.fromisoformat(effective["time"][1]).replace(tzinfo=None)
            if effective_end <= cutoff or (task.status or "").strip().lower() in self._completed_status_names():
                raise EntityNotFoundError("Occurrence", occurrence_id)
            intervals = self._real_session_intervals([task.id], occurrence_start, end)
            if self._occurrence_covered(intervals.get(task.id, ()), occurrence_start, end):
                raise EntityNotFoundError("Occurrence", occurrence_id)
        return self._to_projected(task, occurrence_start, end)

    def materialize(self, occurrence_id: str) -> SessionModel:
        """Turn a virtual occurrence into a real session row + an `override` exception.

        Idempotent: a second call returns the session row the first call created.
        """
        task, occurrence_start = self.resolve_occurrence(occurrence_id)

        existing = self.get_exception(task.id, occurrence_start)
        if existing:
            if existing.kind == "override" and existing.session_id:
                session = self.db.get(SessionModel, existing.session_id)
                if session:
                    return session
                # The row was deleted out from under the exception; treat as cancelled.
                raise ValidationError("This occurrence was already removed.")
            raise ValidationError("This occurrence was cancelled.")

        occurrence = self._occurrence_at(task, occurrence_start)
        if occurrence is None:
            raise EntityNotFoundError("Occurrence", occurrence_id)

        if occurrence.end_utc <= _now_naive():
            # An in-progress occurrence (start <= now < end) is exactly the "I'm working it
            # now" case and stays materializable; one that has fully elapsed with no row simply
            # did not happen, and writing a session for it now would fabricate work never logged.
            raise ValidationError("This occurrence has already elapsed and cannot be logged retroactively.")

        session = SessionModel(
            task_id=task.id,
            start_time=occurrence.start_utc,
            end_time=occurrence.end_utc,
            duration_seconds=int((occurrence.end_utc - occurrence.start_utc).total_seconds()),
            tags=task.tags or "",
            notes="",
        )
        self.db.add(session)
        self.db.flush()
        self.db.add(
            RecurrenceException(
                task_id=task.id,
                occurrence_start=occurrence_start,
                kind="override",
                session_id=session.id,
            )
        )
        # Caller holds the writer lock and commits the materialization with its edit.
        self.db.flush()
        return session

    def skip(self, task_id: str, occurrence_start: datetime, *, commit: bool = True) -> None:
        """Cancel one occurrence. Converts an existing `override` into a `skip`."""
        occurrence_start = _naive_utc(occurrence_start)
        existing = self.get_exception(task_id, occurrence_start)
        if existing:
            if existing.scheduled_session_id is not None:
                raise self._protected_plan_delete()
            existing.kind = "skip"
            existing.session_id = None
            self.db.add(existing)
        else:
            self.db.add(RecurrenceException(task_id=task_id, occurrence_start=occurrence_start, kind="skip"))
        if commit:
            self.db.commit()

    def truncate_series(self, task_id: str, from_occurrence_start: datetime, *, commit: bool = True) -> int:
        """End the series just before `from_occurrence_start` ("this and following").

        Deletes the exceptions at or after that instant and the materialized session rows of
        the `override` ones -- but **only** rows whose `start_time` is in the future. Logged
        past work is never deleted by a scope operation.

        Truncating at or before the series' first occurrence would write a rule with `UNTIL`
        before `DTSTART` -- zero occurrences, forever -- which `validate_rrule` would reject on
        every future save. That case (and any other anchor that happens to zero out the rule)
        disables recurrence instead of persisting an empty rule. Earlier exception rows
        still belong outside the requested deletion scope.
        """
        lock_sqlite_writer(self.db)
        task = self.db.get(Task, task_id)
        if not task:
            raise EntityNotFoundError("Task", task_id)

        anchor = _naive_utc(from_occurrence_start)
        if task.recurrence_rrule:
            tz = resolve_timezone(task.recurrence_timezone)
            spec = self.spec_for_task(task)
            until_local = following_until(spec, anchor) if spec else to_local_naive(anchor - timedelta(seconds=1), tz)
            candidate_rrule = set_until(task.recurrence_rrule, until_local) if until_local else task.recurrence_rrule
            try:
                validate_rrule(candidate_rrule, task.recurrence_dtstart, task.recurrence_timezone)
            except ValidationError:
                candidate_rrule = None
            changes_rule = candidate_rrule != task.recurrence_rrule
            if changes_rule:
                self._guard_series_task_write(task_id)
            deleted = self._drop_exceptions(task_id, at_or_after=anchor)
            if changes_rule:
                task.recurrence_rrule = candidate_rrule
                task.recurrence_rule = rrule_to_preset(candidate_rrule) if candidate_rrule else None
                if candidate_rrule is None:
                    task.is_recurring = False
                self.invalidate_plan_revisions(task_id)

        else:
            deleted = self._drop_exceptions(task_id, at_or_after=anchor)
        if commit:
            self.db.commit()
        return deleted

    def end_series(self, task_id: str, *, commit: bool = True) -> int:
        """Stop the series entirely ("all"). Past logged rows are never touched."""
        lock_sqlite_writer(self.db)
        task = self.db.get(Task, task_id)
        if not task:
            raise EntityNotFoundError("Task", task_id)
        if task.is_recurring or task.recurrence_rrule is not None or task.recurrence_rule is not None:
            self._guard_series_task_write(task_id)

        deleted = self._drop_exceptions(task_id, at_or_after=None)
        task.is_recurring = False
        task.recurrence_rrule = None
        task.recurrence_rule = None
        self.db.add(task)

        if commit:
            self.db.commit()
        return deleted

    def _drop_exceptions(self, task_id: str, at_or_after: datetime | None) -> int:
        """Delete exception rows (optionally only from an instant onwards) plus the session rows
        of `override` ones that are still in the future. Returns the session-row delete count."""
        now = _now_naive()
        query = select(RecurrenceException).where(RecurrenceException.task_id == task_id)
        if at_or_after is not None:
            query = query.where(RecurrenceException.occurrence_start >= at_or_after)
        protected = query.where(RecurrenceException.scheduled_session_id.is_not(None)).limit(1)
        if self.db.exec(protected).first() is not None:
            raise self._protected_plan_delete()
        # Preserve fingerprinted legacy ownership reconciliation, but only on this explicit
        # mutation (never a range read). This also resolves stale legacy links before clearing.
        self.reconcile_series(task_id, commit=False)
        deleted_sessions = 0
        for exc in self.db.exec(query).all():
            if exc.kind == "override" and exc.session_id:
                session = self.db.get(SessionModel, exc.session_id)
                if session and session.kind == "legacy_uncertain" and _naive_utc(session.start_time) > now:
                    self.db.delete(session)
                    deleted_sessions += 1
            self.db.delete(exc)
        return deleted_sessions

    @staticmethod
    def _protected_plan_delete() -> ConflictError:
        return ConflictError(
            "This scope would remove a scheduled occurrence. Plan deletion is not supported yet.",
            code="plan_delete_unsupported",
        )

    def set_series_duration(self, task_id: str, duration_minutes: int, *, exclude_plan_id: str | None = None) -> None:
        """Stage a series resize in the caller's transaction, leaving existing overrides alone."""
        if duration_minutes <= 0:
            raise ValidationError("Recurrence duration must be a positive number of minutes.")
        lock_planning_writer(self.db)
        task = self.db.get(Task, task_id)
        if not task:
            raise EntityNotFoundError("Task", task_id)
        if not task.is_recurring or not task.recurrence_rrule:
            raise ValidationError("Task is not recurring, so it has no series duration.")
        if task.recurrence_duration_minutes != duration_minutes:
            self._guard_series_task_write(task_id)
            task.recurrence_duration_minutes = duration_minutes
            self.invalidate_plan_revisions(task_id, exclude_plan_id=exclude_plan_id)

    def _guard_series_task_write(self, task_id: str) -> None:
        """Under SQLite reservation, protect the full task snapshot needed by assignment replay."""
        from timetrace.services.correction_guards import check_correction_guard

        if self.db.get_bind().dialect.name != "postgresql":
            check_correction_guard(self.db, task_ids=[task_id], assignment_only=True)

    def invalidate_plan_revisions(self, task_id: str, *, exclude_plan_id: str | None = None) -> None:
        """A linked plan's revision also protects its use as a series-resize target."""
        from timetrace.services.correction_guards import check_correction_guard

        lock_planning_writer(self.db)
        targets = select(RecurrenceException.scheduled_session_id).where(RecurrenceException.task_id == task_id)
        statement = update(ScheduledSession).where(ScheduledSession.id.in_(targets))
        affected = select(ScheduledSession.id).where(ScheduledSession.id.in_(targets))
        if exclude_plan_id is not None:
            statement = statement.where(ScheduledSession.id != exclude_plan_id)
            affected = affected.where(ScheduledSession.id != exclude_plan_id)
        if self.db.get_bind().dialect.name != "postgresql":
            check_correction_guard(self.db, plan_ids=self.db.exec(affected).all())
        self.db.execute(statement.values(revision=ScheduledSession.revision + 1))

    @staticmethod
    def _legacy_adoption_candidate(row: SessionModel, now: datetime) -> bool:
        # Never claim ordinary uncertain history just because it overlaps a projection.
        return (
            row.kind == "legacy_uncertain"
            and row.task_id is not None
            and row.start_time > now
            and _has_legacy_placeholder_fingerprint(row)
        )

    def unclaimed_legacy_anchor(self, row: SessionModel) -> datetime | None:
        """A selected exact legacy anchor that a write would claim, or no match."""
        if not self._legacy_adoption_candidate(row, _now_naive()):
            return None
        task = self.db.get(Task, row.task_id)
        if self.get_exception(row.task_id, row.start_time) or not self.occurrence_exists(task, row.start_time):
            return None
        return row.start_time

    def reconcile_legacy_occurrence(self, row: SessionModel) -> RecurrenceException | None:
        """Under the writer lock, resolve a selected row's anchor before editing or deleting it."""
        linked = self.exception_for_session(row.id)
        if linked:
            return linked
        anchor = self.unclaimed_legacy_anchor(row)
        if anchor is None:
            return None
        linked = RecurrenceException(task_id=row.task_id, occurrence_start=anchor, kind="override", session_id=row.id)
        self.db.add(linked)
        return linked

    def reconcile_series(self, task_id: str, *, commit: bool = True) -> int:
        """Idempotent legacy adoption/cleanup during explicit writes.

        Two directions, both exact-match only and both future-only:

        * a real future session row of the task sitting **exactly** on a projected occurrence
          with no exception is adopted as `kind="override"` (this is what stops a legacy DB
          double-rendering rows the old generator left at occurrence instants);
        * an obsolete legacy override is unlinked, preserving its session row. Skips and
          typed overrides retain their anchors, so re-enabling or changing a rule back does
          not resurrect a cancelled or explicitly scheduled occurrence.

        Past exceptions are never touched. Nor is an exception whose `occurrence_start` sits
        beyond the horizon this method actually expanded: `expand()` is bounded by both
        `MAX_WINDOW_DAYS` and `MAX_OCCURRENCES_PER_SERIES`, and a high-frequency rule can hit
        the occurrence cap well inside the day window. An exception past whichever boundary was
        actually hit is not "no longer an occurrence" -- it is simply outside what this call
        looked at -- and must be left alone rather than judged stale and deleted. Returns the
        number of rows changed.
        """
        task = self.db.get(Task, task_id)
        if not task:
            return 0
        spec = self.spec_for_task(task)
        now = _now_naive()
        horizon = now + timedelta(days=MAX_WINDOW_DAYS)

        exceptions = list(self.db.exec(select(RecurrenceException).where(RecurrenceException.task_id == task_id)).all())
        changes = 0

        occurrence_starts: set[datetime] = set()
        expanded_horizon = horizon
        if spec:
            expanded = expand(spec, now, horizon, task_id)
            occurrence_starts = {occ.start_utc for occ in expanded}
            if len(expanded) >= MAX_OCCURRENCES_PER_SERIES:
                # Truncated by the occurrence cap, not the day window -- only judge staleness
                # up to the last occurrence actually expanded.
                expanded_horizon = expanded[-1].start_utc

        for exc in exceptions:
            occ_start = _naive_utc(exc.occurrence_start)
            if exc.kind == "skip" or exc.scheduled_session_id is not None or occ_start <= now:
                continue
            if occ_start > expanded_horizon:
                # Outside the horizon this call actually expanded -- unknown, not stale.
                continue
            if occ_start in occurrence_starts:
                continue
            # No longer an occurrence of the current rule.
            self.db.delete(exc)
            changes += 1

        if not spec:
            if changes and commit:
                self.db.commit()
            return changes

        linked_session_ids = {e.session_id for e in exceptions if e.session_id}
        claimed = {_naive_utc(e.occurrence_start) for e in exceptions if _naive_utc(e.occurrence_start) > now}
        future_rows = self.db.exec(
            select(SessionModel).where(
                SessionModel.task_id == task_id,
                SessionModel.kind == "legacy_uncertain",
                SessionModel.start_time > now,
            )
        ).all()
        for row in future_rows:
            if row.id in linked_session_ids or not self._legacy_adoption_candidate(row, now):
                continue
            start = _naive_utc(row.start_time)
            if start not in occurrence_starts or start in claimed:
                continue
            self.db.add(
                RecurrenceException(
                    task_id=task_id,
                    occurrence_start=start,
                    kind="override",
                    session_id=row.id,
                )
            )
            claimed.add(start)
            changes += 1

        if changes and commit:
            try:
                self.db.commit()
            except IntegrityError:
                self.db.rollback()
                return 0
        return changes

    def detach_sessions(self, session_ids: list[str]) -> None:
        """Called before real session rows are deleted elsewhere (completion policy clearing).

        An `override` exception whose row disappears would otherwise dangle *and* let the
        occurrence re-project, resurrecting work the user just cleared. Convert it to a `skip`.
        """
        if not session_ids:
            return
        rows = self.db.exec(select(RecurrenceException).where(RecurrenceException.session_id.in_(session_ids))).all()
        for exc in rows:
            exc.kind = "skip"
            exc.session_id = None
            self.db.add(exc)

    def delete_for_task(self, task_ids: list[str]) -> None:
        """Drop exception rows for tasks about to be deleted (no cascade exists for them)."""
        if not task_ids:
            return
        rows = self.db.exec(select(RecurrenceException).where(RecurrenceException.task_id.in_(task_ids))).all()
        for exc in rows:
            self.db.delete(exc)


__all__ = ["ProjectedOccurrence", "RecurrenceService"]
