"""Local recurrence policy, composed over immutable anchors without materializing projections."""

import json
from datetime import UTC, datetime, timedelta

from sqlalchemy import or_
from sqlmodel import select

from timetrace.core.exceptions import ConflictError
from timetrace.db.models import (
    GoogleCalendarDestination,
    GoogleCalendarSource,
    GooglePlanOccurrence,
    GooglePlanPublication,
    GooglePlanScopeOverlay,
    RecurrenceException,
    ScheduledSession,
    Task,
)

MAX_SCOPE_ITEMS = 500
MAX_SCOPE_OVERLAYS = 100


def overlays(db, *, row=None, task_id=None):
    query = select(GooglePlanScopeOverlay).order_by(GooglePlanScopeOverlay.id)
    if row is not None:
        query = query.where(
            GooglePlanScopeOverlay.destination_id == row.destination_id,
            GooglePlanScopeOverlay.master_id == row.master_id,
        )
    if task_id is not None:
        query = query.where(GooglePlanScopeOverlay.native_task_id == task_id)
    return list(db.exec(query))


def compose(fields, policies, anchor, *, native=False):
    """Newest applicable value wins per field; time offsets are relative to the unmodified slot."""
    base = dict(fields)
    result, owner = dict(base), None
    synced = dict(base)
    # Accepted master fields form the shared baseline; private exceptions always outrank it.
    for policy in sorted(policies, key=lambda policy: (policy.local_only, policy.id)):
        cutoff = policy.native_cutoff if native else policy.provider_cutoff
        until = policy.native_until if native else policy.provider_until
        if anchor is None or cutoff is None or anchor < cutoff or until is not None and anchor >= until:
            continue
        if policy.reset:
            result, owner = dict(synced), None
            continue
        changes = json.loads(policy.changes_json)
        result.update({key: value for key, value in changes.items() if key in ("title", "notes")})
        if "offset_seconds" in changes:
            offset = (
                changes.get("native_offset_seconds", changes["offset_seconds"]) if native else changes["offset_seconds"]
            )
            left = anchor.replace(tzinfo=UTC) + timedelta(seconds=offset)
            right = left + timedelta(seconds=changes["duration_seconds"])
            result["time"] = [left.isoformat(), right.isoformat()]
        if policy.local_only:
            owner = policy.id
        else:
            synced = dict(result)
    return result, owner


def provider_fields(db, row, fields):
    if not fields or "time" not in fields:
        return fields, None
    # Accepted provider masters update cached events themselves; do not mask later isolated edits.
    return compose(fields, [policy for policy in overlays(db, row=row) if policy.local_only], row.anchor)


