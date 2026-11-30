"""Ordinary Plans only. Provider events never imply performed work or task ownership."""

import hashlib
import json
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, or_
from sqlmodel import select

from timetrace.core.exceptions import ConflictError, GoogleCalendarError, ValidationError
from timetrace.db.models import GoogleCalendarDestination, GoogleCalendarSource, GooglePlanPublication, ScheduledSession
from timetrace.db.session import lock_sqlite_writer
from timetrace.interfaces.api.schemas import ScheduledSessionCreate
from timetrace.services.google_calendar_provider import WRITE_SCOPE
from timetrace.services.session_service import SessionService


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def plan_context(db, plan_id):
    from timetrace.services.plan_removal_service import PlanRemovalService

    manifest = PlanRemovalService(db)._manifest(plan_id)
    manifest.pop("google_publication", None)
    manifest.pop("google_destination", None)
    return manifest


def guard_local_plan_edit(db, plan_id, *, assignment_only=False, start=None):
    from timetrace.services.google_publication_service import linked_plan_publication

    link = linked_plan_publication(db, plan_id)
    if not link or link.state == "detached":
        return
    if link.state not in ("saved", "update_pending") or link.conflict_json:
        raise ConflictError("Reconcile/review the linked Google plan first.", code="google_plan_review_required")
    context = plan_context(db, plan_id)
    if (
        context["work"]
        or context["unfinished_timers"]
        or not assignment_only
        and (
            datetime.fromisoformat(context["plan"]["start_time"]).replace(tzinfo=UTC) <= datetime.now(UTC)
            or start is not None
            and start.replace(tzinfo=UTC) <= datetime.now(UTC)
        )
    ):
        raise ConflictError("History or linked timers/work require review.", code="google_plan_review_required")


