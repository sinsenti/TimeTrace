"""Explicit broad review of Google-origin masters, preserving private and native exceptions."""

import json
from datetime import UTC, datetime

from sqlmodel import select

from timetrace.core.exceptions import ConflictError, ValidationError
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
from timetrace.db.session import lock_sqlite_writer
from timetrace.services.google_plan_master_service import material
from timetrace.services.google_plan_recurrence_service import GooglePlanRecurrenceService, occurrence_fields
from timetrace.services.google_plan_scope_service import overlays, provider_fields
from timetrace.services.google_plan_sync_service import GooglePlanSyncService, fingerprint, plan_context


def reviewable_master_shape(master, baseline, allow_count_reduction):
    current, previous = material(master), material(baseline)
    if any(current[key] != previous[key] for key in ("start", "end", "status")):
        return False
    if current["recurrence"] == previous["recurrence"]:
        return True
    # Inbound-only: shortening a finite UTC daily series leaves retained anchors
    # unchanged. Each affected member still needs an exact provider GET below.
    # This is not successor lineage, native rule editing, or outbound split consent.
    if not allow_count_reduction or master["start"].get("timeZone") != "UTC":
        return False
    try:
        parts = [value[0][6:].split(";") for value in (current["recurrence"], previous["recurrence"])]
        if any(len(rule) != 2 for rule in parts):
            return False
        rules = [dict(part.split("=") for part in rule) for rule in parts]
        if any(set(rule) != {"FREQ", "COUNT"} or rule["FREQ"] != "DAILY" for rule in rules):
            return False
        return 0 < int(rules[0]["COUNT"]) < int(rules[1]["COUNT"]) <= 500
    except ValueError, TypeError, IndexError:
        return False