class GooglePlanScopeService:
    def __init__(self, recurrence):
        self.recurrence = recurrence
        self.db = recurrence.db

    def snapshot(self, row, link, edit, scope, cutoff=None, *, replacing=False, native_selection=None):
        from timetrace.services.correction_guards import check_correction_guard
        from timetrace.services.google_plan_recurrence_service import occurrence_fields
        from timetrace.services.google_plan_sync_service import GooglePlanSyncService, plan_context

        sync = GooglePlanSyncService(self.recurrence.publication)
        now = self.recurrence.google.clock().astimezone(UTC).replace(tzinfo=None)
        destination = self.db.get(GoogleCalendarDestination, row.destination_id)
        source = self.db.get(GoogleCalendarSource, destination.source_id)
        if source.stale:
            raise ConflictError("Refresh the stale Plans source first.", code="google_review_stale")
        authority = {"destination": destination.model_dump(mode="json"), "source": source.model_dump(mode="json")}
        policies = overlays(self.db, row=row)
        if len(policies) >= (MAX_SCOPE_ITEMS if replacing else MAX_SCOPE_OVERLAYS):
            raise ConflictError("Local scope policy limit reached.", code="google_recurrence_limit")
        if row.anchor is None or row.anchor <= now:
            raise ConflictError("Only future anchors may be edited.", code="google_plan_review_required")
        if native_selection:
            selected = native_selection["selected"]
        else:
            selected = sync.snapshot(link, json.loads(link.payload_json), None, False)
            sync.propose_edit(selected, edit)
        bindings = list(
            self.db.exec(
                select(GooglePlanOccurrence, RecurrenceException)
                .join(RecurrenceException, RecurrenceException.scheduled_session_id == GooglePlanOccurrence.plan_id)
                .where(
                    GooglePlanOccurrence.destination_id == row.destination_id,
                    GooglePlanOccurrence.master_id == row.master_id,
                )
                .order_by(GooglePlanOccurrence.id)
                .limit(MAX_SCOPE_ITEMS + 1)
            )
        )
        mapping = {
            (exception.task_id, (exception.occurrence_start - occurrence.anchor).total_seconds())
            for occurrence, exception in bindings
            if occurrence.anchor is not None
        }
        if native_selection:
            mapping.add((native_selection["task_id"], (native_selection["anchor"] - row.anchor).total_seconds()))
        if len(mapping) > 1 or len(bindings) > MAX_SCOPE_ITEMS:
            raise ConflictError(
                "Native series anchor mapping is ambiguous.", code="google_recurrence_scope_unsupported"
            )
        native_task_id, anchor_offset = next(iter(mapping), (None, 0))
        native_anchor = row.anchor + timedelta(seconds=anchor_offset)
        cutoff = row.anchor if scope in ("following", "only_this") else cutoff or now
        if cutoff > now and scope == "all":
            raise ConflictError("Scope preview time is invalid.", code="google_review_stale")
        native_cutoff = native_anchor if native_task_id and scope in ("following", "only_this") else cutoff
        task = self.db.get(Task, native_task_id) if native_task_id else None
        exceptions = []
        if task:
            foreign_binding = self.db.exec(
                select(GooglePlanOccurrence.id)
                .join(RecurrenceException, RecurrenceException.scheduled_session_id == GooglePlanOccurrence.plan_id)
                .where(
                    RecurrenceException.task_id == task.id,
                    or_(
                        GooglePlanOccurrence.destination_id != row.destination_id,
                        GooglePlanOccurrence.master_id != row.master_id,
                    ),
                )
            ).first()
            if foreign_binding:
                raise ConflictError(
                    "Native series is linked to multiple provider series.", code="google_recurrence_scope_unsupported"
                )
            exceptions = list(
                self.db.exec(
                    select(RecurrenceException)
                    .where(RecurrenceException.task_id == task.id)
                    .order_by(RecurrenceException.id)
                    .limit(MAX_SCOPE_ITEMS + 1)
                )
            )
            check_correction_guard(self.db, task_ids=[task.id])
            from timetrace.services.multiple_timer_service import MultipleTimerService

            pending = MultipleTimerService(self.db).store.inspect().get("pending_operation") or {}
            capture = pending.get("plan_capture") or {}
            if capture.get("task_id") == task.id:
                raise ConflictError("Recover the accepted native capture first.", code="projection_pending")
        candidates = list(
            self.db.exec(
                select(GooglePlanOccurrence)
                .where(
                    GooglePlanOccurrence.destination_id == row.destination_id,
                    GooglePlanOccurrence.master_id == row.master_id,
                )
                .order_by(GooglePlanOccurrence.id)
                .limit(MAX_SCOPE_ITEMS + 1)
            )
        )
        if native_selection:
            candidates.append(row)  # Transient anchor descriptor, not a persisted Google occurrence.
        if len(candidates) > MAX_SCOPE_ITEMS or len(exceptions) > MAX_SCOPE_ITEMS:
            raise ConflictError("Scope exceeds the bounded planning limit.", code="google_recurrence_limit")
        affected, preserved = [], []
        for candidate in candidates:
            if candidate.anchor is None or candidate.anchor < cutoff or scope == "only_this" and candidate.id != row.id:
                continue
            # An explicit this-only exception and native override outrank a broad overlay.
            exception = next((e for e in exceptions if e.scheduled_session_id == candidate.plan_id), None)
            if candidate.id != row.id and (
                candidate.local_only and not candidate.local_overlay_id or exception is not None
            ):
                preserved.append(candidate.model_dump(mode="json"))
                continue
            fields = occurrence_fields(json.loads(candidate.event_json))
            if not fields:
                continue  # Tombstones/skips are never resurrected.
            if candidate.read_only_reason or "time" not in fields:
                raise ConflictError("Scope includes a read-only occurrence.", code="google_recurrence_unsupported")
            context, publication = None, None
            if candidate.plan_id:
                plan = self.db.get(ScheduledSession, candidate.plan_id)
                if plan is None:
                    continue  # Preserve native removals.
                publication = self.db.exec(
                    select(GooglePlanPublication).where(GooglePlanPublication.plan_id == plan.id)
                ).one_or_none()
                if not publication or publication.state != "saved" or publication.conflict_json:
                    raise ConflictError("Reconcile every affected copy first.", code="google_plan_review_required")
                context = plan_context(self.db, plan.id)
                if context["work"] or context["unfinished_timers"] or plan.start_time <= now:
                    raise ConflictError(
                        "Scope includes protected work/history/timers.", code="google_plan_review_required"
                    )
                check_correction_guard(self.db, plan_ids=[plan.id], task_ids=[plan.task_id] if plan.task_id else [])
            affected.append(
                {
                    "occurrence": candidate.model_dump(mode="json"),
                    "link": publication.model_dump(mode="json") if publication else None,
                    "context": context,
                }
            )
        if not any(item["occurrence"]["id"] == row.id for item in affected):
            raise ConflictError("Selected occurrence is protected or removed.", code="google_plan_review_required")
        proposed = selected["local"]
        changes = {key: proposed[key] for key in ("title", "notes") if key in edit.model_fields_set}
        current_plan = self.db.get(ScheduledSession, row.plan_id) if row.plan_id else None
        current_time = (
            selected["base"]["time"]
            if native_selection
            else [value.replace(tzinfo=UTC).isoformat() for value in (current_plan.start_time, current_plan.end_time)]
        )
        if proposed["time"] != current_time:
            left, right = [datetime.fromisoformat(value) for value in proposed["time"]]
            changes.update(
                offset_seconds=(left.replace(tzinfo=None) - row.anchor).total_seconds(),
                duration_seconds=(right - left).total_seconds(),
            )
            if native_task_id:
                changes["native_offset_seconds"] = (left.replace(tzinfo=None) - native_anchor).total_seconds()
        # A policy cannot create arbitrarily wide query-side scans or move a future plan into history.
        if (
            abs(changes.get("offset_seconds", 0)) > 366 * 86400
            or abs(changes.get("native_offset_seconds", 0)) > 366 * 86400
            or changes.get("duration_seconds", 0) > 366 * 86400
        ):
            raise ConflictError("Scoped time change exceeds the planning bound.", code="google_recurrence_limit")
        for item in affected:
            candidate = (
                row
                if native_selection and item["occurrence"]["id"] == row.id
                else self.db.get(GooglePlanOccurrence, item["occurrence"]["id"])
            )
            fields = occurrence_fields(json.loads(candidate.event_json))
            start = (
                candidate.anchor + timedelta(seconds=changes["offset_seconds"])
                if "offset_seconds" in changes
                else datetime.fromisoformat(fields["time"][0]).replace(tzinfo=None)
            )
            if start <= now:
                raise ConflictError("Scope would change past time.", code="google_plan_review_required")
        if task and changes.get("native_offset_seconds", 0) < 0:
            from timetrace.services.recurrence_service import RecurrenceService

            upper = now - timedelta(seconds=changes["native_offset_seconds"]) + timedelta(microseconds=1)
            if upper > max(now, native_cutoff):
                future = RecurrenceService(self.db).project_range(
                    max(now, native_cutoff), upper, overlap=True, task_ids={task.id}
                )
                if any(
                    p.start_utc >= native_cutoff
                    and p.start_utc + timedelta(seconds=changes["native_offset_seconds"]) <= now
                    for p in future
                ):
                    raise ConflictError(
                        "Scope would move a native occurrence into history.", code="google_plan_review_required"
                    )
        # Manifests expire the identity map; refresh before serializing consent dependencies.
        for dependency in [*policies, *exceptions, *([task] if task is not None else [])]:
            self.db.refresh(dependency)
        return {
            "selected": selected,
            "authority": authority,
            "policies": [p.model_dump(mode="json") for p in policies],
            "affected": affected,
            "preserved": preserved,
            "task": task.model_dump(mode="json") if task else None,
            "exceptions": [e.model_dump(mode="json") for e in exceptions],
            "cutoff": cutoff.isoformat(),
            "native_cutoff": native_cutoff.isoformat(),
            "changes": changes,
        }

    def apply(self, row, snapshot):
        from timetrace.services.google_plan_recurrence_service import occurrence_fields

        policy = GooglePlanScopeOverlay(
            destination_id=row.destination_id,
            master_id=row.master_id,
            provider_cutoff=datetime.fromisoformat(snapshot["cutoff"]),
            native_task_id=snapshot["task"]["id"] if snapshot["task"] else None,
            native_cutoff=datetime.fromisoformat(snapshot["native_cutoff"]) if snapshot["task"] else None,
            changes_json=json.dumps(snapshot["changes"]),
        )
        self.db.add(policy)
        self.db.flush()
        for item in snapshot["affected"]:
            if not item["occurrence"]["plan_id"]:
                continue
            candidate = self.db.get(GooglePlanOccurrence, item["occurrence"]["id"])
            plan = self.db.get(ScheduledSession, candidate.plan_id)
            fields, _ = provider_fields(self.db, candidate, occurrence_fields(json.loads(candidate.event_json)))
            # The selected edit's explicit fields and all previous field overlays compose once.
            from timetrace.services.session_service import SessionService

            SessionService(self.db).stage_synced_plan(plan.id, fields, expected_revision=plan.revision)
            candidate.local_only, candidate.local_overlay_id = True, policy.id
            self.db.add(candidate)
        self.db.commit()


