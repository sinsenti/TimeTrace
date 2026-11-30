"""Provider-backed recurring context. Reads never materialize native plans or tasks."""

import json
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlmodel import select

from timetrace.core.exceptions import GoogleCalendarError
from timetrace.db.models import GoogleCalendarDestination, GoogleCalendarSource, GooglePlanOccurrence
from timetrace.services.google_calendar_service import public_time


def occurrence_fields(event):
    from timetrace.services.google_plan_sync_service import GooglePlanSyncService

    return GooglePlanSyncService.fields({k: v for k, v in event.items() if k != "recurringEventId"})


def master_material(event):
    return {k: event.get(k) for k in ("recurrence", "start", "end", "summary", "description", "status")}


class GooglePlanRecurrenceService:
    def __init__(self, publication):
        self.publication = publication
        self.google = publication.google
        self.db = publication.db

    @staticmethod
    def reason(event, master):
        if not master or master.get("status") == "cancelled":
            return "google_recurrence_master_unavailable"
        rules = master.get("recurrence")
        if (
            not isinstance(rules, list)
            or len(rules) != 1
            or not isinstance(rules[0], str)
            or not rules[0].startswith("RRULE:")
        ):
            return "google_recurrence_rule_unsupported"
        # No recurrence approximation: instances come from Google, not this rule.
        # Restrict editable shapes to native-supported frequencies and named zones.
        from dateutil.rrule import rrulestr

        try:
            freq = next(part for part in rules[0][6:].split(";") if part.startswith("FREQ="))
            if freq not in ("FREQ=DAILY", "FREQ=WEEKLY", "FREQ=MONTHLY", "FREQ=YEARLY"):
                return "google_recurrence_rule_unsupported"
            rrulestr(rules[0][6:])
            for endpoint in ("start", "end"):
                zone = master[endpoint]["timeZone"]
                if not isinstance(zone, str) or not zone:
                    return "google_recurrence_timezone_unsupported"
                try:
                    ZoneInfo(zone)
                except ZoneInfoNotFoundError, ValueError:
                    return "google_recurrence_timezone_unsupported"
            if occurrence_fields(event) == {"unsupported": True}:
                return "google_recurrence_date_only"
            anchor = datetime.fromisoformat(event["originalStartTime"]["dateTime"])
            if anchor.tzinfo is None or not event.get("etag"):
                return "google_recurrence_anchor_unsupported"
        except KeyError, ValueError, TypeError, StopIteration:
            return "google_recurrence_rule_unsupported"
        return None

    def cache(self, destination, source, token, items):
        masters, prepared = {}, []
        for event in items:
            if not event.get("recurringEventId"):
                continue
            master_id = event["recurringEventId"]
            from timetrace.services.google_plan_provider_master_service import pending_master
            from timetrace.services.google_plan_series_service import native_master_link

            if pending_master(self.db, destination.id, master_id):
                continue  # Freeze the consented cache while the whole-master outcome is uncertain.

            native = native_master_link(self.db, source.id, master_id)
            if native:
                if native.destination_id == destination.id:
                    from timetrace.services.google_plan_series_service import cache_native_instance

                    if self.google._event_values(event) is not None or event.get("status") == "cancelled":
                        if master_id not in masters:
                            masters[master_id] = self.google.provider.get_event(token, source.calendar_id, master_id)
                        cache_native_instance(self, destination, event, native, masters[master_id])
                continue  # Native projection/exception remains the only planning representation.
            if self.google._event_values(event) is None:
                continue
            if not isinstance(master_id, str):
                raise GoogleCalendarError("Invalid recurrence identity.", code="google_response")
            if master_id not in masters:
                masters[master_id] = self.google.provider.get_event(token, source.calendar_id, master_id)
            master = masters[master_id]
            reason = self.reason(event, master)
            raw_anchor = event.get("originalStartTime", {}).get("dateTime")
            try:
                anchor = datetime.fromisoformat(raw_anchor)
                anchor = anchor.astimezone(UTC).replace(tzinfo=None) if anchor.tzinfo else None
            except ValueError, TypeError:
                anchor = None
            prepared.append((event, master_id, master, anchor, reason))
        from timetrace.db.session import lock_sqlite_writer

        lock_sqlite_writer(self.db)
        # Canceled instances may omit recurringEventId, originalStartTime and endpoints.
        for event in items:
            if self.google._event_values(event) is None:
                known = self.db.exec(
                    select(GooglePlanOccurrence).where(
                        GooglePlanOccurrence.destination_id == destination.id,
                        GooglePlanOccurrence.event_id == event["id"],
                    )
                ).first()
                if known:
                    known.event_json = json.dumps({"id": event["id"], "status": "cancelled"})
                    self.db.add(known)
        for event, master_id, master, anchor, reason in prepared:
            row = self.db.exec(
                select(GooglePlanOccurrence).where(
                    GooglePlanOccurrence.destination_id == destination.id, GooglePlanOccurrence.event_id == event["id"]
                )
            ).first()
            if row is None:
                row = GooglePlanOccurrence(
                    destination_id=destination.id,
                    event_id=event["id"],
                    master_id=master_id,
                    anchor=anchor,
                    event_json=json.dumps(event),
                    master_json=json.dumps(master),
                    read_only_reason=reason,
                )
                self.db.add(row)
            elif row.master_id != master_id or row.anchor is not None and anchor != row.anchor:
                row.read_only_reason = "google_recurrence_anchor_changed"
            else:
                row.event_json = json.dumps(event)
                # A captured link's master is its agreed broad-change baseline.
                if not row.plan_id:
                    row.master_json = json.dumps(master)
                row.read_only_reason = reason
        self.db.flush()

    def visible(self):
        connection = self.google._connection()
        if not connection or not connection.account_id:
            return []
        return list(
            self.db.exec(
                select(GooglePlanOccurrence)
                .join(GoogleCalendarDestination, GooglePlanOccurrence.destination_id == GoogleCalendarDestination.id)
                .join(GoogleCalendarSource, GoogleCalendarDestination.source_id == GoogleCalendarSource.id)
                .where(GoogleCalendarSource.account_id == connection.account_id)
                .order_by(GooglePlanOccurrence.id)
            )
        )

    def occurrences(self, start=None, end=None):
        start, end = self.google._window() if start is None and end is None else (start, end)
        from timetrace.services.session_service import SessionService

        if start is None or end is None:
            from timetrace.core.exceptions import ValidationError

            raise ValidationError("Provide both range bounds.")
        date_start = start.date()
        date_end = end.date() + (timedelta(days=1) if end.time() != time.min else timedelta())
        start, end = SessionService._planning_bounds(start, end)
        result = []
        for row in self.visible():
            event = json.loads(row.event_json)
            if event.get("status") == "cancelled" and not row.read_only_reason and not row.local_only:
                continue
            from timetrace.services.google_plan_scope_service import provider_fields

            fields, overlay_id = provider_fields(self.db, row, occurrence_fields(event))
            if row.plan_id:
                from timetrace.db.models import ScheduledSession

                saved = self.db.get(ScheduledSession, row.plan_id)
                if saved:
                    fields = {
                        "title": saved.title,
                        "notes": saved.notes,
                        "time": [value.replace(tzinfo=UTC).isoformat() for value in (saved.start_time, saved.end_time)],
                    }
            values = self.google._event_values(event)
            if values and values["start_date"]:
                if values["start_date"] >= date_end or values["end_date"] <= date_start:
                    continue
            elif fields and "time" in fields:
                left, right = [datetime.fromisoformat(v).replace(tzinfo=None) for v in fields["time"]]
                if left >= end or right <= start:
                    continue
            elif row.anchor is not None and not start <= row.anchor < end:
                continue
            destination = self.db.get(GoogleCalendarDestination, row.destination_id)
            source = self.db.get(GoogleCalendarSource, destination.source_id)
            result.append(
                {
                    "id": row.id,
                    "event_id": row.event_id,
                    "master_id": row.master_id,
                    "destination_id": destination.id,
                    "destination_enabled": destination.enabled,
                    "account_id": source.account_id,
                    "calendar_id": source.calendar_id,
                    "occurrence_start": public_time(row.anchor),
                    "task_id": None,
                    "title": fields["title"]
                    if fields and "time" in fields
                    else event.get("summary") or "Scheduled session",
                    "notes": fields["notes"] if fields and "time" in fields else event.get("description") or None,
                    "start_time": fields["time"][0].replace("+00:00", "Z") if fields and "time" in fields else None,
                    "end_time": fields["time"][1].replace("+00:00", "Z") if fields and "time" in fields else None,
                    "start_date": values["start_date"].isoformat() if values and values["start_date"] else None,
                    "end_date": values["end_date"].isoformat() if values and values["end_date"] else None,
                    "native_plan_id": row.plan_id,
                    "local_only": row.local_only or bool(overlay_id),
                    "read_only_reason": row.read_only_reason,
                }
            )
        return {"occurrences": result}

    def active(self, identity):
        from timetrace.core.exceptions import ConflictError

        row = next((row for row in self.visible() if row.id == identity), None)
        if row is None:
            raise ConflictError("Occurrence is unavailable.", code="google_review_stale")
        destination = self.db.get(GoogleCalendarDestination, row.destination_id)
        source = self.db.get(GoogleCalendarSource, destination.source_id)
        if not destination.enabled or destination.role != "plans":
            raise ConflictError("Original Plans destination is disabled.", code="google_destination")
        return row, source

    def observe(self, row, source):
        from timetrace.core.exceptions import ConflictError
        from timetrace.services.google_plan_sync_service import GooglePlanSyncService

        sync = GooglePlanSyncService(self.publication)
        token = sync.authorize(source)
        event = self.google.provider.get_event(token, source.calendar_id, row.event_id)
        master = self.google.provider.get_event(token, source.calendar_id, row.master_id)
        if not event or event.get("id") != row.event_id or event.get("recurringEventId") != row.master_id:
            raise ConflictError("Occurrence changed or was removed. Refresh first.", code="google_review_stale")
        reason = self.reason(event, master)
        anchor = event.get("originalStartTime", {}).get("dateTime")
        if reason or datetime.fromisoformat(anchor).astimezone(UTC).replace(tzinfo=None) != row.anchor:
            raise ConflictError(
                "This occurrence is read-only: " + (reason or "anchor changed"), code="google_recurrence_unsupported"
            )
        if not self.google._event_values(event):
            raise ConflictError("Occurrence is no longer visible.", code="google_review_stale")
        return event, master

    def capture_snapshot(self, identity, native_occurrence_id=None, expected_projection_revision=None):
        from timetrace.core.exceptions import ConflictError, ValidationError
        from timetrace.db.models import GooglePlanPublication
        from timetrace.db.session import lock_sqlite_writer
        from timetrace.services.google_plan_sync_service import plan_context
        from timetrace.services.session_service import SessionService

        row, source = self.active(identity)
        from timetrace.services.google_plan_provider_master_service import pending_master

        if pending_master(self.db, row.destination_id, row.master_id):
            raise ConflictError("Reconcile the pending master operation first.", code="google_plan_review_required")
        event, master = self.observe(row, source)
        lock_sqlite_writer(self.db)
        self.db.expire_all()
        from timetrace.services.google_plan_scope_service import provider_fields

        effective, _ = provider_fields(self.db, row, occurrence_fields(event))
        if (
            not effective
            or "time" not in effective
            or datetime.fromisoformat(effective["time"][0]) <= self.google.clock()
        ):
            raise ConflictError("Capture only a future timed occurrence.", code="google_plan_review_required")
        if bool(native_occurrence_id) != bool(expected_projection_revision):
            raise ValidationError("Native occurrence and projection revision are required together.")
        context = None
        if native_occurrence_id and not row.plan_id:
            plan = SessionService(self.db).get_scheduled_session(native_occurrence_id)
            from timetrace.interfaces.api.schemas import AgendaProjectedPlanRead

            if (
                not isinstance(plan, AgendaProjectedPlanRead)
                or plan.projection_revision != expected_projection_revision
            ):
                raise ConflictError("Native projection changed.", code="projection_stale")
            context = plan_context(self.db, native_occurrence_id)
            if context["unfinished_timers"] or context.get("pending_capture_operation_id"):
                raise ConflictError("Recover or finish the native timer first.", code="google_plan_review_required")
        # Never adopt an event authorized by a different destination generation.
        previous = self.db.exec(
            select(GooglePlanPublication)
            .join(GoogleCalendarDestination, GooglePlanPublication.destination_id == GoogleCalendarDestination.id)
            .where(GoogleCalendarDestination.source_id == source.id, GooglePlanPublication.event_id == row.event_id)
        ).first()
        if previous and previous.plan_id != row.plan_id:
            raise ConflictError("Event belongs to a previous link.", code="google_destination")
        from timetrace.services.google_plan_scope_service import overlays

        return row, {
            "occurrence": row.model_dump(mode="json"),
            "policies": [p.model_dump(mode="json") for p in overlays(self.db, row=row)],
            "event": event,
            "master": master,
            "native": context,
            "native_occurrence_id": native_occurrence_id,
            "expected_projection_revision": expected_projection_revision,
        }

    def capture_preview(self, identity, native_occurrence_id=None, expected_projection_revision=None):
        from timetrace.services.google_plan_scope_service import provider_fields
        from timetrace.services.google_plan_sync_service import fingerprint

        try:
            row, snapshot = self.capture_snapshot(identity, native_occurrence_id, expected_projection_revision)
            return {
                "google": occurrence_fields(snapshot["event"]),
                "local": provider_fields(self.db, row, occurrence_fields(snapshot["event"]))[0],
                "native_plan_id": row.plan_id,
                "native": snapshot["native"],
                "consent_token": fingerprint(snapshot),
                "disclosure": "Capture and link only this occurrence; create no task or recorded work.",
            }
        finally:
            self.db.rollback()

    def capture(self, identity, consent_token, consent, native_occurrence_id=None, expected_projection_revision=None):
        from timetrace.core.exceptions import ConflictError, ValidationError
        from timetrace.db.models import GooglePlanPublication
        from timetrace.interfaces.api.schemas import ScheduledOccurrenceUpdate, ScheduledSessionCreate
        from timetrace.services.correction_guards import check_correction_guard
        from timetrace.services.google_plan_sync_service import fingerprint
        from timetrace.services.session_service import SessionService

        if not consent:
            raise ValidationError("Explicit capture consent is required.")
        row, snapshot = self.capture_snapshot(identity, native_occurrence_id, expected_projection_revision)
        if fingerprint(snapshot) != consent_token:
            raise ConflictError("Capture changed. Preview again.", code="google_review_stale")
        service = SessionService(self.db)
        if row.plan_id:
            return service.get_scheduled_session(row.plan_id)
        from timetrace.services.google_plan_scope_service import provider_fields

        fields, overlay_id = provider_fields(self.db, row, occurrence_fields(snapshot["event"]))
        if native_occurrence_id:
            check_correction_guard(
                self.db, plan_ids=[native_occurrence_id], task_ids=[snapshot["native"]["plan"]["task_id"]]
            )
            plan = service._materialize_scheduled_occurrence(
                native_occurrence_id,
                ScheduledOccurrenceUpdate(
                    start_time=fields["time"][0],
                    end_time=fields["time"][1],
                    expected_projection_revision=expected_projection_revision,
                ),
                resize_series=False,
                commit=False,
            )
            from timetrace.db.models import ScheduledSession

            saved = self.db.get(ScheduledSession, plan.id)
            saved.title, saved.notes = fields["title"], fields["notes"]
            self.db.add(saved)
        else:
            plan = service.stage_scheduled_session(
                ScheduledSessionCreate(
                    start_time=fields["time"][0],
                    end_time=fields["time"][1],
                    title=fields["title"],
                    notes=fields["notes"],
                ),
                publish=False,
            )
        row.plan_id, row.master_json, row.event_json = (
            plan.id,
            json.dumps(snapshot["master"]),
            json.dumps(snapshot["event"]),
        )
        row.local_only, row.local_overlay_id = bool(overlay_id), overlay_id
        self.db.add(row)
        self.db.add(
            GooglePlanPublication(
                plan_id=plan.id,
                destination_id=row.destination_id,
                event_id=row.event_id,
                origin="native" if native_occurrence_id else "google",
                payload_json=row.event_json,
                state="saved",
                etag=snapshot["event"]["etag"],
            )
        )
        self.db.commit()
        return service.get_scheduled_session(plan.id)

    def edit_snapshot(self, identity, edit, scope, propagation, cutoff=None):
        from timetrace.core.exceptions import ConflictError, ValidationError
        from timetrace.db.models import GooglePlanPublication
        from timetrace.db.session import lock_sqlite_writer
        from timetrace.services.google_plan_series_service import check_following_split
        from timetrace.services.google_plan_sync_service import GooglePlanSyncService

        check_following_split(scope, propagation)
        if scope != "only_this" and propagation != "local_only":
            raise ConflictError(
                "Broad recurrence edits require a safe series operation, not occurrence fan-out.",
                code="google_recurrence_scope_unsupported",
            )
        if propagation not in ("both", "local_only"):
            raise ValidationError("Choose TimeTrace and Google or TimeTrace only.")
        row, _ = self.active(identity)
        from timetrace.services.google_plan_provider_master_service import pending_master

        if pending_master(self.db, row.destination_id, row.master_id):
            raise ConflictError("Reconcile the pending master operation first.", code="google_plan_review_required")
        lock_sqlite_writer(self.db)
        self.db.expire_all()
        link = self.db.exec(select(GooglePlanPublication).where(GooglePlanPublication.plan_id == row.plan_id)).first()
        if not row.plan_id or not link or link.state not in ("saved", "update_pending") or link.conflict_json:
            raise ConflictError("Capture/reconcile the occurrence before editing.", code="google_plan_review_required")
        if row.local_only and propagation == "both":
            raise ConflictError(
                "Preview Use Google version before resuming propagation.", code="google_local_exception"
            )
        sync = GooglePlanSyncService(self.publication)
        event = json.loads(link.payload_json)
        snapshot = sync.snapshot(link, event, sync.link_fields(link, event), False)
        sync.propose_edit(snapshot, edit)
        scoped = None
        if scope != "only_this":
            from timetrace.services.google_plan_scope_service import GooglePlanScopeService

            scoped = GooglePlanScopeService(self).snapshot(row, link, edit, scope, cutoff)
        return (
            row,
            link,
            {
                "occurrence": row.model_dump(mode="json"),
                "link": link.model_dump(mode="json"),
                "snapshot": snapshot,
                "scope": scope,
                "propagation": propagation,
                **({"scoped": scoped} if scoped else {}),
            },
        )

    def edit_preview(self, identity, edit, scope, propagation):
        from timetrace.services.google_plan_sync_service import fingerprint

        if scope == "all" and propagation == "both":
            from timetrace.services.google_plan_provider_master_service import GooglePlanProviderMasterService

            return GooglePlanProviderMasterService(self.publication).outbound_preview(identity, edit)
        try:
            _, _, observed = self.edit_snapshot(identity, edit, scope, propagation)
            snapshot = observed["snapshot"]
            return {
                "proposed": snapshot["local"],
                "linked_work": snapshot["context"]["work"],
                "unfinished_timers": snapshot["context"]["unfinished_timers"],
                "scope": scope,
                "propagation": propagation,
                "consent_token": fingerprint(observed)
                + ("|" + observed["scoped"]["cutoff"] if "scoped" in observed else ""),
                "affected": observed.get("scoped", {}).get("affected", []),
                "preserved": observed.get("scoped", {}).get("preserved", []),
                "scope_overlay": {
                    **{key: observed["scoped"][key] for key in ("cutoff", "native_cutoff", "changes")},
                    "native_task_id": observed["scoped"]["task"]["id"] if observed["scoped"]["task"] else None,
                    "native_exceptions": observed["scoped"]["exceptions"],
                }
                if "scoped" in observed
                else None,
                "disclosure": "Change the chosen future anchor scope; preserve originals, native overrides and work. "
                + (
                    "Do not upload or replace this local exception."
                    if propagation == "local_only"
                    else "Queue an edit to the original linked Plans occurrence."
                ),
            }
        finally:
            self.db.rollback()

    def edit(self, identity, edit, scope, propagation, consent_token, consent):
        from timetrace.core.exceptions import ConflictError, ValidationError
        from timetrace.services.correction_guards import check_correction_guard
        from timetrace.services.google_plan_sync_service import GooglePlanSyncService, fingerprint
        from timetrace.services.session_service import SessionService

        if not consent:
            raise ValidationError("Explicit occurrence edit consent is required.")
        from timetrace.services.google_plan_series_service import check_following_split

        check_following_split(scope, propagation)
        if scope == "all" and propagation == "both":
            from timetrace.services.google_plan_provider_master_service import GooglePlanProviderMasterService

            return GooglePlanProviderMasterService(self.publication).outbound_confirm(
                identity, edit, consent_token, consent
            )
        cutoff = None
        digest = consent_token
        if scope != "only_this":
            try:
                digest, encoded_cutoff = consent_token.split("|")
                cutoff = datetime.fromisoformat(encoded_cutoff)
                if cutoff.tzinfo is not None:
                    raise ValueError
            except ValueError, TypeError:
                raise ConflictError("Scope preview is invalid.", code="google_review_stale") from None
        row, link, observed = self.edit_snapshot(identity, edit, scope, propagation, cutoff)
        if fingerprint(observed) != digest:
            raise ConflictError("Occurrence/dependencies changed. Preview again.", code="google_review_stale")
        if observed["snapshot"]["context"]["unfinished_timers"]:
            raise ConflictError("Finish associated timers first.", code="google_plan_review_required")
        check_correction_guard(self.db, plan_ids=[row.plan_id])
        if "scoped" in observed:
            from timetrace.services.google_plan_scope_service import GooglePlanScopeService

            GooglePlanScopeService(self).apply(row, observed["scoped"])
            return SessionService(self.db).get_scheduled_session(row.plan_id)
        GooglePlanSyncService(self.publication).stage_native(link, observed["snapshot"]["local"])
        row.local_only = propagation == "local_only"
        row.local_overlay_id = None
        link.state = "saved" if row.local_only else "update_pending"
        self.db.add(row)
        self.db.add(link)
        self.db.commit()
        return SessionService(self.db).get_scheduled_session(row.plan_id)

    def google_version_snapshot(self, identity):
        from timetrace.core.exceptions import ConflictError
        from timetrace.db.models import GooglePlanPublication
        from timetrace.db.session import lock_sqlite_writer
        from timetrace.services.google_plan_sync_service import GooglePlanSyncService

        row, source = self.active(identity)
        link = self.db.exec(select(GooglePlanPublication).where(GooglePlanPublication.plan_id == row.plan_id)).first()
        if not row.local_only or not link or link.state not in ("saved", "update_pending"):
            raise ConflictError("There is no replaceable local exception.", code="google_local_exception")
        sync = GooglePlanSyncService(self.publication)
        token = sync.authorize(source)
        event, remote, moved = sync.observe(link, source, token)
        if moved or remote and "unsupported" in remote:
            raise ConflictError(
                "A broader Google change requires series review.", code="google_recurrence_scope_unsupported"
            )
        lock_sqlite_writer(self.db)
        self.db.expire_all()
        return (
            row,
            link,
            {
                "occurrence": row.model_dump(mode="json"),
                "link": link.model_dump(mode="json"),
                "snapshot": sync.snapshot(link, event, remote, moved),
            },
        )

    def google_version_preview(self, identity, scope="only_this"):
        from timetrace.core.recurrence import parse_occurrence_id
        from timetrace.services.google_plan_scope_service import provider_fields
        from timetrace.services.google_plan_sync_service import fingerprint

        native = parse_occurrence_id(identity)
        row, local_policy = None, None
        if not native:
            row, _ = self.active(identity)
            _, local_policy = provider_fields(self.db, row, occurrence_fields(json.loads(row.event_json)))
        if native or scope != "only_this" or row.local_overlay_id or local_policy:
            from timetrace.services.google_plan_scope_service import scope_google_snapshot

            try:
                _, observed = scope_google_snapshot(self, identity, scope)
                return {
                    "scope": scope,
                    "local": observed["local"]["selected"]["local"],
                    "google": next(item["fields"] for item in observed["remote"] if item["id"] == identity),
                    "affected": observed["remote"],
                    "preserved": observed["local"]["preserved"],
                    "native_scope": {
                        "task_id": observed["local"]["task"]["id"] if observed["local"]["task"] else None,
                        "cutoff": observed["local"]["native_cutoff"],
                        "preserved_exceptions": observed["local"]["exceptions"],
                    },
                    "consent_token": fingerprint(observed) + "|" + observed["local"]["cutoff"],
                    "disclosure": "Replace only the selected future anchor scope with fresh Google versions; "
                    "resume propagation for that scope, preserving native skips, overrides, originals and work.",
                }
            finally:
                self.db.rollback()
        try:
            _, _, observed = self.google_version_snapshot(identity)
            snapshot = observed["snapshot"]
            return {
                "scope": scope,
                "local": snapshot["local"],
                "google": snapshot["google"],
                "linked_work": snapshot["context"]["work"],
                "unfinished_timers": snapshot["context"]["unfinished_timers"],
                "consent_token": fingerprint(observed),
                "disclosure": "Replace only this local exception with the observed Google version and resume "
                "two-way sync. Google cancellation removes only the schedule, not recorded work.",
            }
        finally:
            self.db.rollback()

    def use_google(self, identity, consent_token, consent, scope="only_this"):
        from timetrace.core.exceptions import ConflictError, ValidationError
        from timetrace.services.correction_guards import check_correction_guard
        from timetrace.services.google_plan_sync_service import GooglePlanSyncService, fingerprint
        from timetrace.services.session_service import SessionService

        if not consent:
            raise ValidationError("Explicit replacement consent is required.")
        if "|" in consent_token or scope != "only_this":
            from timetrace.services.google_plan_scope_service import apply_google_scope, scope_google_snapshot

            try:
                digest, encoded = consent_token.split("|")
                cutoff = datetime.fromisoformat(encoded)
                if cutoff.tzinfo is not None:
                    raise ValueError
            except ValueError, TypeError:
                raise ConflictError("Scope preview is invalid.", code="google_review_stale") from None
            row, observed = scope_google_snapshot(self, identity, scope, cutoff)
            if fingerprint(observed) != digest:
                raise ConflictError("Scope or dependencies changed. Preview again.", code="google_review_stale")
            return apply_google_scope(self, row, observed)
        row, link, observed = self.google_version_snapshot(identity)
        if fingerprint(observed) != consent_token:
            raise ConflictError(
                "Google, local exception or dependencies changed. Preview again.", code="google_review_stale"
            )
        if observed["snapshot"]["context"]["unfinished_timers"]:
            raise ConflictError("Finish associated timers first.", code="google_plan_review_required")
        check_correction_guard(self.db, plan_ids=[row.plan_id])
        sync = GooglePlanSyncService(self.publication)
        row.local_only = False
        self.db.add(row)
        if observed["snapshot"]["google"] is None:
            sync.remove_native(link)
            return {"removed": True, "plan_id": row.plan_id}
        sync.stage_native(link, observed["snapshot"]["google"], allow_history=True)
        link.payload_json, link.etag = json.dumps(observed["snapshot"]["event"]), observed["snapshot"]["event"]["etag"]
        link.state, link.conflict_json, link.error_code = "saved", None, None
        self.db.add(link)
        self.db.commit()
        return SessionService(self.db).get_scheduled_session(row.plan_id)


