"""Explicit role consent and destination-bound publication, separate from native recording."""

import json
import secrets
from datetime import UTC, datetime, timedelta

from sqlmodel import select

from timetrace.core.exceptions import ConflictError, EntityNotFoundError, GoogleCalendarError, ValidationError
from timetrace.db.models import (
    GoogleCalendarConnection,
    GoogleCalendarDestination,
    GoogleCalendarSource,
    GooglePlanOccurrence,
    GooglePlanPublication,
    GooglePublicationPreview,
    GoogleWorkPublication,
    GoogleWorkReview,
    RecurrenceException,
    ScheduledSession,
    Task,
    generate_uuid7,
)
from timetrace.db.session import lock_sqlite_writer
from timetrace.services.google_calendar_provider import WRITE_SCOPE

ROLES = ("plans", "recorded_work")


class GooglePublicationService:
    def __init__(self, google):
        self.google = google
        self.db = google.db

    def destinations(self):
        return list(self.db.exec(select(GoogleCalendarDestination).where(GoogleCalendarDestination.enabled == True)))  # noqa: E712

    def role_status(self):
        from timetrace.services.google_calendar_service import public_time

        connection = self.google._connection()
        return {
            "account": self.google.status()["account"],
            "destinations": [
                {
                    "id": d.id,
                    "role": d.role,
                    "destination": self.google._source_response(source),
                    "next_attempt": public_time(d.next_attempt),
                    "last_success": public_time(d.last_success),
                    "error_code": d.error_code,
                }
                for d in self.destinations()
                if (source := self.db.get(GoogleCalendarSource, d.source_id)).account_id == connection.account_id
            ]
            if connection
            else [],
        }

    def disable_all(self):
        for destination in self.destinations():
            destination.enabled = False
        for preview in self.db.exec(select(GooglePublicationPreview)):
            preview.consumed = True

    def disable(self, role):
        if role not in ROLES:
            raise ValidationError("Unknown calendar role.")
        lock_sqlite_writer(self.db)
        self.google._connected()
        for destination in self.destinations():
            if destination.role == role:
                destination.enabled = False
        for preview in self.db.exec(select(GooglePublicationPreview).where(GooglePublicationPreview.role == role)):
            preview.consumed = True
        self.db.commit()
        return self.google.status()

    def source(self, role, source_id):
        if role not in ROLES:
            raise ValidationError("Unknown calendar role.")
        connection, _ = self.google._connected()
        source = self.db.get(GoogleCalendarSource, source_id)
        if not source or source.account_id != connection.account_id or source.access_role != "owner" or source.stale:
            raise ValidationError(
                "Choose a current owned calendar belonging to the connected account.", code="google_destination"
            )
        for destination in self.destinations():
            if destination.role != role and destination.source_id == source_id:
                raise ConflictError(
                    "Plans and Recorded Work require different calendars.", code="google_role_collision"
                )
        return source

    def plans(self):
        now = self.google.clock().astimezone(UTC).replace(tzinfo=None)
        plans = self.db.exec(
            select(ScheduledSession)
            .where(
                ScheduledSession.start_time > now,
                ~select(GooglePlanPublication.id).where(GooglePlanPublication.plan_id == ScheduledSession.id).exists(),
            )
            .order_by(ScheduledSession.id)
        ).all()
        result = []
        for plan in plans:
            if self.db.exec(
                select(RecurrenceException).where(RecurrenceException.scheduled_session_id == plan.id)
            ).first():
                continue
            task = self.db.get(Task, plan.task_id) if plan.task_id else None
            if task and task.is_recurring:
                continue
            result.append(
                {
                    "id": plan.id,
                    "revision": plan.revision,
                    "title": plan.title or (task.title if task else "Scheduled session"),
                    "start": {"dateTime": plan.start_time.isoformat() + "Z"},
                    "end": {"dateTime": plan.end_time.isoformat() + "Z"},
                    "description": plan.notes,
                }
            )
        if len(result) > 500:
            raise ValidationError("Publication preview supports at most 500 upcoming plans.")
        return result

    def preview(self, role, source_id):
        lock_sqlite_writer(self.db)
        source = self.source(role, source_id)
        _, credentials = self.google._connected()
        plans = self.plans() if role == "plans" else []
        from timetrace.services.google_plan_series_service import GooglePlanSeriesService

        series, unsupported = GooglePlanSeriesService(self).candidates() if role == "plans" else ([], [])
        preview = GooglePublicationPreview(
            id=secrets.token_urlsafe(32),
            role=role,
            source_id=source_id,
            snapshot_json=json.dumps({"plans": plans, "series": series}),
            expires_at=(self.google.clock() + timedelta(minutes=10)).replace(tzinfo=None),
        )
        self.db.add(preview)
        self.db.commit()
        return {
            "preview_token": preview.id,
            "account": self.google.status()["account"],
            "destination": self.google._source_response(source),
            "plans": plans,
            "series": series,
            "unsupported_series": unsupported,
            "existing_links": self.publications(),
            "write_consent_required": WRITE_SCOPE not in credentials["scopes"],
            "granted_scopes": credentials["scopes"],
            "disclosure": (
                "Google sharing may expose titles, times and existing notes. "
                "The write grant covers all owned calendars; "
                "TimeTrace writes only to the designated role destination."
            ),
        }

    def confirm(self, role, token, plan_ids, consent, series_ids=()):
        lock_sqlite_writer(self.db)
        preview = self.db.get(GooglePublicationPreview, token)
        if (
            not preview
            or preview.role != role
            or preview.consumed
            or preview.expires_at <= self.google.clock().replace(tzinfo=None)
        ):
            raise ConflictError("Preview expired or already used. Preview again.", code="google_preview_stale")
        self.source(role, preview.source_id)
        _, credentials = self.google._connected()
        if not consent or WRITE_SCOPE not in credentials["scopes"]:
            raise ConflictError("Explicit write consent is required.", code="google_write_consent")
        plans = self.plans() if role == "plans" else []
        from timetrace.services.google_plan_series_service import GooglePlanSeriesService

        series, _ = GooglePlanSeriesService(self).candidates() if role == "plans" else ([], [])
        if (
            {"plans": plans, "series": series} != json.loads(preview.snapshot_json)
            or set(plan_ids) - {p["id"] for p in plans}
            or set(series_ids) - {p["task_id"] for p in series}
        ):
            raise ConflictError("Upcoming plans/series changed. Preview again.", code="google_preview_stale")
        from timetrace.services.correction_guards import check_correction_guard

        check_correction_guard(self.db, plan_ids=plan_ids)
        for old in self.destinations():
            if old.role == role:
                old.enabled = False
        destination = GoogleCalendarDestination(role=role, source_id=preview.source_id, enabled=True)
        self.db.add(destination)
        self.db.flush()
        if role == "recorded_work":
            self.db.add(
                GoogleWorkReview(destination_id=destination.id, started_at=self.google.clock().replace(tzinfo=None))
            )
        for plan in plans:
            if plan["id"] in plan_ids:
                self.stage_plan(self.db, destination, plan)
        for candidate in series:
            if candidate["task_id"] in series_ids:
                GooglePlanSeriesService.stage(self.db, destination, candidate)
        preview.consumed = True
        self.db.commit()
        return self.google.status()

    @staticmethod
    def stage_plan(db, destination, plan):
        if db.exec(select(GooglePlanPublication).where(GooglePlanPublication.plan_id == plan["id"])).first():
            return
        identity = generate_uuid7()
        payload = {
            "id": identity.replace("-", ""),
            "summary": plan["title"],
            "start": plan["start"],
            "end": plan["end"],
            "description": plan["description"],
            "extendedProperties": {"private": {"timetracePublication": identity}},
        }
        db.add(
            GooglePlanPublication(
                id=identity,
                plan_id=plan["id"],
                destination_id=destination.id,
                event_id=payload["id"],
                payload_json=json.dumps(payload),
            )
        )

    def publications(self):
        connection = self.google._connection()
        if not connection or not connection.account_id:
            return []
        result = []
        occurrences = {
            row.plan_id: row.id
            for row in self.db.exec(
                select(GooglePlanOccurrence)
                .join(GoogleCalendarDestination)
                .join(GoogleCalendarSource)
                .where(
                    GoogleCalendarSource.account_id == connection.account_id, GooglePlanOccurrence.plan_id.is_not(None)
                )
            )
        }
        for model, identity in ((GooglePlanPublication, "plan_id"), (GoogleWorkPublication, "work_id")):
            rows = self.db.exec(
                select(model, GoogleCalendarDestination, GoogleCalendarSource)
                .join(GoogleCalendarDestination, model.destination_id == GoogleCalendarDestination.id)
                .join(GoogleCalendarSource, GoogleCalendarDestination.source_id == GoogleCalendarSource.id)
                .where(GoogleCalendarSource.account_id == connection.account_id)
                .order_by(model.id)
            ).all()
            result.extend(
                {
                    "id": link.id,
                    identity: getattr(link, identity),
                    "event_id": link.event_id,
                    "role": dest.role,
                    "account_id": source.account_id,
                    "calendar_id": source.calendar_id,
                    "calendar_name": source.name,
                    "destination_id": dest.id,
                    "destination_enabled": dest.enabled,
                    "state": link.state,
                    "error_code": link.error_code,
                    "etag": link.etag,
                    **(
                        {
                            "origin": link.origin,
                            "review_required": link.conflict_json is not None,
                            **({"occurrence_id": occurrences[link.plan_id]} if link.plan_id in occurrences else {}),
                        }
                        if model is GooglePlanPublication
                        else {}
                    ),
                }
                for link, dest, source in rows
            )
        from timetrace.services.google_plan_series_service import GooglePlanSeriesService

        return result + GooglePlanSeriesService(self).publications()

    def work_destination(self, destination_id=None):
        connection, credentials = self.google._connected()
        destination = next(
            (
                d
                for d in self.destinations()
                if d.role == "recorded_work" and (destination_id is None or d.id == destination_id)
            ),
            None,
        )
        if not destination:
            raise ConflictError("Enable a Recorded Work destination first.", code="google_destination")
        source = self.source("recorded_work", destination.source_id)
        if source.account_id != connection.account_id or WRITE_SCOPE not in credentials["scopes"]:
            raise ConflictError("Explicit write consent is required.", code="google_write_consent")
        return destination, source

    def work_snapshot(self, work_id, title=None):
        from timetrace.services.correction_guards import check_correction_guard
        from timetrace.services.session_service import SessionService

        check_correction_guard(self.db, work_ids=[work_id])
        work = SessionService(self.db).get_recorded_work(work_id)
        task = self.db.get(Task, work.task_id) if work.task_id else None
        plan = self.db.get(ScheduledSession, work.scheduled_session_id) if work.scheduled_session_id else None
        chosen_title = plan.title if plan and plan.title else task.title if task else (title or "Recorded work")
        return {
            "work_id": work.id,
            "revision": work.revision,
            "title": chosen_title,
            "start": {"dateTime": work.start_time.isoformat()},
            "end": {"dateTime": work.end_time.isoformat()},
            "description": work.notes,
        }

    def preview_work(self, work_id, title=None):
        lock_sqlite_writer(self.db)
        destination, source = self.work_destination()
        work = self.work_snapshot(work_id, title)
        snapshot = {"destination_id": destination.id, "work": work, "fallback_title": title}
        preview = GooglePublicationPreview(
            id=secrets.token_urlsafe(32),
            role="work_upload",
            source_id=source.id,
            snapshot_json=json.dumps(snapshot),
            expires_at=(self.google.clock() + timedelta(minutes=10)).replace(tzinfo=None),
        )
        self.db.add(preview)
        self.db.commit()
        return {
            "preview_token": preview.id,
            "account": self.google.status()["account"],
            "destination_id": destination.id,
            "destination": self.google._source_response(source),
            **work,
        }

    def confirm_work(self, work_id, token, consent):
        lock_sqlite_writer(self.db)
        preview = self.db.get(GooglePublicationPreview, token)
        if not consent:
            raise ConflictError("Explicit publication consent is required.", code="google_write_consent")
        if (
            not preview
            or preview.role != "work_upload"
            or preview.expires_at <= self.google.clock().replace(tzinfo=None)
        ):
            raise ConflictError("Preview expired. Preview again.", code="google_preview_stale")
        snapshot = json.loads(preview.snapshot_json)
        if snapshot["work"]["work_id"] != work_id:
            raise ConflictError("Preview belongs to another entry.", code="google_preview_stale")
        existing = self.db.exec(select(GoogleWorkPublication).where(GoogleWorkPublication.work_id == work_id)).first()
        if preview.consumed:
            visible = next((p for p in self.publications() if existing and p["id"] == existing.id), None)
            if visible and existing.destination_id == snapshot["destination_id"]:
                return visible
            raise ConflictError("Preview already used.", code="google_preview_stale")
        if self.work_snapshot(work_id, snapshot["fallback_title"]) != snapshot["work"]:
            raise ConflictError("Work changed. Preview again.", code="google_preview_stale")
        self.queue_work(work_id, snapshot["work"]["revision"], snapshot["destination_id"], snapshot["fallback_title"])
        preview.consumed = True
        self.db.commit()
        return next(p for p in self.publications() if p.get("work_id") == work_id)

    def queue_work(self, work_id, expected_revision, destination_id, title=None):
        """Stage only an explicit choice, never called by native timer/manual creation."""
        destination, _ = self.work_destination(destination_id)
        work = self.work_snapshot(work_id, title)
        existing = self.db.exec(select(GoogleWorkPublication).where(GoogleWorkPublication.work_id == work_id)).first()
        if existing:
            if existing.destination_id != destination_id:
                raise ConflictError(
                    "This entry already has a destination-bound publication.", code="google_identity_conflict"
                )
            return existing
        if work["revision"] != expected_revision:
            raise ConflictError("Work changed. Preview again.", code="google_preview_stale")
        identity = generate_uuid7()
        payload = {
            "id": identity.replace("-", ""),
            "summary": work["title"],
            "start": work["start"],
            "end": work["end"],
            "description": work["description"],
            "extendedProperties": {"private": {"timetracePublication": identity}},
        }
        link = GoogleWorkPublication(
            id=identity,
            work_id=work_id,
            destination_id=destination.id,
            event_id=payload["id"],
            payload_json=json.dumps(payload),
        )
        self.db.add(link)
        return link

    def record_and_publish(self, request):
        from timetrace.services.session_service import SessionService

        # The native receipt includes the complete publication choice. Crash/lost-response
        # recovery can reuse this exact work, never create a second record or retarget it.
        work = SessionService(self.db).create_recorded_work(request)
        try:
            lock_sqlite_writer(self.db)
            self.queue_work(work.id, work.revision, request.publication_destination_id, request.publication_title)
            self.db.commit()
        except (ConflictError, ValidationError) as exc:
            self.db.rollback()
            return {"work": work, "publication": None, "publication_error": exc.code}
        return {
            "work": work,
            "publication": next(p for p in self.publications() if p.get("work_id") == work.id),
            "publication_error": None,
        }

    def skip_past_plan(self, plan_id, expected_revision):
        from timetrace.services.session_service import SessionService

        plan = SessionService(self.db).get_scheduled_session(plan_id)
        if plan.is_virtual or plan.revision != expected_revision or plan.end_time > self.google.clock():
            raise ConflictError("Review the current past plan first.", code="google_preview_stale")
        return {"skipped": True, "persisted": False, "plan_id": plan_id}

    def cancel_work(self, publication_id):
        lock_sqlite_writer(self.db)
        visible = next((p for p in self.publications() if p["id"] == publication_id and p.get("work_id")), None)
        if not visible:
            raise EntityNotFoundError("Work publication", publication_id)
        link = self.db.get(GoogleWorkPublication, publication_id)
        if link.state not in ("pending", "canceled"):
            raise ConflictError(
                "Reconcile the sent outcome first; removing a Google copy requires a separate action.",
                code="google_outcome_reconciliation_required",
            )
        link.state, link.error_code, link.next_attempt = "canceled", None, None
        self.db.commit()
        return next(p for p in self.publications() if p["id"] == publication_id)

    @staticmethod
    def matches_event(event, expected):
        if event.get("status") == "cancelled" or event.get("recurrence") or event.get("recurringEventId"):
            return False
        if event.get("summary") != expected["summary"] or (event.get("description") or "") != (
            expected.get("description") or ""
        ):
            return False
        try:
            for field in ("start", "end"):
                actual = datetime.fromisoformat(event[field]["dateTime"])
                if actual.tzinfo is None or actual != datetime.fromisoformat(expected[field]["dateTime"]):
                    return False
        except ValueError, KeyError, TypeError:
            return False
        return True

    def send_pending(self):
        connection, _ = self.google._connected()
        if connection.paused:
            return self.publications()
        from timetrace.services.google_plan_series_service import GooglePlanSeriesService

        GooglePlanSeriesService(self).send_pending()
        from timetrace.services.google_plan_master_service import GooglePlanMasterService

        GooglePlanMasterService(self).send_pending()
        GooglePlanMasterService(self).observe_changes()
        links = [
            (link, role)
            for model, role in ((GooglePlanPublication, "plans"), (GoogleWorkPublication, "recorded_work"))
            for link in self.db.exec(select(model).where(model.state.in_(["pending", "uncertain"]))).all()
        ]
        for link, role in links:
            if link.next_attempt and link.next_attempt > self.google.clock().replace(tzinfo=None):
                continue
            destination = self.db.get(GoogleCalendarDestination, link.destination_id)
            source = self.db.get(GoogleCalendarSource, destination.source_id)
            # Never reinterpret an old intent using the current role's destination.
            if not destination.enabled or destination.role != role or source.account_id != connection.account_id:
                continue
            try:
                _, credentials = self.google._authorized()
                if WRITE_SCOPE not in credentials["scopes"]:
                    raise GoogleCalendarError("Write consent no longer available.", code="google_write_consent")
                if source.stale:
                    raise GoogleCalendarError("Destination access is stale.", code="google_access")
                # Calendar ownership can be revoked independently of OAuth. Verify every send.
                calendars = self.google.provider.calendars(credentials["access_token"])
                if not any(
                    c.get("id") == source.calendar_id and c.get("accessRole") == "owner" and not c.get("deleted")
                    for c in calendars
                ):
                    raise GoogleCalendarError("Destination ownership unavailable.", code="google_access")
                expected = json.loads(link.payload_json)
                event = self.google.provider.get_event(credentials["access_token"], source.calendar_id, link.event_id)
                if event is None:
                    if role == "plans" and datetime.fromisoformat(expected["start"]["dateTime"]) <= self.google.clock():
                        raise GoogleCalendarError(
                            "Elapsed plans are never first-published automatically.", code="google_plan_elapsed"
                        )
                    # Persist uncertainty BEFORE transport; restart always reconciles the fixed event ID.
                    link.state = "uncertain"
                    self.db.commit()
                    event = self.google.provider.insert_event(credentials["access_token"], source.calendar_id, expected)
                if (
                    event.get("id") != link.event_id
                    or event.get("extendedProperties", {}).get("private", {}).get("timetracePublication") != link.id
                ):
                    raise GoogleCalendarError("Event identity requires review.", code="google_identity_conflict")
                if not self.matches_event(event, expected):
                    raise GoogleCalendarError("Event changed; review required.", code="google_event_changed")
                link.state, link.etag, link.error_code, link.next_attempt = "saved", event.get("etag"), None, None
            except GoogleCalendarError as exc:
                link.error_code = exc.code
                if exc.code in ("google_identity_conflict", "google_event_changed", "google_plan_elapsed"):
                    link.state = "failure"
                link.next_attempt = self.google.clock().replace(tzinfo=None) + timedelta(minutes=1)
            self.db.add(link)
            self.db.commit()
        return self.publications()