def native_fields(db, task_id, start, end, *, title=None, notes=None):
    fields = {"title": title, "notes": notes, "time": [value.replace(tzinfo=UTC).isoformat() for value in (start, end)]}
    return compose(fields, overlays(db, task_id=task_id), start, native=True)


def native_projection(db, occurrence, read):
    """Keep native Originals/identity, changing only the transient current view."""
    effective, _ = native_fields(
        db, occurrence.task_id, occurrence.start_utc, occurrence.end_utc, title=read.title, notes=read.notes
    )
    left, right = [datetime.fromisoformat(value) for value in effective["time"]]
    return read.model_copy(
        update={
            "start_time": left,
            "end_time": right,
            "duration_seconds": int((right - left).total_seconds()),
            "title": effective["title"],
            "notes": effective["notes"] or "",
        }
    )


def native_planning_occurrences(service, start, end):
    """Invert bounded local moves, then apply native skip/override precedence before filtering."""
    from timetrace.core.recurrence import MAX_OCCURRENCES_PER_SERIES, MAX_WINDOW_DAYS
    from timetrace.services.recurrence_service import _now_naive

    candidates = {p.occurrence_id: p for p in service.recurrence.project_range(start, end, overlap=True)}
    policies = overlays(service.db)
    windows = set()
    for policy in policies:
        if not policy.native_task_id or policy.reset:
            continue
        changes = json.loads(policy.changes_json)
        if "offset_seconds" not in changes:
            continue
        offset = timedelta(seconds=changes.get("native_offset_seconds", changes["offset_seconds"]))
        duration = timedelta(seconds=changes["duration_seconds"])
        windows.add((policy.native_task_id, start - offset - duration, end - offset))
    for task_id, lower, upper in sorted(windows):
        while lower < upper:
            bound = min(upper, lower + timedelta(days=MAX_WINDOW_DAYS))
            for occurrence in service.recurrence.project_range(
                lower, bound, overlap=True, task_ids={task_id}, live_after=datetime.min
            ):
                candidates[occurrence.occurrence_id] = occurrence
            lower = bound
    counts, result = {}, []
    for occurrence in candidates.values():
        counts[occurrence.task_id] = counts.get(occurrence.task_id, 0) + 1
        if counts[occurrence.task_id] > MAX_OCCURRENCES_PER_SERIES:
            raise ConflictError("Local planning range exceeds the anchor limit.", code="google_recurrence_limit")
        read = service._read_projected_plan(occurrence)
        if read.start_time.replace(tzinfo=None) < end and read.end_time.replace(tzinfo=None) > max(start, _now_naive()):
            result.append(read)
    return result


