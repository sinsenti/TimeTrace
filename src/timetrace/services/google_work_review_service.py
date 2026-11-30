"""Destination-bound Google work proposals. Only explicit, fresh approval stages native work."""

import hashlib
import json
from datetime import UTC, datetime, timedelta

from sqlmodel import or_, select

from timetrace.core.exceptions import ConflictError, EntityNotFoundError, GoogleCalendarError, ValidationError
from timetrace.db.models import (
    GoogleCalendarDestination,
    GoogleCalendarSource,
    GooglePlanPublication,
    GoogleWorkProposal,
    GoogleWorkPublication,
    GoogleWorkReview,
    MutationOperation,
    generate_uuid7,
)
from timetrace.db.models import Session as Work
from timetrace.db.session import lock_sqlite_writer
from timetrace.interfaces.api.schemas import RecordedWorkCreate
from timetrace.services.multiple_timer_service import MultipleTimerService
from timetrace.services.session_service import SessionService


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


class GoogleWorkReviewService:
    def __init__(self, google):
        self.google, self.db = google, google.db

    def destination(self):
        connection, _ = self.google._connected()
        return self.db.exec(
            select(GoogleCalendarDestination)
            .join(GoogleCalendarSource)
            .where(
                GoogleCalendarDestination.role == "recorded_work",
                GoogleCalendarDestination.enabled == True,  # noqa: E712
                GoogleCalendarSource.account_id == connection.account_id,
            )
        ).first()

    def review(self, destination):
        state = self.db.get(GoogleWorkReview, destination.id)
        if state is None:
            # Existing #100 destinations did not authorize a backlog either.
            state = GoogleWorkReview(destination_id=destination.id, started_at=self.google.clock().replace(tzinfo=None))
            self.db.add(state)
            self.db.commit()
        return state

    def set_start(self, start):
        if start.tzinfo is None:
            raise ValidationError("Earlier start requires a timezone offset.")
        start = start.astimezone(UTC).replace(tzinfo=None)
        destination = self.destination()
        if not destination:
            raise ConflictError("Enable a Recorded Work destination first.", code="google_destination")
        state = self.review(destination)
        if start > state.started_at:
            raise ValidationError("Choose an earlier start, not a later cutoff.")
        lock_sqlite_writer(self.db)
        state.earlier_start, state.sync_token, state.next_attempt = start, None, None
        self.db.commit()
        return {"start_time": start.isoformat() + "Z"}

    def material(self, item):
        if item is None or item.get("status") == "cancelled":
            return None
        if item.get("extendedProperties", {}).get("private", {}).get("timetracePublication"):
            return None
        recurring = bool(item.get("recurrence") or item.get("recurringEventId"))
        values = self.google._event_values({k: v for k, v in item.items() if k != "recurrence"})
        if values is None or values["start_time"] is None:
            return None
        return {
            "title": values["title"],
            "recurring": recurring,
            "notes": values["description"] or "",
            "start_time": values["start_time"].isoformat() + "Z",
            "end_time": values["end_time"].isoformat() + "Z",
        }

    def apply(self, destination, state, item, batch):
        if not isinstance(item, dict):
            raise GoogleCalendarError("Invalid work event.", code="google_response")
        event_id = item.get("id")
        if not isinstance(event_id, str) or not event_id:
            raise GoogleCalendarError("Invalid work event identity.", code="google_response")
        proposal = self.db.exec(
            select(GoogleWorkProposal).where(
                GoogleWorkProposal.source_id == destination.source_id, GoogleWorkProposal.event_id == event_id
            )
        ).first()
        if proposal and (proposal.recorded_work_id or proposal.destination_id != destination.id):
            return  # Accepted history and previous authorization generations are never replayed.
        material = self.material(item)
        if material is None:
            if proposal:
                proposal.deleted = True
            return
        if any(
            self.db.exec(
                select(model)
                .join(GoogleCalendarDestination)
                .where(GoogleCalendarDestination.source_id == destination.source_id, model.event_id == event_id)
            ).first()
            for model in (GooglePlanPublication, GoogleWorkPublication)
        ):
            if proposal:
                proposal.deleted = True
            return
        encoded = json.dumps(material, sort_keys=True)
        if proposal is None:
            try:
                created = datetime.fromisoformat(item["created"])
                if created.tzinfo is None:
                    raise ValueError
                created = created.astimezone(UTC).replace(tzinfo=None)
            except KeyError, ValueError, TypeError:
                # Google supplies created for ordinary events. Without it, no proof this
                # belongs to the post-connection cohort; explicit earlier-start can admit it.
                created = datetime.min
            start = datetime.fromisoformat(material["start_time"]).replace(tzinfo=None)
            ignored = (
                state.last_success is None
                and created < state.started_at
                and (state.earlier_start is None or start < state.earlier_start)
            )
            proposal = GoogleWorkProposal(
                source_id=destination.source_id,
                event_id=event_id,
                destination_id=destination.id,
                batch_id=batch,
                material_json=encoded,
                etag=item.get("etag"),
                state="ignored" if ignored else "pending",
            )
            self.db.add(proposal)
        else:
            start = datetime.fromisoformat(material["start_time"]).replace(tzinfo=None)
            if proposal.state == "ignored":
                if state.earlier_start is not None and start >= state.earlier_start:
                    proposal.state, proposal.batch_id = "pending", batch
            elif proposal.material_json != encoded:
                proposal.state, proposal.batch_id = "pending", batch
            proposal.material_json, proposal.etag, proposal.deleted = encoded, item.get("etag"), False

    def sync(self, *, automatic=False, startup=False):
        destination = self.destination()
        if not destination:
            return None
        state = self.review(destination)
        now = self.google.clock().replace(tzinfo=None)
        if state.next_attempt and state.next_attempt > now and (automatic and not startup or state.failure_count):
            return self.status(state)
        source = self.db.get(GoogleCalendarSource, destination.source_id)
        try:
            _, credentials = self.google._authorized()
            full = not state.sync_token
            try:
                items, token = self.google.provider.work_event_changes(
                    credentials["access_token"], source.calendar_id, state.sync_token
                )
            except GoogleCalendarError as exc:
                if exc.code != "google_cursor_expired":
                    raise
                full = True
                items, token = self.google.provider.work_event_changes(credentials["access_token"], source.calendar_id)
            lock_sqlite_writer(self.db)
            batch = generate_uuid7()
            for item in items:
                self.apply(destination, state, item, batch)
            if full:
                seen = {item["id"] for item in items}
                for proposal in self.db.exec(
                    select(GoogleWorkProposal).where(GoogleWorkProposal.source_id == source.id)
                ):
                    if proposal.event_id not in seen and not proposal.recorded_work_id:
                        proposal.deleted = True
            state.sync_token, state.last_success = token, now
            state.failure_count, state.error_code = 0, None
            state.next_attempt = now + timedelta(minutes=5)
            self.db.commit()
        except GoogleCalendarError as exc:
            self.db.rollback()
            state.failure_count += 1
            state.error_code = exc.code
            state.next_attempt = now + timedelta(seconds=min(3600, 60 * 2 ** min(state.failure_count - 1, 6)))
            self.db.add(state)
            self.db.commit()
        return self.status(state)

    @staticmethod
    def status(state):
        from timetrace.services.google_calendar_service import public_time

        return {
            "destination_id": state.destination_id,
            "last_success": public_time(state.last_success),
            "error_code": state.error_code,
            "next_attempt": public_time(state.next_attempt),
            "recovery": "retry" if state.error_code else None,
        }

    def batches(self):
        destination = self.destination()
        if not destination:
            return {"batches": [], "status": None}
        state = self.db.get(GoogleWorkReview, destination.id)
        batches = {}
        for proposal in self.db.exec(
            select(GoogleWorkProposal)
            .where(
                GoogleWorkProposal.destination_id == destination.id,
                GoogleWorkProposal.state != "ignored",
                GoogleWorkProposal.deleted == False,  # noqa: E712
            )
            .order_by(GoogleWorkProposal.id)
        ):
            batches.setdefault(proposal.batch_id, []).append(
                {
                    "id": proposal.id,
                    "event_id": proposal.event_id,
                    "state": proposal.state,
                    "recorded_work_id": proposal.recorded_work_id,
                    **json.loads(proposal.material_json),
                }
            )
        return {
            "batches": [{"id": identity, "proposals": proposals} for identity, proposals in batches.items()],
            "status": self.status(state) if state else None,
        }

    def proposal(self, identity):
        destination = self.destination()
        proposal = self.db.get(GoogleWorkProposal, identity)
        if (
            not destination
            or not proposal
            or proposal.destination_id != destination.id
            or proposal.state == "ignored"
            or proposal.deleted
        ):
            raise EntityNotFoundError("Google work proposal", identity)
        return proposal

    def context(self, proposal, timer_state, decision=None):
        decision = decision or {"action": "new", "reuse_work_id": None, "link_choice": None}
        if decision["action"] != "reuse" and (decision["reuse_work_id"] or decision["link_choice"]):
            raise ValidationError("Reuse options require explicit reuse.")
        selected = self.db.get(Work, decision["reuse_work_id"]) if decision["reuse_work_id"] else None
        if decision["action"] == "reuse" and (selected is None or selected.kind != "recorded_work"):
            raise ValidationError("Choose an explicit native recorded interval to reuse.")
        publication = (
            self.db.exec(select(GoogleWorkPublication).where(GoogleWorkPublication.work_id == selected.id)).first()
            if selected
            else None
        )
        material = json.loads(proposal.material_json)
        start, end = (datetime.fromisoformat(material[k]).replace(tzinfo=None) for k in ("start_time", "end_time"))
        blocked = []
        connection, _ = self.google._connected()
        state = self.db.get(GoogleWorkReview, proposal.destination_id)
        source = self.db.get(GoogleCalendarSource, proposal.source_id)
        if connection.paused or source.stale or state.error_code:
            blocked.append("google_unavailable")
        if publication and publication.destination_id != proposal.destination_id:
            blocked.append("google_link_destination_mismatch")
        if publication and publication.state != "canceled":
            if publication.state != "saved":
                blocked.append("google_outcome_reconciliation_required")
            if decision["link_choice"] is None:
                blocked.append("google_link_choice_required")
        elif decision["link_choice"]:
            raise ValidationError("A link choice requires an existing Google copy.")
        if proposal.state != "pending":
            blocked.append("proposal_already_reviewed")
        if material["recurring"]:
            blocked.append("recurring_work_unsupported")
        if self.db.exec(
            select(GoogleWorkPublication).where(GoogleWorkPublication.event_id == proposal.event_id)
        ).first():
            blocked.append("google_event_already_linked")
        if end > self.google.clock().replace(tzinfo=None) or end > datetime.now(UTC).replace(tzinfo=None):
            blocked.append("work_not_ended")
        work = self.db.exec(
            select(Work)
            .where(Work.start_time < end, or_(Work.end_time > start, Work.end_time.is_(None)))
            .order_by(Work.id)
        ).all()
        if work:
            blocked.append("existing_work_overlap")
        others = []
        for other in self.db.exec(
            select(GoogleWorkProposal).where(
                GoogleWorkProposal.destination_id == proposal.destination_id,
                GoogleWorkProposal.state == "pending",
                GoogleWorkProposal.deleted == False,  # noqa: E712
                GoogleWorkProposal.id != proposal.id,
            )
        ):
            value = json.loads(other.material_json)
            if (
                datetime.fromisoformat(value["start_time"]).replace(tzinfo=None) < end
                and datetime.fromisoformat(value["end_time"]).replace(tzinfo=None) > start
            ):
                others.append(other)
        if others:
            blocked.append("proposal_overlap")
        unfinished = []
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
                intervals += [(g["onset"], g.get("return_at")) for g in timer["idle_gaps"] if g.get("decision") is None]
                if timer.get("running_start"):
                    intervals.append((timer["running_start"], None))
                if (
                    selected
                    and (
                        timer["id"] == selected.timer_id
                        or (
                            selected.scheduled_session_id
                            and timer.get("scheduled_session_id") == selected.scheduled_session_id
                        )
                    )
                ) or any(
                    datetime.fromisoformat(a).replace(tzinfo=None) < end
                    and (b is None or datetime.fromisoformat(b).replace(tzinfo=None) > start)
                    for a, b in intervals
                ):
                    unfinished.append({"id": timer["id"], "state": timer["state"], "intervals": intervals})
            if unfinished:
                blocked.append("unfinished_timer_overlap")
        if decision["action"] in ("distinct_activity", "reuse"):
            blocked = [code for code in blocked if code not in ("existing_work_overlap", "proposal_overlap")]
        token = digest(
            {
                "proposal": proposal.model_dump(),
                "work": [r.model_dump() for r in work],
                "others": sorted((r.model_dump() for r in others), key=lambda r: r["id"]),
                "decision": decision,
                "selected_work": selected.model_dump() if selected else None,
                "publication": publication.model_dump() if publication else None,
                "timers": timer_state,
                "blocked": blocked,
            }
        )
        return {
            "preview_token": token,
            "proposal": material,
            "duration_seconds": int((end - start).total_seconds()),
            "blocked": blocked,
            "existing_work_ids": [r.id for r in work],
            "existing_work": [
                {
                    "id": r.id,
                    "kind": r.kind,
                    "revision": r.revision,
                    "task_id": r.task_id,
                    "scheduled_session_id": r.scheduled_session_id,
                    "start_time": r.start_time.isoformat() + "Z",
                    "end_time": r.end_time.isoformat() + "Z" if r.end_time else None,
                    "notes": r.notes,
                    "correction_resource": "/recorded-work/" + r.id,
                }
                for r in work
            ],
            "overlapping_proposal_ids": [r.id for r in others],
            "overlapping_proposals": [{"id": r.id, **json.loads(r.material_json)} for r in others],
            "unfinished_timers": unfinished,
            "decision": decision,
            "existing_publication": {
                "id": publication.id,
                "event_id": publication.event_id,
                "destination_id": publication.destination_id,
                "state": publication.state,
            }
            if publication
            else None,
            "reused_work": SessionService(self.db).get_recorded_work(selected.id).model_dump(mode="json")
            if selected
            else None,
        }

    def preview(self, identity, decision=None):
        timers = MultipleTimerService(self.db)
        with timers.recording_review_state() as state:
            lock_sqlite_writer(self.db)
            result = self.context(self.proposal(identity), state, decision)
            self.db.rollback()
            return result

    def decide(self, identity, token, *, approve, decision=None):
        decision = decision or {"action": "new", "reuse_work_id": None, "link_choice": None}
        approval_token = digest({"preview_token": token, "decision": decision})
        proposal = self.proposal(identity)
        if (
            approve
            and proposal.recorded_work_id
            and (
                proposal.approved_token == approval_token
                or (
                    proposal.approved_token == token
                    and decision == {"action": "new", "reuse_work_id": None, "link_choice": None}
                )
            )
        ):
            return {"recorded_work_id": proposal.recorded_work_id, "proposal_id": proposal.id}
        connection, _ = self.google._connected()
        if connection.paused:
            raise ConflictError("Resume before reviewing Google work.", code="google_paused")
        _, credentials = self.google._authorized()
        source = self.db.get(GoogleCalendarSource, proposal.source_id)
        observed = self.google.provider.get_event(credentials["access_token"], source.calendar_id, proposal.event_id)
        # Fresh provider observation before reserving SQLite; no Google I/O under timer/DB locks.
        changed = (
            self.material(observed) != json.loads(proposal.material_json)
            or (observed or {}).get("etag") != proposal.etag
        )
        if changed:
            destination = self.db.get(GoogleCalendarDestination, proposal.destination_id)
            review = self.review(destination)
            lock_sqlite_writer(self.db)
            self.apply(
                destination, review, observed or {"id": proposal.event_id, "status": "cancelled"}, generate_uuid7()
            )
            self.db.commit()
            raise ConflictError("Google proposal changed. Preview again.", code="google_work_preview_stale")
        timers = MultipleTimerService(self.db)
        with timers.recording_review_state() as state:
            lock_sqlite_writer(self.db)
            proposal = self.proposal(identity)
            context = self.context(proposal, state, decision)
            if context["preview_token"] != token:
                raise ConflictError("Work or conflict state changed. Preview again.", code="google_work_preview_stale")
            if approve and context["blocked"]:
                raise ConflictError("Resolve work review blockers first.", code="google_work_blocked")
            if approve:
                if context["decision"]["action"] == "reuse":
                    result = self.db.get(Work, context["decision"]["reuse_work_id"])
                else:
                    result = SessionService(self.db).stage_recorded_work(
                        RecordedWorkCreate(
                            start_time=context["proposal"]["start_time"],
                            end_time=context["proposal"]["end_time"],
                            notes=context["proposal"]["notes"],
                        ),
                        provenance="manual",
                    )
                material = context["proposal"]
                publication = self.db.exec(
                    select(GoogleWorkPublication).where(GoogleWorkPublication.work_id == result.id)
                ).first()
                if publication and context["decision"]["link_choice"] == "use_proposal_copy":
                    # Retain the old source identity as reviewed same activity, not a new candidate.
                    old = self.db.exec(
                        select(GoogleWorkProposal).where(
                            GoogleWorkProposal.source_id == proposal.source_id,
                            GoogleWorkProposal.event_id == publication.event_id,
                        )
                    ).first()
                    if old is None:
                        payload = json.loads(publication.payload_json)
                        old = GoogleWorkProposal(
                            source_id=proposal.source_id,
                            event_id=publication.event_id,
                            destination_id=proposal.destination_id,
                            batch_id=proposal.batch_id,
                            material_json=json.dumps(
                                {
                                    "title": payload.get("summary", "Recorded work"),
                                    "notes": payload.get("description", ""),
                                    "recurring": False,
                                    "start_time": payload["start"]["dateTime"],
                                    "end_time": payload["end"]["dateTime"],
                                }
                            ),
                        )
                    old.recorded_work_id, old.state = result.id, "approved"
                    self.db.add(old)
                if (
                    publication is None
                    or publication.state == "canceled"
                    or context["decision"]["link_choice"] == "use_proposal_copy"
                ):
                    payload = json.dumps(
                        {
                            "id": proposal.event_id,
                            "summary": material["title"],
                            "description": material["notes"],
                            "start": {"dateTime": material["start_time"]},
                            "end": {"dateTime": material["end_time"]},
                        }
                    )
                    if publication is None:
                        publication = GoogleWorkPublication(
                            work_id=result.id,
                            destination_id=proposal.destination_id,
                            event_id=proposal.event_id,
                            payload_json=payload,
                            state="saved",
                            etag=proposal.etag,
                        )
                    else:
                        publication.event_id, publication.payload_json, publication.etag = (
                            proposal.event_id,
                            payload,
                            proposal.etag,
                        )
                        publication.state, publication.error_code, publication.next_attempt = "saved", None, None
                    self.db.add(publication)
                proposal.recorded_work_id, proposal.approved_token, proposal.state = (
                    result.id,
                    approval_token,
                    "approved",
                )
            else:
                if proposal.state != "pending":
                    raise ConflictError("Proposal already reviewed.", code="google_work_preview_stale")
                proposal.state = "declined"
            self.db.commit()
            return {"recorded_work_id": proposal.recorded_work_id, "proposal_id": proposal.id}

    @staticmethod
    def check_selection(identities):
        if len(set(identities)) != len(identities):
            raise ValidationError("Select each proposal only once.")

    def batch_preview(self, identities):
        self.check_selection(identities)
        timers = MultipleTimerService(self.db)
        with timers.recording_review_state() as state:
            lock_sqlite_writer(self.db)
            items = [
                {"proposal_id": identity, **self.context(self.proposal(identity), state)} for identity in identities
            ]
            self.db.rollback()
        return {
            "items": items,
            "duration_seconds": sum(item["duration_seconds"] for item in items),
            "eligible_duration_seconds": sum(item["duration_seconds"] for item in items if not item["blocked"]),
        }

    def batch_approve(self, items):
        self.check_selection([item["proposal_id"] for item in items])
        results = []
        for item in items:
            identity = item["proposal_id"]
            try:
                result = self.decide(identity, item["preview_token"], approve=True)
                results.append({**result, "status": "approved"})
            except ConflictError as exc:
                self.db.rollback()
                results.append(
                    {
                        "proposal_id": identity,
                        "status": "stale" if exc.code == "google_work_preview_stale" else "conflicting",
                        "code": exc.code,
                    }
                )
            except EntityNotFoundError:
                self.db.rollback()
                results.append({"proposal_id": identity, "status": "not_found"})
            except GoogleCalendarError as exc:
                self.db.rollback()
                results.append({"proposal_id": identity, "status": "unavailable", "code": exc.code})
        return {"items": results}
