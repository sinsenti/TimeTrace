"""On-demand edits of unchanged published native slots; previews never capture a plan."""

import json
from datetime import UTC, datetime

from sqlmodel import select

from timetrace.core.exceptions import ConflictError, ValidationError
from timetrace.core.recurrence import parse_occurrence_id
from timetrace.db.models import GooglePlanOccurrence, GooglePlanPublication, GooglePlanSeries
from timetrace.db.session import lock_sqlite_writer
from timetrace.interfaces.api.schemas import AgendaProjectedPlanRead, ScheduledOccurrenceUpdate
from timetrace.services.google_plan_master_service import GooglePlanMasterService, material
from timetrace.services.google_plan_recurrence_service import GooglePlanRecurrenceService, occurrence_fields
from timetrace.services.google_plan_series_service import check_following_split
from timetrace.services.google_plan_sync_service import GooglePlanSyncService, fingerprint, plan_context
from timetrace.services.session_service import SessionService


class GooglePlanNativeOccurrenceService:
    def __init__(self, publication):
        self.publication = publication
        self.db, self.google = publication.db, publication.google

    def snapshot(self, identity, edit, scope, propagation, *, replacing=False, cutoff=None):
        if not replacing:
            check_following_split(scope, propagation)
        if not replacing and (scope, propagation) not in (("only_this", "both"), ("following", "local_only")):
            raise ConflictError(
                "This anchor path supports This event + both or This and following + local only.",
                code="google_recurrence_scope_unsupported",
            )
        parsed = parse_occurrence_id(identity)
        if not parsed:
            raise ValidationError("Provide the original native occurrence ID.")
        task_id, native_anchor = parsed
        links = list(self.db.exec(select(GooglePlanSeries).where(GooglePlanSeries.task_id == task_id)))
        if len(links) != 1:
            raise ConflictError("Native publication is ambiguous or unavailable.", code="google_review_stale")
        masters = GooglePlanMasterService(self.publication)
        link, destination, source = masters.active(links[0].id)
        if link.state != "saved" or link.mutation_json or link.native_anchor is None:
            raise ConflictError("Reconcile the published master first.", code="google_plan_review_required")
        authority = [dependency.model_dump(mode="json") for dependency in (link, destination, source)]
        agreed = json.loads(link.payload_json)
        master = agreed
        if propagation == "both":
            token = GooglePlanSyncService(self.publication).authorize(source)
            master = self.google.provider.get_event(token, source.calendar_id, link.event_id)
            if not master or master.get("id") != link.event_id or not master.get("etag"):
                raise ConflictError("The Google master identity/version is unavailable.", code="google_review_stale")
        if material(master or {}) != material(agreed):
            raise ConflictError("Review the changed Google master first.", code="google_review_stale")
        left = datetime.fromisoformat(agreed["start"]["dateTime"])
        duration = datetime.fromisoformat(agreed["end"]["dateTime"]) - left
        anchor = native_anchor + (left.astimezone(UTC).replace(tzinfo=None) - link.native_anchor)
        stamp = anchor.replace(tzinfo=UTC).isoformat().replace("+00:00", "Z")
        baseline = {
            **{key: value for key, value in agreed.items() if key != "recurrence"},
            "start": {"dateTime": anchor.replace(tzinfo=UTC).isoformat()},
            "end": {"dateTime": (anchor.replace(tzinfo=UTC) + duration).isoformat()},
        }
        event = baseline  # Local following needs only the agreed master/anchor, not an invented instance ID.
        if propagation == "both":
            events = self.google.provider.occurrence_instances(token, source.calendar_id, link.event_id, stamp)
            if len(events) != 1:
                raise ConflictError("The Google anchor is missing or ambiguous.", code="google_review_stale")
            event = events[0]
            if not isinstance(event, dict) or not isinstance(event.get("etag"), str) or not event["etag"]:
                raise ConflictError("The Google instance version is unavailable.", code="google_review_stale")
            reason = GooglePlanRecurrenceService.reason(event, master)
            try:
                actual_anchor = datetime.fromisoformat(event["originalStartTime"]["dateTime"])
                valid = actual_anchor == anchor.replace(tzinfo=UTC)
            except KeyError, TypeError, ValueError:
                valid = False
            if (
                reason
                or not valid
                or not isinstance(event.get("id"), str)
                or not event["id"]
                or event.get("recurringEventId") != link.event_id
                or occurrence_fields(event) != occurrence_fields(baseline)
            ):
                raise ConflictError("Refresh/review the changed Google occurrence first.", code="google_review_stale")
        lock_sqlite_writer(self.db)
        self.db.expire_all()
        for dependency in (link, destination, source):
            self.db.refresh(dependency)
        if authority != [dependency.model_dump(mode="json") for dependency in (link, destination, source)]:
            raise ConflictError("Publication authority changed. Preview again.", code="google_review_stale")
        dependencies = masters.dependencies(link)
        service = SessionService(self.db)
        plan = service.get_scheduled_session(identity)
        if (
            not isinstance(plan, AgendaProjectedPlanRead)
            or plan.projection_revision != edit.expected_projection_revision
        ):
            raise ConflictError("Native projection changed.", code="projection_stale")
        if self.db.exec(
            select(GooglePlanOccurrence).where(
                GooglePlanOccurrence.destination_id == destination.id,
                GooglePlanOccurrence.master_id == link.event_id,
                GooglePlanOccurrence.anchor == anchor,
            )
        ).first():
            raise ConflictError("Use the captured occurrence review path.", code="google_plan_review_required")
        context = plan_context(self.db, identity)
        if context["work"] or context["unfinished_timers"] or context.get("pending_capture_operation_id"):
            raise ConflictError("Native work/timers require review.", code="google_plan_review_required")
        from timetrace.services.google_plan_scope_service import native_fields

        _, policy = native_fields(self.db, task_id, native_anchor, native_anchor + duration)
        if replacing and not policy:
            raise ConflictError("There is no local scope to replace.", code="google_local_exception")
        if policy and propagation == "both" and not replacing:
            raise ConflictError("Preview Use Google version for the local exception.", code="google_local_exception")
        start, end = service._scheduled_interval(edit.start_time, edit.end_time)
        if min(start, native_anchor, plan.start_time.replace(tzinfo=None)) <= self.google.clock().replace(tzinfo=None):
            raise ConflictError("Only future occurrences may be edited.", code="google_plan_review_required")
        proposed = {
            "title": plan.title or occurrence_fields(baseline)["title"],
            "notes": plan.notes,
            "time": [value.replace(tzinfo=UTC).isoformat() for value in (start, end)],
        }
        proposed.update(edit.model_dump(include={"title", "notes"}, exclude_unset=True))
        proposed["title"] = proposed["title"] or occurrence_fields(baseline)["title"]
        proposed["notes"] = proposed["notes"] or None
        scoped = None
        if scope == "following" or replacing:
            from timetrace.services.google_plan_scope_service import GooglePlanScopeService

            row = GooglePlanOccurrence(
                id=identity,
                destination_id=destination.id,
                event_id=event["id"] if replacing else link.event_id,
                master_id=link.event_id,
                anchor=anchor,
                event_json=json.dumps(baseline),
                master_json=json.dumps(master),
            )
            current = {
                "title": plan.title or occurrence_fields(baseline)["title"],
                "notes": plan.notes,
                "time": [value.isoformat() for value in (plan.start_time, plan.end_time)],
            }
            scoped = GooglePlanScopeService(GooglePlanRecurrenceService(self.publication)).snapshot(
                row,
                None,
                edit,
                scope,
                cutoff,
                replacing=replacing,
                native_selection={
                    "task_id": task_id,
                    "anchor": native_anchor,
                    "selected": {"base": current, "local": proposed, "context": context},
                },
            )
        for dependency in (link, destination, source):
            self.db.refresh(dependency)
        return {
            "identity": identity,
            "edit": edit.model_dump(mode="json"),
            "scope": scope,
            "propagation": propagation,
            "series": link.model_dump(mode="json"),
            "destination": destination.model_dump(mode="json"),
            "source": source.model_dump(mode="json"),
            "dependencies": dependencies,
            "native": plan.model_dump(mode="json"),
            "context": context,
            "event": event,
            "master": master,
            "anchor": anchor.isoformat(),
            "proposed": proposed,
            "scoped": scoped,
        }

    def replacement_snapshot(self, identity, scope, cutoff=None):
        plan = SessionService(self.db).get_scheduled_session(identity)
        if not isinstance(plan, AgendaProjectedPlanRead):
            raise ConflictError("Use the captured occurrence review path.", code="google_plan_review_required")
        edit = ScheduledOccurrenceUpdate(
            start_time=plan.start_time,
            end_time=plan.end_time,
            expected_projection_revision=plan.projection_revision,
        )
        return self.snapshot(identity, edit, scope, "both", replacing=True, cutoff=cutoff)

    def preview(self, identity, edit, scope, propagation):
        try:
            snapshot = self.snapshot(identity, edit, scope, propagation)
            return {
                "proposed": snapshot["proposed"],
                "consent_token": fingerprint(snapshot),
                "scope": scope,
                "propagation": propagation,
                "disclosure": (
                    "This event + TimeTrace and Google: capture only on confirmation; preserve Originals/work."
                    if propagation == "both"
                    else "This and following + TimeTrace only: overlay future anchors; no Google calls or capture."
                ),
            }
        finally:
            self.db.rollback()

    def confirm(self, identity, edit, scope, propagation, consent_token, consent):
        if not consent:
            raise ValidationError("Explicit native occurrence edit consent is required.")
        snapshot = self.snapshot(identity, edit, scope, propagation)
        if fingerprint(snapshot) != consent_token:
            raise ConflictError("Native/Google occurrence changed. Preview again.", code="google_review_stale")
        service = SessionService(self.db)
        if snapshot["scoped"]:
            from timetrace.services.google_plan_scope_service import GooglePlanScopeService

            row = GooglePlanOccurrence(
                destination_id=snapshot["destination"]["id"],
                master_id=snapshot["series"]["event_id"],
            )
            GooglePlanScopeService(GooglePlanRecurrenceService(self.publication)).apply(row, snapshot["scoped"])
            return service.get_scheduled_session(identity)
        plan = service._materialize_scheduled_occurrence(
            identity,
            ScheduledOccurrenceUpdate(
                **edit.model_dump(include={"start_time", "end_time", "expected_projection_revision"})
            ),
            resize_series=False,
            commit=False,
        )
        service.stage_synced_plan(plan.id, snapshot["proposed"], expected_revision=plan.revision)
        event = snapshot["event"]
        self.db.add(
            GooglePlanOccurrence(
                destination_id=snapshot["destination"]["id"],
                event_id=event["id"],
                master_id=snapshot["series"]["event_id"],
                anchor=datetime.fromisoformat(snapshot["anchor"]),
                event_json=json.dumps(event),
                master_json=json.dumps(snapshot["master"]),
                plan_id=plan.id,
            )
        )
        self.db.add(
            GooglePlanPublication(
                plan_id=plan.id,
                destination_id=snapshot["destination"]["id"],
                event_id=event["id"],
                origin="native",
                payload_json=json.dumps(event),
                etag=event["etag"],
                state="update_pending",
            )
        )
        self.db.commit()
        return service.get_scheduled_session(plan.id)