def scope_google_snapshot(recurrence, identity, scope, cutoff=None):
    from timetrace.core.recurrence import parse_occurrence_id
    from timetrace.db.session import lock_sqlite_writer
    from timetrace.interfaces.api.schemas import ScheduledSessionUpdate
    from timetrace.services.google_plan_recurrence_service import master_material, occurrence_fields
    from timetrace.services.google_plan_sync_service import GooglePlanSyncService

    sync = GooglePlanSyncService(recurrence.publication)
    native = None
    if parse_occurrence_id(identity):
        from timetrace.services.google_plan_native_occurrence_service import GooglePlanNativeOccurrenceService

        native = GooglePlanNativeOccurrenceService(recurrence.publication).replacement_snapshot(identity, scope, cutoff)
        snapshot = native["scoped"]
        row = GooglePlanOccurrence.model_validate(
            next(item["occurrence"] for item in snapshot["affected"] if item["occurrence"]["id"] == identity)
        )
        source = recurrence.db.get(GoogleCalendarSource, native["source"]["id"])
    else:
        row, source = recurrence.active(identity)
    token = sync.authorize(source)  # Paused fails before any transport.
    if native is None:
        lock_sqlite_writer(recurrence.db)
        recurrence.db.expire_all()
        plan = recurrence.db.get(ScheduledSession, row.plan_id)
        link = recurrence.db.exec(
            select(GooglePlanPublication).where(GooglePlanPublication.plan_id == row.plan_id)
        ).first()
        if not plan or not link:
            raise ConflictError("Capture the occurrence before scoped replacement.", code="google_local_exception")
        snapshot = GooglePlanScopeService(recurrence).snapshot(
            row,
            link,
            ScheduledSessionUpdate(
                start_time=plan.start_time,
                end_time=plan.end_time,
                expected_revision=plan.revision,
            ),
            scope,
            cutoff,
            replacing=True,
        )
        _, local_policy = provider_fields(recurrence.db, row, occurrence_fields(json.loads(row.event_json)))
        if not row.local_only and local_policy is None:
            raise ConflictError("There is no local scope to replace.", code="google_local_exception")
    remote = []
    master = (
        native["master"] if native else recurrence.google.provider.get_event(token, source.calendar_id, row.master_id)
    )
    for item in snapshot["affected"]:
        candidate = (
            row
            if native and item["occurrence"]["id"] == identity
            else recurrence.db.get(GooglePlanOccurrence, item["occurrence"]["id"])
        )
        if native and candidate is row:
            event = native["event"]
            fields = occurrence_fields(event)
        elif item["link"]:
            link = recurrence.db.get(GooglePlanPublication, item["link"]["id"])
            event, fields, moved = sync.observe(link, source, token)
            if moved or fields and "unsupported" in fields:
                raise ConflictError(
                    "Review the changed event kind or calendar role first.", code="google_plan_review_required"
                )
        else:
            event = recurrence.google.provider.get_event(token, source.calendar_id, candidate.event_id)
            fields = occurrence_fields(event)
        if event and event.get("id") != candidate.event_id:
            raise ConflictError("Google occurrence identity changed.", code="google_review_stale")
        if master_material(master or {}) != master_material(json.loads(candidate.master_json)):
            raise ConflictError(
                "A broader master change requires series review.", code="google_recurrence_scope_unsupported"
            )
        if fields is not None:
            if not event or event.get("id") != candidate.event_id or recurrence.reason(event, master):
                raise ConflictError("Google occurrence changed kind or anchor.", code="google_review_stale")
            anchor = datetime.fromisoformat(event["originalStartTime"]["dateTime"]).astimezone(UTC).replace(tzinfo=None)
            if anchor != candidate.anchor or event.get("recurringEventId") != candidate.master_id:
                raise ConflictError("Google occurrence anchor changed.", code="google_review_stale")
            if datetime.fromisoformat(fields["time"][0]) <= recurrence.google.clock():
                raise ConflictError("Google scope includes history.", code="google_plan_review_required")
        remote.append({"id": candidate.id, "event": event, "fields": fields})
    observed = {"scope": scope, "local": snapshot, "remote": remote, "master": master}
    if native:
        observed["native"] = native
    return row, observed