class GooglePlanProviderMasterService:
    def __init__(self, publication):
        self.publication = publication
        self.google, self.db = publication.google, publication.db
        self.recurrence = GooglePlanRecurrenceService(publication)

    def snapshot(self, identity, cutoff=None, *, allow_count_reduction=False):
        from timetrace.services.correction_guards import check_correction_guard

        row, source = self.recurrence.active(identity)
        token = GooglePlanSyncService(self.publication).authorize(source)
        items = self.google.provider.plan_series_events(token, source.calendar_id)
        if any(item.get("status") == "cancelled" and not item.get("recurringEventId") for item in items):
            raise ConflictError(
                "Canceled member lacks series identity.", code="google_recurrence_exception_identity_unsupported"
            )
        master = self.google.provider.get_event(token, source.calendar_id, row.master_id)
        listed = [item for item in items if isinstance(item, dict) and item.get("id") == row.master_id]
        if not master or not master.get("etag") or len(listed) != 1 or listed[0] != master:
            raise ConflictError("Master changed during authoritative review.", code="google_review_stale")
        reason = self.recurrence.reason(json.loads(row.event_json), master)
        if reason:
            raise ConflictError("Master is not safely translatable: " + reason, code=reason)
        base = json.loads(row.master_json)
        if not reviewable_master_shape(master, base, allow_count_reduction):
            raise ConflictError(
                "Rule/timing changes need anchor-lineage review.", code="google_recurrence_anchor_mapping_unsupported"
            )
        if master.get("status") == "cancelled":
            raise ConflictError(
                "Master cancellation needs removal review.", code="google_recurrence_master_unavailable"
            )
        changes = {
            field: master.get(key) or None
            for field, key in (("title", "summary"), ("notes", "description"))
            if master.get(key) != base.get(key)
        }
        if "title" in changes:
            changes["title"] = changes["title"] or "Scheduled session"
        exceptions = [
            item for item in items if isinstance(item, dict) and item.get("recurringEventId") == row.master_id
        ]
        explicit_ids = {item["id"] for item in exceptions}
        lock_sqlite_writer(self.db)
        self.db.expire_all()
        candidates = list(
            self.db.exec(
                select(GooglePlanOccurrence)
                .where(
                    GooglePlanOccurrence.destination_id == row.destination_id,
                    GooglePlanOccurrence.master_id == row.master_id,
                )
                .order_by(GooglePlanOccurrence.id)
            )
        )
        if len(candidates) > 500:
            raise ConflictError("Master review exceeds 500 cached members.", code="google_recurrence_limit")
        affected, preserved, native_tasks = [], [], set()
        for candidate in candidates:
            exception = (
                self.db.exec(
                    select(RecurrenceException).where(
                        RecurrenceException.scheduled_session_id == candidate.plan_id,
                    )
                ).first()
                if candidate.plan_id
                else None
            )
            if exception:
                native_tasks.add(exception.task_id)
            fields, private = provider_fields(self.db, candidate, occurrence_fields(json.loads(candidate.event_json)))
            if candidate.plan_id and not candidate.local_only and not private:
                baseline = json.loads(candidate.master_json)
                if not reviewable_master_shape(master, baseline, allow_count_reduction):
                    raise ConflictError(
                        "A captured member has unreviewed anchor changes.",
                        code="google_recurrence_anchor_mapping_unsupported",
                    )
                changes.update(
                    {
                        field: master.get(key) or ("Scheduled session" if field == "title" else None)
                        for field, key in (("title", "summary"), ("notes", "description"))
                        if master.get(key) != baseline.get(key)
                    }
                )
            canceled_uncaptured = (
                not candidate.plan_id and json.loads(candidate.event_json).get("status") == "cancelled"
            )
            if (
                candidate.local_only
                or private
                or exception
                or candidate.event_id in explicit_ids
                or canceled_uncaptured
            ):
                preserved.append(candidate.model_dump(mode="json"))
                continue
            if candidate.anchor is None or candidate.anchor <= self.google.clock().replace(tzinfo=None):
                if candidate.plan_id:
                    raise ConflictError("Master review includes native history.", code="google_plan_review_required")
                continue
            if candidate.read_only_reason:
                raise ConflictError("Master has a read-only occurrence.", code="google_recurrence_unsupported")
            event = self.google.provider.get_event(token, source.calendar_id, candidate.event_id)
            if not event or self.recurrence.reason(event, master):
                raise ConflictError("Master occurrence is not safely reviewable.", code="google_review_stale")
            anchor = datetime.fromisoformat(event["originalStartTime"]["dateTime"]).astimezone(UTC).replace(tzinfo=None)
            if event.get("recurringEventId") != row.master_id or anchor != candidate.anchor:
                raise ConflictError("Occurrence anchor changed.", code="google_review_stale")
            context, link = None, None
            if candidate.plan_id:
                plan = self.db.get(ScheduledSession, candidate.plan_id)
                if plan is None:
                    preserved.append(candidate.model_dump(mode="json"))
                    continue
                context = plan_context(self.db, plan.id)
                link = self.db.exec(select(GooglePlanPublication).where(GooglePlanPublication.plan_id == plan.id)).one()
                if (
                    link.state not in ("saved", "review")
                    or context["work"]
                    or context["unfinished_timers"]
                    or plan.start_time <= self.google.clock().replace(tzinfo=None)
                ):
                    raise ConflictError(
                        "Master review includes protected work/timers or pending copies.",
                        code="google_plan_review_required",
                    )
                check_correction_guard(self.db, plan_ids=[plan.id], task_ids=[plan.task_id] if plan.task_id else [])
            current_fields = occurrence_fields(event)
            if fields and current_fields["time"] != fields["time"]:
                raise ConflictError("Occurrence timing changed independently.", code="google_review_stale")
            affected.append(
                {
                    "row": candidate.model_dump(mode="json"),
                    "event": event,
                    "link": link.model_dump(mode="json") if link else None,
                    "context": context,
                }
            )
        if len(native_tasks) > 1:
            raise ConflictError(
                "Master is bound to multiple native series.", code="google_recurrence_scope_unsupported"
            )
        tasks, native_exceptions = [], []
        for task_id in sorted(native_tasks):
            from sqlalchemy import or_

            foreign = self.db.exec(
                select(GooglePlanOccurrence.id)
                .join(
                    RecurrenceException,
                    RecurrenceException.scheduled_session_id == GooglePlanOccurrence.plan_id,
                )
                .where(
                    RecurrenceException.task_id == task_id,
                    or_(
                        GooglePlanOccurrence.destination_id != row.destination_id,
                        GooglePlanOccurrence.master_id != row.master_id,
                    ),
                )
            ).first()
            if foreign:
                raise ConflictError(
                    "Native task is linked to multiple masters.", code="google_recurrence_scope_unsupported"
                )
            check_correction_guard(self.db, task_ids=[task_id])
            task = self.db.get(Task, task_id)
            tasks.append(task.model_dump(mode="json"))
            native_exceptions.extend(
                e.model_dump(mode="json")
                for e in self.db.exec(
                    select(RecurrenceException)
                    .where(RecurrenceException.task_id == task_id)
                    .order_by(RecurrenceException.id)
                )
            )
        policies = overlays(self.db, row=row)
        if len(policies) >= 100 or len(native_exceptions) > 500:
            raise ConflictError("Master policy/exception limit reached.", code="google_recurrence_limit")
        destination = self.db.get(GoogleCalendarDestination, row.destination_id)
        return row, {
            "master": master,
            "changes": changes,
            "affected": affected,
            "preserved": preserved,
            "provider_exceptions": exceptions,
            "native_tasks": tasks,
            "native_exceptions": native_exceptions,
            "policies": [p.model_dump(mode="json") for p in policies],
            "destination": destination.model_dump(mode="json"),
            "source": source.model_dump(mode="json"),
            "cutoff": (cutoff or self.google.clock().replace(tzinfo=None)).isoformat(),
        }

    def review_snapshot(self, identity, cutoff=None):
        row, snapshot = self.snapshot(identity, cutoff, allow_count_reduction=True)
        pending = pending_master(self.db, row.destination_id, row.master_id)
        snapshot["pending_intent"] = pending.model_dump(mode="json") if pending else None
        return row, snapshot

    def preview(self, identity):
        try:
            _, snapshot = self.review_snapshot(identity)
            return {
                **snapshot,
                "consent_token": fingerprint(snapshot) + "|" + snapshot["cutoff"],
                "disclosure": (
                    "Accept the reviewed master text for eligible future members only; keep local "
                    "exceptions, native overrides, Originals and work."
                ),
            }
        finally:
            self.db.rollback()

    def accept(self, identity, consent_token, consent):
        if not consent:
            raise ValidationError("Explicit broad-master review consent is required.")
        from timetrace.services.google_plan_master_service import parse_master_consent

        digest, cutoff = parse_master_consent(consent_token, self.google.clock(), error="Invalid broad master preview.")
        row, snapshot = self.review_snapshot(identity, cutoff)
        if fingerprint(snapshot) != digest:
            raise ConflictError("Master/effects changed. Review again.", code="google_review_stale")
        pending = pending_master(self.db, row.destination_id, row.master_id)
        if pending:
            pending.payload_json, pending.etag = json.dumps(snapshot["master"]), snapshot["master"]["etag"]
            pending.state, pending.error_code, pending.mutation_json = "saved", None, None
            self.db.add(pending)
        return self.apply(row, snapshot)

    def apply(self, row, snapshot):
        cutoff = datetime.fromisoformat(snapshot["cutoff"])
        self.db.add(
            GooglePlanScopeOverlay(
                destination_id=row.destination_id,
                master_id=row.master_id,
                provider_cutoff=cutoff,
                native_task_id=snapshot["native_tasks"][0]["id"] if snapshot["native_tasks"] else None,
                native_cutoff=cutoff if snapshot["native_tasks"] else None,
                changes_json=json.dumps(snapshot["changes"]),
                local_only=False,
            )
        )
        for item in snapshot["affected"]:
            candidate = self.db.get(GooglePlanOccurrence, item["row"]["id"])
            candidate.event_json, candidate.master_json = json.dumps(item["event"]), json.dumps(snapshot["master"])
            if item["link"]:
                link = self.db.get(GooglePlanPublication, item["link"]["id"])
                plan = self.db.get(ScheduledSession, candidate.plan_id)
                fields = occurrence_fields(item["event"])
                if snapshot["changes"]:
                    from timetrace.services.google_plan_sync_service import GooglePlanSyncService
                    from timetrace.services.session_service import SessionService

                    merged = GooglePlanSyncService(self.publication).local_fields(plan, fields)
                    merged.update({key: fields[key] for key in snapshot["changes"]})
                    SessionService(self.db).stage_synced_plan(plan.id, merged, expected_revision=plan.revision)
                link.payload_json, link.etag = candidate.event_json, item["event"]["etag"]
                link.state, link.conflict_json, link.error_code = "saved", None, None
                self.db.add(link)
            self.db.add(candidate)
        # Broad consent advances the master baseline, never a private occurrence's fields/policy.
        for item in snapshot["preserved"]:
            candidate = self.db.get(GooglePlanOccurrence, item["id"])
            candidate.master_json = json.dumps(snapshot["master"])
            if (
                candidate.plan_id
                and self.db.exec(
                    select(RecurrenceException).where(
                        RecurrenceException.scheduled_session_id == candidate.plan_id,
                    )
                ).first()
            ):
                candidate.local_only = True
            self.db.add(candidate)
        self.db.commit()
        return self.recurrence.occurrences()

    def outbound_snapshot(self, identity, edit, cutoff=None):
        row, snapshot = self.snapshot(identity, cutoff)
        if pending_master(self.db, row.destination_id, row.master_id):
            raise ConflictError("Reconcile the existing master intent first.", code="google_plan_review_required")
        if snapshot["changes"]:
            raise ConflictError("Review Google master changes before editing it.", code="google_series_changed")
        if snapshot["provider_exceptions"]:
            raise ConflictError(
                "Whole-master publication cannot faithfully replace provider exceptions.",
                code="google_recurrence_provider_exceptions",
            )
        if datetime.fromisoformat(snapshot["master"]["start"]["dateTime"]) <= self.google.clock():
            raise ConflictError(
                "Whole-master writes would affect history.", code="google_recurrence_history_unsupported"
            )
        selected = next((item for item in snapshot["affected"] if item["row"]["id"] == identity), None)
        if not selected or not selected["link"]:
            raise ConflictError("Select a captured non-private occurrence.", code="google_plan_review_required")
        sync = GooglePlanSyncService(self.publication)
        link = self.db.get(GooglePlanPublication, selected["link"]["id"])
        proposed = sync.snapshot(link, selected["event"], occurrence_fields(selected["event"]), False)
        previous_time = list(proposed["local"]["time"])
        sync.propose_edit(proposed, edit)
        if proposed["local"]["time"] != previous_time:
            raise ConflictError(
                "Provider timing edits require stable successor anchor lineage.",
                code="google_recurrence_anchor_mapping_unsupported",
            )
        snapshot["changes"] = {
            key: proposed["local"][key] for key in ("title", "notes") if key in edit.model_fields_set
        }
        return row, snapshot

    def outbound_preview(self, identity, edit):
        try:
            _, snapshot = self.outbound_snapshot(identity, edit)
            return {
                "proposed": snapshot["changes"],
                "affected": snapshot["affected"],
                "preserved": snapshot["preserved"],
                "consent_token": fingerprint(snapshot) + "|" + snapshot["cutoff"],
                "disclosure": (
                    "Change only the reviewed whole-master text; preserve private exceptions, native "
                    "overrides, task metadata and work."
                ),
            }
        finally:
            self.db.rollback()

    def outbound_confirm(self, identity, edit, consent_token, consent):
        from timetrace.db.models import GooglePlanSeries
        from timetrace.services.session_service import SessionService

        if not consent:
            raise ValidationError("Explicit whole-master consent is required.")
        from timetrace.services.google_plan_master_service import parse_master_consent

        digest, cutoff = parse_master_consent(consent_token, self.google.clock(), error="Invalid master preview.")
        row, snapshot = self.outbound_snapshot(identity, edit, cutoff)
        if fingerprint(snapshot) != digest:
            raise ConflictError("Master/effects changed. Preview again.", code="google_review_stale")
        link = self.db.exec(
            select(GooglePlanSeries).where(
                GooglePlanSeries.destination_id == row.destination_id,
                GooglePlanSeries.event_id == row.master_id,
            )
        ).first()
        if link and link.mutation_json:
            raise ConflictError("Reconcile the previous master operation.", code="google_plan_review_required")
        if link is None:
            link = GooglePlanSeries(
                destination_id=row.destination_id,
                event_id=row.master_id,
                occurrence_id=row.id,
                payload_json=json.dumps(snapshot["master"]),
                native_json="{}",
            )
        link.mutation_json, link.state, link.error_code = json.dumps(snapshot), "update_pending", None
        self.db.add(link)
        self.db.commit()
        return SessionService(self.db).get_scheduled_session(row.plan_id)

    def send(self, link):
        row, observed = self.snapshot(
            link.occurrence_id, datetime.fromisoformat(json.loads(link.mutation_json)["cutoff"])
        )
        expected = json.loads(link.mutation_json)
        # Provider outcome may have changed after an uncertain send, but native consent must not.
        for key in ("preserved", "native_tasks", "native_exceptions", "policies"):
            if observed[key] != expected[key]:
                raise ConflictError("Master native effects changed.", code="google_review_stale")
        if [{key: item[key] for key in ("row", "link", "context")} for item in observed["affected"]] != [
            {key: item[key] for key in ("row", "link", "context")} for item in expected["affected"]
        ]:
            raise ConflictError("Master captured dependencies changed.", code="google_review_stale")
        if observed["provider_exceptions"]:
            raise ConflictError("Master gained provider exceptions.", code="google_recurrence_provider_exceptions")
        patch = {
            key: expected["changes"][field]
            for field, key in (("title", "summary"), ("notes", "description"))
            if field in expected["changes"]
        }
        acknowledged = link.state == "update_uncertain" and all(
            observed["master"].get(key) == value for key, value in patch.items()
        )
        if not acknowledged:
            if observed["master"] != expected["master"]:
                raise ConflictError("Master version changed after consent.", code="google_review_stale")
            link.state = "update_uncertain"
            self.db.commit()
            # Revalidate native effects after persisting uncertainty and before conditional I/O.
            _, current = self.snapshot(link.occurrence_id, datetime.fromisoformat(expected["cutoff"]))
            if current != {**expected, "changes": {}}:
                raise ConflictError("Master effects changed before transport.", code="google_review_stale")
            source = self.db.get(GoogleCalendarSource, observed["destination"]["source_id"])
            token = GooglePlanSyncService(self.publication).authorize(source)
            remote = self.google.provider.patch_event(
                token, source.calendar_id, row.master_id, patch, observed["master"]["etag"]
            )
        else:
            remote = observed["master"]
        if material(remote) != {**material(expected["master"]), **patch}:
            raise ConflictError("Master outcome differs from consent.", code="google_review_stale")
        source = self.db.get(GoogleCalendarSource, observed["destination"]["source_id"])
        token = GooglePlanSyncService(self.publication).authorize(source)
        for item in expected["affected"]:
            event = self.google.provider.get_event(token, source.calendar_id, item["row"]["event_id"])
            desired = {**occurrence_fields(item["event"]), **expected["changes"]}
            if occurrence_fields(event) != desired:
                raise ConflictError("Instance outcome changed; review before applying.", code="google_review_stale")
            item["event"] = event
        expected["master"] = remote
        link.payload_json, link.etag = json.dumps(remote), remote["etag"]
        link.state, link.error_code, link.mutation_json = "saved", None, None
        self.db.add(link)
        self.apply(row, expected)


def pending_master(db, destination_id, master_id):
    from timetrace.db.models import GooglePlanSeries

    return db.exec(
        select(GooglePlanSeries).where(
            GooglePlanSeries.destination_id == destination_id,
            GooglePlanSeries.event_id == master_id,
            GooglePlanSeries.mutation_json != None,  # noqa: E711
        )
    ).first()