def linked_occurrence(db, plan_id):
    return db.exec(select(GooglePlanOccurrence).where(GooglePlanOccurrence.plan_id == plan_id)).one_or_none()


def planning_occurrences(db, start=None, end=None, *, identity=None):
    """Native read adapter: cached Plans only, no credentials, transport or write transaction."""
    from timetrace.db.models import GoogleCalendarConnection
    from timetrace.interfaces.api.schemas import AgendaProviderPlanRead
    from timetrace.interfaces.api.utils import ensure_utc

    query = (
        select(GooglePlanOccurrence, GoogleCalendarDestination, GoogleCalendarSource)
        .join(GoogleCalendarDestination, GooglePlanOccurrence.destination_id == GoogleCalendarDestination.id)
        .join(GoogleCalendarSource, GoogleCalendarDestination.source_id == GoogleCalendarSource.id)
        .join(GoogleCalendarConnection, GoogleCalendarConnection.account_id == GoogleCalendarSource.account_id)
        .where(GoogleCalendarConnection.credentials_encrypted.is_not(None), GooglePlanOccurrence.plan_id.is_(None))
    )
    if identity is not None:
        query = query.where(GooglePlanOccurrence.id == identity)
    result = []
    for row, destination, source in db.exec(query):
        from timetrace.services.google_plan_scope_service import provider_fields
        from timetrace.services.google_plan_series_service import native_master_link

        if native_master_link(db, source.id, row.master_id):
            continue  # Guarded native history/skips/projections remain the only planning representation.
        raw = occurrence_fields(json.loads(row.event_json))
        fields, _ = provider_fields(db, row, raw)
        if not fields or "time" not in fields:
            continue
        left, right = [datetime.fromisoformat(value).astimezone(UTC).replace(tzinfo=None) for value in fields["time"]]
        if start is not None and (left >= end or right <= start):
            continue
        result.append(
            AgendaProviderPlanRead(
                id="gplan:" + row.id,
                start_time=ensure_utc(left),
                end_time=ensure_utc(right),
                original_start=ensure_utc(left),
                original_end=ensure_utc(right),
                duration_seconds=int((right - left).total_seconds()),
                title=fields["title"],
                notes=fields["notes"],
                occurrence_start=ensure_utc(row.anchor) if row.anchor else None,
                capture_occurrence_id=row.id,
                destination_id=destination.id,
                account_id=source.account_id,
                calendar_id=source.calendar_id,
                destination_enabled=destination.enabled,
                stale=source.stale,
                read_only_reason=row.read_only_reason,
            )
        )
    return result
