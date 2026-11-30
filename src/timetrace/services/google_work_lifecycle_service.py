"""Explicit linked-work review. Google owns a copy, never native work or task context."""

import json
import secrets
from datetime import UTC, datetime, timedelta

from sqlmodel import select

from timetrace.core.exceptions import ConflictError, EntityNotFoundError, GoogleCalendarError, ValidationError
from timetrace.db.models import (
    GoogleCalendarDestination,
    GoogleCalendarSource,
    GooglePublicationPreview,
    GoogleWorkPublication,
    MutationOperation,
    RatingEntry,
    RecurrenceException,
    ScheduledSession,
    WorkCorrection,
)
from timetrace.db.models import Session as Work
from timetrace.db.session import lock_sqlite_writer
from timetrace.services.correction_guards import check_correction_guard
from timetrace.services.multiple_timer_service import MultipleTimerService


class GoogleWorkLifecycleService:
    def __init__(self, google):
        self.google, self.db = google, google.db

    def link(self, identity):
        visible = next(
            (p for p in self.google.publication().publications() if p["id"] == identity and p.get("work_id")), None
        )
        if not visible:
            raise EntityNotFoundError("Work publication", identity)
        link = self.db.get(GoogleWorkPublication, identity)
        self.google.publication().work_destination(link.destination_id)
        return link

    @staticmethod
    def material(event):
        if event is None or event.get("status") == "cancelled":
            return None
        if any(event.get(k) is not None and not isinstance(event[k], str) for k in ("summary", "description")):
            return {"unsupported": True}
        if event.get("recurrence") or event.get("recurringEventId"):
            return {"unsupported": True}
        try:
            start, end = (datetime.fromisoformat(event[k]["dateTime"]) for k in ("start", "end"))
            if start.tzinfo is None or end.tzinfo is None or end <= start:
                raise ValueError
            return {
                "title": event.get("summary") or "Recorded work",
                "notes": event.get("description") or "",
                "start_time": start.astimezone(UTC).isoformat(),
                "end_time": end.astimezone(UTC).isoformat(),
            }
        except KeyError, TypeError, ValueError:
            return {"unsupported": True}

    def local(self, link):
        row = self.db.get(Work, link.work_id)
        if row is None:
            mutation = json.loads(link.mutation_json or "{}")
            if mutation.get("action") == "delete":
                return mutation["local"]
        if row is None or row.kind != "recorded_work":
            raise EntityNotFoundError("Recorded work", link.work_id)
        base = self.material(json.loads(link.payload_json))
        return {
            "title": link.local_title or base["title"],
            "notes": row.notes or "",
            "start_time": row.start_time.replace(tzinfo=UTC).isoformat(),
            "end_time": row.end_time.replace(tzinfo=UTC).isoformat(),
        }

    def observe(self, link):
        connection, _ = self.google._connected()
        if connection.paused:
            raise ConflictError("Resume before reviewing Google work.", code="google_paused")
        source = self.db.get(
            GoogleCalendarSource, self.db.get(GoogleCalendarDestination, link.destination_id).source_id
        )
        if source.stale:
            raise GoogleCalendarError("Destination access is stale.", code="google_access")
        _, credentials = self.google._authorized()
        event = self.google.provider.get_event(credentials["access_token"], source.calendar_id, link.event_id)
        if event and event.get("id") != link.event_id:
            raise GoogleCalendarError("Event identity requires review.", code="google_identity_conflict")
        lock_sqlite_writer(self.db)
        if link.baseline_json is None:
            link.baseline_json = json.dumps(self.material(json.loads(link.payload_json)))
        remote = self.material(event)
        link.remote_json = json.dumps(remote)
        link.etag, link.error_code = (event or {}).get("etag"), None
        if remote is None:
            link.state = "removed"  # Tombstone: retain native credit and never insert again.
        else:
            link.state = "saved" if remote == self.local(link) else "review"
        self.db.commit()
        return remote

    def refresh_for_review(self, link, action):
        connection, _ = self.google._connected()
        if connection.paused:
            if action == "use_google" or link.remote_json is None:
                raise ConflictError("Resume before accepting Google work.", code="google_paused")
            return
        try:
            self.observe(link)
        except GoogleCalendarError as exc:
            if action == "use_google" or link.remote_json is None:
                raise
            self.db.rollback()
            link.error_code = exc.code
            self.db.commit()

    def sync(self, *, automatic=False, startup=False):
        connection, _ = self.google._connected()
        if connection.paused:
            return
        for link in self.db.exec(
            select(GoogleWorkPublication).where(
                GoogleWorkPublication.state.in_(
                    [
                        "saved",
                        "review",
                        "failure",
                        "pending_update",
                        "uncertain_update",
                        "pending_remove",
                        "uncertain_remove",
                        "pending_delete",
                        "uncertain_delete",
                    ]
                )
            )
        ):
            if link.state == "failure" and link.error_code != "google_event_changed":
                continue
            destination = self.db.get(GoogleCalendarDestination, link.destination_id)
            source = self.db.get(GoogleCalendarSource, destination.source_id)
            if (
                not destination.enabled
                or destination.role != "recorded_work"
                or source.account_id != connection.account_id
            ):
                continue
            if (
                link.next_attempt
                and link.next_attempt > self.google.clock().replace(tzinfo=None)
                and (link.error_code or automatic and not startup)
            ):
                continue
            try:
                if link.mutation_json:
                    self.send(link, source)
                else:
                    self.observe(link)
                link.next_attempt = self.google.clock().replace(tzinfo=None) + timedelta(minutes=5)
            except GoogleCalendarError as exc:
                self.db.rollback()
                link.error_code = exc.code
                link.next_attempt = self.google.clock().replace(tzinfo=None) + timedelta(minutes=1)
            self.db.add(link)
            self.db.commit()

    def context(self, link, request, timer_state):
        row = self.db.get(Work, link.work_id)
        check_correction_guard(self.db, work_ids=[link.work_id])
        native_deleted = row is None and json.loads(link.mutation_json or "{}").get("action") == "delete"
        if row is None and not native_deleted:
            raise EntityNotFoundError("Recorded work", link.work_id)
        if native_deleted and request.action != "remove_google":
            raise ConflictError(
                "Native work was already deleted; review removal of its copy.", code="google_work_deleted"
            )
        if row and row.scheduled_session_id:
            plan = self.db.get(ScheduledSession, row.scheduled_session_id)
            if plan is None or plan.task_id != row.task_id:
                raise ConflictError("Saved association context changed.", code="google_work_context")
        if self.db.exec(select(RecurrenceException).where(RecurrenceException.session_id == link.work_id)).first():
            raise ConflictError("Recurrence work requires separate review.", code="google_work_context")
        remote = json.loads(link.remote_json)
        blocked = []
        removing = request.action in ("remove_google", "delete_work")
        if not removing and (remote is None or remote.get("unsupported")):
            blocked.append("google_work_shape_unsupported")
        local, baseline = self.local(link), json.loads(link.baseline_json)
        changes = request.changes.model_dump(mode="json", exclude_unset=True)
        for field in ("start_time", "end_time"):
            if field in changes:
                value = getattr(request.changes, field)
                if value is None or value.tzinfo is None:
                    raise ValidationError("Time changes require timezone offsets.")
                changes[field] = value.astimezone(UTC).isoformat()
        if removing and changes:
            raise ValidationError("Removal does not accept changed fields.")
        candidate = {**local, **changes}
        desired = local if removing else candidate
        if remote and not remote.get("unsupported"):
            if request.action == "use_google":
                desired = {k: remote[k] if remote[k] != baseline[k] else candidate[k] for k in local}
            elif request.action == "keep_local":
                desired = {k: candidate[k] if candidate[k] != baseline[k] else remote[k] for k in local}
        conflicts = []
        if remote and not remote.get("unsupported"):
            conflicts = [
                k for k in local if desired[k] != baseline[k] and remote[k] != baseline[k] and desired[k] != remote[k]
            ]
            if request.action == "edit" and conflicts:
                blocked.append("same_field_conflict")
        if desired and not desired.get("unsupported"):
            if not isinstance(desired["title"], str) or not desired["title"] or not isinstance(desired["notes"], str):
                raise ValidationError("A title and entry note text are required.")
            try:
                start, end = (datetime.fromisoformat(desired[k]) for k in ("start_time", "end_time"))
                if start.tzinfo is None or end.tzinfo is None or end <= start:
                    raise ValueError
            except ValueError, TypeError:
                raise ValidationError("Choose a positive interval with timezone offsets.") from None
            desired = {
                **desired,
                "start_time": start.astimezone(UTC).isoformat(),
                "end_time": end.astimezone(UTC).isoformat(),
            }
            if end > self.google.clock() or end > datetime.now(UTC):
                blocked.append("future_recorded_end")
            if not removing and any(desired[k] != local[k] for k in ("start_time", "end_time")):
                if (
                    timer_state.get("version") != 2
                    or timer_state.get("pending_operation")
                    or self.db.exec(
                        select(MutationOperation).where(MutationOperation.file_finalized == False)  # noqa: E712
                    ).first()
                ):
                    blocked.append("timer_reconciliation_required")
                else:
                    for timer in timer_state["timers"].values():
                        if timer["state"] == "stopped":
                            continue
                        intervals = [
                            (s["start_time"], s["end_time"]) for s in timer["segments"] if not s.get("recorded_work_id")
                        ]
                        intervals += [
                            (g["onset"], g.get("return_at")) for g in timer["idle_gaps"] if g.get("decision") is None
                        ]
                        if timer.get("running_start"):
                            intervals.append((timer["running_start"], None))
                        if any(
                            datetime.fromisoformat(a) < end and (b is None or datetime.fromisoformat(b) > start)
                            for a, b in intervals
                        ):
                            blocked.append("unfinished_timer_overlap")
                            break
        return {
            "cached_google": bool(self.google._connection().paused or link.error_code),
            "timer_state": timer_state,
            "action": request.action,
            "origin": request.origin,
            "default_action": "delete_work" if request.origin == "native_delete" else "remove_google",
            "effects": {
                "delete_work_ids": [link.work_id] if request.action == "delete_work" else [],
                "event_id": link.event_id,
            },
            "changes": changes,
            "desired": desired,
            "conflicts": conflicts,
            "local": self.local(link),
            "google": remote,
            "baseline": json.loads(link.baseline_json),
            "blocked": blocked,
            "native_deleted": native_deleted,
            "work": row.model_dump(mode="json") if row else None,
            "ratings": [
                r.model_dump(mode="json")
                for r in self.db.exec(
                    select(RatingEntry)
                    .where(RatingEntry.target_type == "session", RatingEntry.target_id == link.work_id)
                    .order_by(RatingEntry.id)
                )
            ]
            if request.action == "delete_work"
            else [],
            "link": link.model_dump(mode="json"),
        }

    def preview(self, identity, request):
        link = self.link(identity)
        if link.state not in ("saved", "review", "removed") and not (
            link.state == "failure" and link.error_code == "google_event_changed"
        ):
            raise ConflictError("Reconcile the outstanding send first.", code="google_outcome_reconciliation_required")
        self.refresh_for_review(link, request.action)
        with MultipleTimerService(self.db).recording_review_state() as timer_state:
            lock_sqlite_writer(self.db)
            context = self.context(link, request, timer_state)
            preview = GooglePublicationPreview(
                id=secrets.token_urlsafe(32),
                role="work_change",
                source_id=self.db.get(GoogleCalendarDestination, link.destination_id).source_id,
                snapshot_json=json.dumps(context),
                expires_at=self.google.clock().replace(tzinfo=None) + timedelta(minutes=10),
            )
            self.db.add(preview)
            self.db.commit()
        return {
            "preview_token": preview.id,
            **{k: v for k, v in context.items() if k not in ("work", "link", "timer_state", "ratings")},
        }

    def confirm(self, identity, token, consent):
        from timetrace.interfaces.api.schemas import LinkedWorkReviewPreview

        if not consent:
            raise ConflictError("Explicit confirmation is required.", code="google_work_consent")
        link = self.link(identity)
        preview = self.db.get(GooglePublicationPreview, token)
        if not preview or preview.role != "work_change":
            raise ConflictError("Preview again.", code="google_work_preview_stale")
        snapshot = json.loads(preview.snapshot_json)
        if snapshot["link"]["id"] != identity:
            raise ConflictError("Preview belongs to another entry.", code="google_work_preview_stale")
        if preview.consumed:
            return snapshot["result"]
        if preview.expires_at <= self.google.clock().replace(tzinfo=None):
            raise ConflictError("Preview expired.", code="google_work_preview_stale")
        if link.state not in ("saved", "review", "removed") and not (
            link.state == "failure" and link.error_code == "google_event_changed"
        ):
            raise ConflictError("Reconcile the outstanding send first.", code="google_outcome_reconciliation_required")
        self.refresh_for_review(link, snapshot["action"])
        with MultipleTimerService(self.db).recording_review_state() as timer_state:
            lock_sqlite_writer(self.db)
            current = self.context(
                link,
                LinkedWorkReviewPreview(
                    action=snapshot["action"], origin=snapshot["origin"], changes=snapshot["changes"]
                ),
                timer_state,
            )
            if current != snapshot:
                raise ConflictError("Work or Google changed. Preview again.", code="google_work_preview_stale")
            if current["blocked"]:
                raise ConflictError("Resolve review blockers first.", code="google_work_blocked")
            remote = current["desired"]
            row = self.db.get(Work, link.work_id)
            if current["action"] in ("remove_google", "delete_work"):
                from timetrace.services.session_service import SessionService

                if current["action"] == "delete_work":
                    SessionService(self.db).stage_delete_recorded_work(
                        row.id,
                        row.revision,
                        accepted_publication_id=link.id,
                    )
                operation = "delete" if current["action"] == "delete_work" or current["native_deleted"] else "remove"
                link.mutation_json = json.dumps(
                    {
                        "action": operation,
                        "before": current["google"],
                        "etag": link.etag,
                        "local": current["local"],
                    }
                )
                link.state, link.next_attempt = "pending_" + operation, None
                if current["google"] is None:
                    link.state = "deleted" if operation == "delete" else "removed"
                    link.mutation_json = None
                result = {"publication_id": link.id, "work_id": link.work_id, "state": link.state}
                preview.consumed = True
                preview.snapshot_json = json.dumps({**snapshot, "result": result})
                self.db.commit()
                return result
            start, end = (datetime.fromisoformat(remote[k]) for k in ("start_time", "end_time"))
            if end > self.google.clock() or end > datetime.now(UTC):
                raise ConflictError("Recorded work must have ended.", code="future_recorded_end")
            from timetrace.services.session_service import SessionService

            before = current["work"]
            after = {
                **before,
                "start_time": start.replace(tzinfo=None).isoformat(),
                "end_time": end.replace(tzinfo=None).isoformat(),
                "duration_seconds": int((end - start).total_seconds()),
                "notes": remote["notes"],
                "revision": row.revision + 1,
            }
            SessionService(self.db).stage_work_corrections(
                [{"before": before, "rows": [after]}],
                accepted_publication_id=link.id,
            )
            if any(current["local"][k] != remote[k] for k in ("start_time", "end_time")):
                self.db.add(
                    WorkCorrection(
                        operation_id="google-work:" + preview.id,
                        source_identity="/recorded-work/" + row.id,
                        source_work_id=row.id,
                        source_revision=before["revision"],
                        before_json=json.dumps(before),
                        results_json=json.dumps(
                            [
                                {
                                    "work_id": row.id,
                                    "segment_id": row.timer_segment_id,
                                    "rating_source_work_id": row.id,
                                    "start_time": remote["start_time"],
                                    "end_time": remote["end_time"],
                                }
                            ]
                        ),
                        cutoff=self.google.clock().isoformat(),
                        action="google_sync_edit",
                    )
                )
            link.local_title = remote["title"]
            link.next_attempt = None
            fields = {
                k: v
                for k, v in remote.items()
                if v != current["google"][k] and (current["action"] != "edit" or k in current["changes"])
            }
            if current["action"] != "edit":
                shared = {k: v for k, v in remote.items() if v == current["google"][k]}
                link.baseline_json = json.dumps({**current["baseline"], **shared})
            link.mutation_json = json.dumps({"fields": fields, "before": current["google"]}) if fields else None
            link.state = "pending_update" if fields else "saved" if remote == current["google"] else "review"
            preview.consumed = True
            result = {"publication_id": link.id, "work_id": row.id, "state": link.state, "revision": row.revision}
            preview.snapshot_json = json.dumps({**snapshot, "result": result})
            self.db.commit()
            return result

    @staticmethod
    def patch_fields(fields):
        names = {"title": "summary", "notes": "description", "start_time": "start", "end_time": "end"}
        return {names[k]: {"dateTime": v} if k in ("start_time", "end_time") else v for k, v in fields.items()}

    def send(self, link, source):
        from timetrace.services.google_calendar_provider import WRITE_SCOPE

        _, credentials = self.google._authorized()
        if WRITE_SCOPE not in credentials["scopes"]:
            raise GoogleCalendarError("Write consent unavailable.", code="google_write_consent")
        if source.stale:
            raise GoogleCalendarError("Destination access is stale.", code="google_access")
        calendars = self.google.provider.calendars(credentials["access_token"])
        if not any(
            c.get("id") == source.calendar_id and c.get("accessRole") == "owner" and not c.get("deleted")
            for c in calendars
        ):
            raise GoogleCalendarError("Destination ownership unavailable.", code="google_access")
        mutation = json.loads(link.mutation_json)
        event = self.google.provider.get_event(credentials["access_token"], source.calendar_id, link.event_id)
        if event and event.get("id") != link.event_id:
            raise GoogleCalendarError("Event identity changed.", code="google_identity_conflict")
        actual = self.material(event)
        if actual is None:
            link.state = "deleted" if mutation.get("action") == "delete" else "removed"
            link.mutation_json, link.remote_json = None, "null"
            return
        if mutation.get("action") in ("delete", "remove"):
            # Deletion consent is bound to the exact observed provider version, not just time/title.
            if actual != mutation["before"] or event.get("etag") != mutation["etag"]:
                link.state, link.remote_json, link.etag = "review", json.dumps(actual), event.get("etag")
                link.error_code = "google_delete_changed"
                return
            if not event.get("etag"):
                raise GoogleCalendarError("Event version unavailable.", code="google_response")
            link.state = "uncertain_" + mutation["action"]
            self.db.commit()
            self.google.provider.delete_event(
                credentials["access_token"], source.calendar_id, link.event_id, event["etag"]
            )
            link.state = "deleted" if mutation["action"] == "delete" else "removed"
            link.mutation_json, link.remote_json, link.error_code = None, "null", None
            return
        fields = mutation["fields"]
        if actual.get("unsupported") or any(actual[k] not in (v, mutation["before"][k]) for k, v in fields.items()):
            link.state, link.remote_json, link.etag = "review", json.dumps(actual), event.get("etag")
            link.mutation_json = None
            return
        if any(actual[k] != v for k, v in fields.items()):
            if not event.get("etag"):
                raise GoogleCalendarError("Event version unavailable.", code="google_response")
            link.state = "uncertain_update"
            self.db.commit()  # Outcome reconciliation survives loss of the PATCH acknowledgment.
            event = self.google.provider.patch_event(
                credentials["access_token"],
                source.calendar_id,
                link.event_id,
                self.patch_fields(fields),
                event["etag"],
            )
            actual = self.material(event)
            if (
                event.get("id") != link.event_id
                or not actual
                or actual.get("unsupported")
                or any(actual[k] != v for k, v in fields.items())
            ):
                raise GoogleCalendarError("Event update needs reconciliation.", code="google_event_changed")
        baseline = json.loads(link.baseline_json)
        baseline.update(fields)
        link.baseline_json, link.remote_json, link.etag = json.dumps(baseline), json.dumps(actual), event.get("etag")
        link.state = "saved" if actual == self.local(link) else "review"
        link.mutation_json, link.error_code = None, None