class GooglePlanSyncService:
    def __init__(self, publication):
        self.publication = publication
        self.google = publication.google
        self.db = publication.db

    @staticmethod
    def fields(event):
        if not event or event.get("status") == "cancelled":
            return None
        if any(event.get(key) is not None and not isinstance(event[key], str) for key in ("summary", "description")):
            raise GoogleCalendarError("Invalid Google plan text.", code="google_response")
        if event.get("recurrence") or event.get("recurringEventId"):
            return {"unsupported": True}
        if not isinstance(event.get("start"), dict) or not isinstance(event.get("end"), dict):
            raise GoogleCalendarError("Invalid Google plan endpoints.", code="google_response")
        if "date" in event["start"] or "date" in event["end"]:
            return {"unsupported": True}
        try:
            start, end = (datetime.fromisoformat(event[key]["dateTime"]) for key in ("start", "end"))
            if start.tzinfo is None or end.tzinfo is None or end <= start:
                raise ValueError
            return {
                "title": event.get("summary") or "Scheduled session",
                "notes": event.get("description") or None,
                "time": [start.astimezone(UTC).isoformat(), end.astimezone(UTC).isoformat()],
            }
        except KeyError, TypeError, ValueError:
            raise GoogleCalendarError("Invalid plan time fields.", code="google_response") from None

    def local_fields(self, plan, base):
        return {
            "title": plan.title or base["title"],
            "notes": plan.notes or None,
            "time": [value.replace(tzinfo=UTC).isoformat() for value in (plan.start_time, plan.end_time)],
        }

    def authorize(self, source):
        connection, _ = self.google._connected()
        if connection.paused:
            raise ConflictError("Resume Google before resolving this review.", code="google_paused")
        connection, credentials = self.google._authorized()
        if source.account_id != connection.account_id or source.stale or connection.paused:
            raise GoogleCalendarError("Destination is unavailable.", code="google_access")
        if WRITE_SCOPE not in credentials["scopes"]:
            raise GoogleCalendarError("Write consent unavailable.", code="google_write_consent")
        calendars = self.google.provider.calendars(credentials["access_token"])
        if not any(
            c.get("id") == source.calendar_id and c.get("accessRole") == "owner" and not c.get("deleted")
            for c in calendars
        ):
            raise GoogleCalendarError("Destination ownership unavailable.", code="google_access")
        return credentials["access_token"]

    def sync(self, *, automatic=False, startup=False):
        connection, _ = self.google._connected()
        for destination in self.publication.destinations():
            source = self.db.get(GoogleCalendarSource, destination.source_id)
            if destination.role != "plans" or source.account_id != connection.account_id:
                continue
            now = self.google.clock().astimezone(UTC).replace(tzinfo=None)
            if (
                destination.next_attempt
                and destination.next_attempt > now
                and (automatic and not startup or destination.error_code)
            ):
                continue
            try:
                token = self.authorize(source)
                start, end = self.google._window()
                items, _ = self.google.provider.event_changes(token, source.calendar_id, start, end)
                for item in items:
                    if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]:
                        raise GoogleCalendarError("Invalid Google plan identity.", code="google_response")
                from timetrace.db.models import GooglePlanOccurrence, GooglePlanSeries

                masters = set(
                    self.db.exec(
                        select(GooglePlanSeries.event_id).where(
                            GooglePlanSeries.destination_id == destination.id,
                            GooglePlanSeries.task_id.is_not(None),
                        )
                    )
                )
                if masters:
                    # One complete unexpanded scan per destination, not one request per slot.
                    # Independently moved exceptions can lie outside the display expansion.
                    evidence = self.google.provider.plan_series_events(token, source.calendar_id)
                    known = set(
                        self.db.exec(
                            select(GooglePlanOccurrence.event_id).where(
                                GooglePlanOccurrence.destination_id == destination.id,
                                GooglePlanOccurrence.master_id.in_(masters),
                            )
                        )
                    )
                    exceptions = [
                        item for item in evidence if item.get("recurringEventId") in masters or item["id"] in known
                    ]
                    from timetrace.services.google_plan_scope_service import MAX_SCOPE_ITEMS

                    if len(exceptions) > MAX_SCOPE_ITEMS:
                        raise GoogleCalendarError(
                            "Native exception scan exceeds the planning limit.", code="google_recurrence_limit"
                        )
                    combined = {item["id"]: item for item in items}
                    combined.update((item["id"], item) for item in exceptions)
                    items = list(combined.values())
                # A failed/invalid page set is never evidence of a deletion.
                for item in items:
                    if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]:
                        raise GoogleCalendarError("Invalid Google plan identity.", code="google_response")
                    self.google._event_values(item)
                    self.fields(item)
                from timetrace.services.google_plan_recurrence_service import GooglePlanRecurrenceService

                GooglePlanRecurrenceService(self.publication).cache(destination, source, token, items)
                lock_sqlite_writer(self.db)
                for item in items:
                    fields = self.fields(item)
                    if (
                        not self.google._event_values(item)
                        or not fields
                        or "unsupported" in fields
                        or not item.get("etag")
                    ):
                        continue
                    link = self.db.exec(
                        select(GooglePlanPublication).where(
                            GooglePlanPublication.destination_id == destination.id,
                            GooglePlanPublication.event_id == item["id"],
                        )
                    ).first()
                    # A replacement generation must never adopt an old generation's event.
                    if (
                        link is None
                        and not self.db.exec(
                            select(GooglePlanPublication)
                            .join(
                                GoogleCalendarDestination,
                                GoogleCalendarDestination.id == GooglePlanPublication.destination_id,
                            )
                            .where(
                                GoogleCalendarDestination.source_id == source.id,
                                GooglePlanPublication.event_id == item["id"],
                            )
                        ).first()
                    ):
                        plan = SessionService(self.db).stage_scheduled_session(
                            ScheduledSessionCreate(
                                start_time=fields["time"][0],
                                end_time=fields["time"][1],
                                title=fields["title"],
                                notes=fields["notes"],
                            ),
                            publish=False,
                        )
                        self.db.add(
                            GooglePlanPublication(
                                plan_id=plan.id,
                                destination_id=destination.id,
                                event_id=item["id"],
                                origin="google",
                                payload_json=json.dumps(item),
                                state="saved",
                                etag=item["etag"],
                            )
                        )
                self.db.commit()
                links = self.db.exec(
                    select(GooglePlanPublication).where(
                        GooglePlanPublication.destination_id == destination.id,
                        or_(
                            GooglePlanPublication.state.in_(
                                [
                                    "saved",
                                    "update_pending",
                                    "update_uncertain",
                                    "delete_pending",
                                    "delete_uncertain",
                                    "review",
                                ]
                            ),
                            # The insertion reconciler verified the marker but found a later edit.
                            # Identity conflicts and elapsed never-sent plans remain excluded.
                            and_(
                                GooglePlanPublication.state == "failure",
                                GooglePlanPublication.error_code == "google_event_changed",
                            ),
                        ),
                    )
                ).all()
                failed = False
                for link in links:
                    try:
                        self.sync_link(link, source, token)
                    except (GoogleCalendarError, ConflictError) as exc:
                        self.db.rollback()
                        failed = True
                        link.error_code = exc.code
                        self.db.add(link)
                        self.db.commit()
                destination.next_attempt = now + timedelta(minutes=1 if failed else 5)
                destination.error_code = "google_plan_retry" if failed else None
                if not failed:
                    destination.last_success = now
                self.db.commit()
            except GoogleCalendarError as exc:
                self.db.rollback()
                destination.next_attempt = now + timedelta(minutes=1)
                destination.error_code = exc.code
                for link in self.db.exec(
                    select(GooglePlanPublication).where(GooglePlanPublication.destination_id == destination.id)
                ):
                    link.error_code = exc.code
                self.db.commit()

    def observe(self, link, source, token):
        event = self.google.provider.get_event(token, source.calendar_id, link.event_id)
        if event and event.get("id") != link.event_id:
            raise GoogleCalendarError("Google event identity changed.", code="google_identity_conflict")
        remote = self.link_fields(link, event)
        from timetrace.services.google_plan_recurrence_service import linked_occurrence, master_material

        occurrence = linked_occurrence(self.db, link.plan_id)
        if occurrence and remote is not None:
            master = self.google.provider.get_event(token, source.calendar_id, occurrence.master_id)
            if master_material(master or {}) != master_material(json.loads(occurrence.master_json) or {}):
                remote = {"unsupported": True, "reason": "google_recurrence_series_changed"}
        if remote is not None and not isinstance(event.get("etag"), str):
            raise GoogleCalendarError("Google event version is unavailable.", code="google_response")
        moved = False
        if remote is None:
            self.authorize(source)  # Access loss is not proof of an event deletion.
            # Google move leaves a tombstone in Plans. Never interpret a role move as safe deletion.
            for other in self.publication.destinations():
                if other.role == "recorded_work":
                    other_source = self.db.get(GoogleCalendarSource, other.source_id)
                    if other_source.account_id == source.account_id:
                        copy = self.google.provider.get_event(token, other_source.calendar_id, link.event_id)
                        if self.fields(copy) is not None:
                            moved = True
        return event, remote, moved

    def link_fields(self, link, event):
        from timetrace.services.google_plan_recurrence_service import linked_occurrence, occurrence_fields

        occurrence = linked_occurrence(self.db, link.plan_id)
        if occurrence and event and event.get("status") != "cancelled":
            anchor = event.get("originalStartTime", {}).get("dateTime")
            try:
                same_anchor = datetime.fromisoformat(anchor).astimezone(UTC).replace(tzinfo=None) == occurrence.anchor
            except ValueError, TypeError:
                same_anchor = False
            if event.get("recurringEventId") != occurrence.master_id or not same_anchor:
                return {"unsupported": True, "reason": "google_recurrence_anchor_changed"}
            return occurrence_fields(event)
        return self.fields(event)

    def snapshot(self, link, event, remote, moved):
        plan = self.db.get(ScheduledSession, link.plan_id)
        base = self.link_fields(link, json.loads(link.payload_json))
        local = self.local_fields(plan, base) if plan else None
        context = plan_context(self.db, link.plan_id) if plan else None
        return {"base": base, "local": local, "google": remote, "event": event, "moved": moved, "context": context}

    @staticmethod
    def conflict_fields(snapshot):
        base, local, remote = (snapshot[key] for key in ("base", "local", "google"))
        if snapshot["moved"]:
            return ["role"]
        if remote and "unsupported" in remote:
            return ["event_kind"]
        if local is None or remote is None:
            return ["deletion"]
        return [
            key
            for key in ("title", "notes", "time")
            if local[key] != base[key] and remote[key] != base[key] and local[key] != remote[key]
        ]

    def stage_native(self, link, fields, *, allow_history=False):
        plan = self.db.get(ScheduledSession, link.plan_id)
        base = self.link_fields(link, json.loads(link.payload_json))
        if self.local_fields(plan, base) == fields:
            return
        SessionService(self.db).stage_synced_plan(
            plan.id,
            fields,
            expected_revision=plan.revision,
            preserve_originals=link.origin != "google",
            allow_history=allow_history,
        )

    def sync_link(self, link, source, token, *, choice=None, consent_token=None, edit=None):
        from timetrace.services.google_plan_recurrence_service import linked_occurrence

        occurrence = linked_occurrence(self.db, link.plan_id)
        if occurrence:
            from timetrace.services.google_plan_provider_master_service import pending_master

            if occurrence.local_only or pending_master(self.db, occurrence.destination_id, occurrence.master_id):
                return
        event, remote, moved = self.observe(link, source, token)
        lock_sqlite_writer(self.db)
        self.db.expire_all()
        snapshot = self.snapshot(link, event, remote, moved)
        if edit is not None:
            self.propose_edit(snapshot, edit)
        if consent_token is not None and fingerprint(snapshot) != consent_token:
            raise ConflictError("Plan or Google/dependencies changed. Review again.", code="google_review_stale")
        base, local = snapshot["base"], snapshot["local"]
        if local is None and link.state not in ("delete_pending", "delete_uncertain", "review"):
            return
        if edit is None and local is not None and local == remote and not moved:
            link.state, link.conflict_json = "saved", None
            link.payload_json, link.etag, link.error_code = json.dumps(event), event.get("etag"), None
            self.db.commit()
            return
        context = snapshot["context"]
        history = context and (
            context["work"]
            or context["unfinished_timers"]
            or datetime.fromisoformat(context["plan"]["start_time"]).replace(tzinfo=UTC) <= self.google.clock()
            or remote
            and "time" in remote
            and datetime.fromisoformat(remote["time"][0]) <= self.google.clock()
        )
        conflicts = self.conflict_fields(snapshot)
        if remote is None and local == base and not history and not moved and link.state != "update_pending":
            self.remove_native(link)
            return
        if local is None and not moved and (remote is None or remote == base and event.get("etag") == link.etag):
            if event and remote is not None:
                link.state = "delete_uncertain"
                self.db.commit()
                self.google.provider.delete_event(token, source.calendar_id, link.event_id, event["etag"])
            link.state, link.conflict_json, link.error_code = "removed", None, None
            self.db.commit()
            return
        if choice is None and (conflicts or history):
            link.conflict_json = json.dumps({"snapshot": snapshot, "fields": conflicts or ["history"]})
            link.state = "review"
            self.db.commit()
            return
        if choice == "local" and local is not None and (remote is None or moved or "unsupported" in remote):
            link.state, link.conflict_json, link.error_code = "detached", None, None
            self.db.commit()
            return
        if choice == "google" and local is None and remote is not None:
            link.state, link.conflict_json, link.error_code = "detached", None, None
            self.db.commit()
            return
        if moved or remote and "unsupported" in remote:
            raise ConflictError(
                "Role/event-kind changes cannot replace or remove a plan here.", code="google_plan_review_required"
            )
        from timetrace.services.correction_guards import check_correction_guard

        check_correction_guard(self.db, plan_ids=[link.plan_id])
        if context and context["unfinished_timers"]:
            raise ConflictError("Finish linked timers before applying this change.", code="google_plan_review_required")
        if remote is None or local is None:
            if choice == "google" and remote is None:
                self.remove_native(link)
                return
            if choice == "local" and local is None:
                # Explicit resolution authorizes only removal of the observed edited Plans copy.
                link.payload_json, link.etag = json.dumps(event), event.get("etag")
                link.state, link.conflict_json = "delete_pending", None
                self.db.commit()
                return
            raise ConflictError(
                "Deleted copies cannot be silently recreated. Keep the remaining copy.",
                code="google_plan_review_required",
            )
        merged = {}
        for key in base:
            merged[key] = (
                remote[key] if local[key] == base[key] or key in conflicts and choice == "google" else local[key]
            )
        self.stage_native(link, merged, allow_history=choice is not None)
        if merged != remote:
            if not event.get("etag"):
                raise GoogleCalendarError("Google version is unavailable.", code="google_response")
            link.state, link.conflict_json = "update_uncertain", None
            self.db.commit()  # Restart reads outcome before sending another conditional patch.
            event = self.google.provider.patch_event(
                token,
                source.calendar_id,
                link.event_id,
                {
                    "summary": merged["title"],
                    "description": merged["notes"] or "",
                    "start": {"dateTime": merged["time"][0]},
                    "end": {"dateTime": merged["time"][1]},
                },
                event["etag"],
            )
            if self.link_fields(link, event) != merged:
                raise GoogleCalendarError("Google changed during update. Review again.", code="google_event_changed")
        link.payload_json, link.etag = json.dumps(event), event.get("etag")
        link.state, link.conflict_json, link.error_code = "saved", None, None
        self.db.commit()

    def remove_native(self, link, *, commit=True):
        from timetrace.interfaces.api.schemas import PlanRemovalRequest
        from timetrace.services.plan_removal_service import PlanRemovalService, _fingerprint

        service = PlanRemovalService(self.db)
        # Keep the existing writer reservation from eligibility through native removal.
        # The public preview rolls back, which would admit a new edit between these steps.
        consent_token = _fingerprint(service._manifest(link.plan_id))
        service.apply(
            link.plan_id,
            PlanRemovalRequest(
                operation_id="google-delete-" + link.id,
                consent_token=consent_token,
                action="remove_schedule",
            ),
            commit=commit,
        )
        link.state, link.conflict_json, link.error_code = "removed", None, None
        self.db.add(link)
        if commit:
            self.db.commit()

    def active_plan_link(self, plan_id):
        visible = {p["id"] for p in self.publication.publications()}
        link = self.db.exec(select(GooglePlanPublication).where(GooglePlanPublication.plan_id == plan_id)).first()
        if not link or link.id not in visible or link.state != "saved":
            raise ConflictError("Reconcile the linked plan first.", code="google_plan_review_required")
        destination = self.db.get(GoogleCalendarDestination, link.destination_id)
        if not destination.enabled or destination.role != "plans":
            raise ConflictError("Original Plans destination is disabled.", code="google_destination")
        return link, self.db.get(GoogleCalendarSource, destination.source_id)

    @staticmethod
    def propose_edit(snapshot, edit):
        if not snapshot["context"] or snapshot["context"]["plan"]["revision"] != edit.expected_revision:
            raise ConflictError("Plan revision changed.", code="revision_stale")
        if "task_id" in edit.model_fields_set:
            raise ValidationError("Use explicit native task assignment separately from sync edits.")
        start, end = SessionService._scheduled_interval(edit.start_time, edit.end_time)
        local = dict(snapshot["local"])
        local.update(edit.model_dump(include={"title", "notes"}, exclude_unset=True))
        local["title"] = local["title"] or snapshot["base"]["title"]
        local["notes"] = local["notes"] or None
        local["time"] = [v.replace(tzinfo=UTC).isoformat() for v in (start, end)]
        snapshot["local"] = local

    def edit_preview(self, plan_id, edit):
        link, source = self.active_plan_link(plan_id)
        token = self.authorize(source)
        event, remote, moved = self.observe(link, source, token)
        try:
            lock_sqlite_writer(self.db)
            snapshot = self.snapshot(link, event, remote, moved)
            self.propose_edit(snapshot, edit)
            return {
                "local": snapshot["local"],
                "google": remote,
                "consent_token": fingerprint(snapshot),
                "unfinished_timers": snapshot["context"]["unfinished_timers"],
                "linked_work": snapshot["context"]["work"],
                "disclosure": (
                    "Change only this plan and its linked Plans copy; preserve recorded work and task metadata."
                ),
            }
        finally:
            self.db.rollback()

    def edit(self, plan_id, edit, consent_token, consent):
        if not consent:
            raise ValidationError("Explicit sync edit consent is required.")
        link, source = self.active_plan_link(plan_id)
        token = self.authorize(source)
        self.sync_link(link, source, token, choice="local", consent_token=consent_token, edit=edit)
        return SessionService(self.db).get_scheduled_session(plan_id)

    def reviews(self):
        visible = {p["id"] for p in self.publication.publications()}
        result = []
        for link in self.db.exec(select(GooglePlanPublication).where(GooglePlanPublication.conflict_json != None)):  # noqa: E711
            if link.id not in visible:
                continue
            review = json.loads(link.conflict_json)
            snapshot = review["snapshot"]
            result.append(
                {
                    "id": link.id,
                    "plan_id": link.plan_id,
                    "fields": review["fields"],
                    "local": snapshot["local"],
                    "google": snapshot["google"],
                    "plan": snapshot["context"]["plan"] if snapshot["context"] else None,
                    "linked_work": snapshot["context"]["work"] if snapshot["context"] else [],
                    "unfinished_timers": snapshot["context"]["unfinished_timers"] if snapshot["context"] else [],
                    "disclosure": (
                        "Resolve only this plan and its Plans copy; recorded work is preserved. "
                        "Keeping a remaining copy after deletion or a role/kind change "
                        "detaches sync; nothing is recreated."
                    ),
                    "consent_token": fingerprint(snapshot),
                }
            )
        return {"reviews": result}

    def resolve(self, identity, consent_token, choice, consent):
        if not consent or choice not in ("local", "google"):
            raise ValidationError("Choose a version and explicitly consent.")
        visible = {p["id"] for p in self.publication.publications()}
        link = self.db.get(GooglePlanPublication, identity)
        if identity not in visible or not link or not link.conflict_json:
            raise ConflictError("Review is unavailable.", code="google_review_stale")
        destination = self.db.get(GoogleCalendarDestination, link.destination_id)
        if not destination.enabled or destination.role != "plans":
            raise ConflictError("Original Plans destination is disabled.", code="google_destination")
        source = self.db.get(GoogleCalendarSource, destination.source_id)
        token = self.authorize(source)
        self.sync_link(link, source, token, choice=choice, consent_token=consent_token)
        return self.publication.publications()