def stage_new_plan_publication(db, plan):
    """Called in native plan creation's transaction. No Google I/O and no extra commit."""
    if plan.start_time <= datetime.now(UTC).replace(tzinfo=None):
        return
    connection = db.exec(select(GoogleCalendarConnection)).first()
    if not connection or not connection.credentials_encrypted:
        return
    task = db.get(Task, plan.task_id) if plan.task_id else None
    if task and task.is_recurring:
        return
    destination = db.exec(
        select(GoogleCalendarDestination)
        .join(GoogleCalendarSource)
        .where(
            GoogleCalendarDestination.role == "plans",
            GoogleCalendarDestination.enabled == True,  # noqa: E712
            GoogleCalendarSource.account_id == connection.account_id,
        )
    ).first()
    if destination:
        GooglePublicationService.stage_plan(
            db,
            destination,
            {
                "id": plan.id,
                "title": plan.title or (task.title if task else "Scheduled session"),
                "description": plan.notes,
                "start": {"dateTime": plan.start_time.isoformat() + "Z"},
                "end": {"dateTime": plan.end_time.isoformat() + "Z"},
            },
        )


def linked_plan_publication(db, plan_id):
    return db.exec(select(GooglePlanPublication).where(GooglePlanPublication.plan_id == plan_id)).first()


def guard_linked_plan_mutation(db, plan_id):
    if linked_plan_publication(db, plan_id):
        raise ConflictError(
            "Linked Google plan edits/removal require sync review, not supported in this slice.",
            code="google_plan_mutation_unsupported",
        )


def guard_linked_work_mutation(db, work_ids, *, accepted_publication_id=None):
    if db.exec(
        select(GoogleWorkPublication.id).where(
            GoogleWorkPublication.work_id.in_(work_ids),
            GoogleWorkPublication.state.not_in(["canceled", "removed", "deleted"]),
            GoogleWorkPublication.id != accepted_publication_id if accepted_publication_id else True,
        )
    ).first():
        raise ConflictError(
            "Linked Google work edits/removal require sync review, not supported in this slice.",
            code="google_work_mutation_unsupported",
        )