def apply_google_scope(recurrence, row, observed):
    from timetrace.services.google_plan_sync_service import GooglePlanSyncService

    db = recurrence.db
    snapshot, scope = observed["local"], observed["scope"]
    cutoff = datetime.fromisoformat(snapshot["cutoff"])
    native_cutoff = datetime.fromisoformat(snapshot["native_cutoff"])
    policy = GooglePlanScopeOverlay(
        destination_id=row.destination_id,
        master_id=row.master_id,
        provider_cutoff=cutoff,
        provider_until=cutoff + timedelta(microseconds=1) if scope == "only_this" else None,
        native_task_id=snapshot["task"]["id"] if snapshot["task"] else None,
        native_cutoff=native_cutoff if snapshot["task"] else None,
        native_until=native_cutoff + timedelta(microseconds=1) if scope == "only_this" and snapshot["task"] else None,
        changes_json="{}",
        reset=True,
    )
    db.add(policy)
    sync = GooglePlanSyncService(recurrence.publication)
    for remote in observed["remote"]:
        candidate = db.get(GooglePlanOccurrence, remote["id"])
        if candidate is None and observed.get("native", {}).get("identity") == remote["id"]:
            continue  # Reset the transient native anchor via policy, never capture it.
        candidate.event_json = json.dumps(remote["event"] or {"id": candidate.event_id, "status": "cancelled"})
        candidate.master_json = json.dumps(observed["master"])
        if candidate.plan_id:
            link = db.exec(
                select(GooglePlanPublication).where(GooglePlanPublication.plan_id == candidate.plan_id)
            ).one()
            fields = remote["fields"]
            if fields is None:
                sync.remove_native(link, commit=False)
            else:
                plan = db.get(ScheduledSession, candidate.plan_id)
                # Previously captured Originals remain evidence, including Google-origin local edits.
                from timetrace.services.session_service import SessionService

                SessionService(db).stage_synced_plan(plan.id, fields, expected_revision=plan.revision)
                link.payload_json, link.etag = json.dumps(remote["event"]), remote["event"]["etag"]
                link.state, link.conflict_json, link.error_code = "saved", None, None
                db.add(link)
        candidate.local_only, candidate.local_overlay_id = False, None
        db.add(candidate)
    db.commit()
    if observed.get("native"):
        from timetrace.services.session_service import SessionService

        return SessionService(db).get_scheduled_session(observed["native"]["identity"])
    if not db.get(ScheduledSession, row.plan_id):
        return {"removed": True, "plan_id": row.plan_id}
    from timetrace.services.session_service import SessionService

    return SessionService(db).get_scheduled_session(row.plan_id)
