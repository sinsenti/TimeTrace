"""Privacy-safe presentation receipts, independent from sync consent and domain decisions."""

import hashlib
import json
from datetime import UTC, timedelta

from sqlmodel import select

from timetrace.core.exceptions import ConflictError, EntityNotFoundError
from timetrace.db.models import (
    GoogleCalendarAction,
    GoogleCalendarDestination,
    GoogleWorkProposal,
    GoogleWorkReview,
)
from timetrace.db.session import lock_sqlite_writer
from timetrace.services.google_calendar_service import public_time


class GoogleCalendarActionService:
    def __init__(self, google):
        self.google, self.db = google, google.db

    def refresh(self):
        connection = self.google._connection()
        if not connection or not connection.account_id or not connection.credentials_encrypted:
            return []
        lock_sqlite_writer(self.db)
        now = self.google.clock().astimezone(UTC).replace(tzinfo=None)
        sources = {s.id: s for s in self.google._sources(connection.account_id)}
        destinations = {d.id: d for d in self.db.exec(select(GoogleCalendarDestination)) if d.source_id in sources}
        candidates = {}

        def add(key, target_id, kind, state, revision, destination_id=None, item_count=1):
            candidates[key] = {
                "target_id": target_id,
                "kind": kind,
                "state": state,
                "revision": hashlib.sha256(json.dumps(revision, sort_keys=True, default=str).encode()).hexdigest(),
                "destination_id": destination_id,
                "item_count": item_count,
            }

        for source in sources.values():
            if source.stale or source.error_code:
                add(
                    f"source:{source.id}",
                    source.id,
                    "source",
                    "stale" if source.stale else "failure",
                    [source.stale, source.error_code],
                )
        for destination in destinations.values():
            review = self.db.get(GoogleWorkReview, destination.id)
            error = destination.error_code or (review.error_code if review else None)
            if error:
                add(f"destination:{destination.id}", destination.id, "destination", "failure", error, destination.id)
        for link in self.google.publication().publications():
            if link["state"] in ("saved", "removed", "deleted", "canceled", "detached") and not link.get(
                "review_required"
            ):
                continue
            destination = destinations[link["destination_id"]]
            source = sources[destination.source_id]
            state = (
                "stale"
                if source.stale or not destination.enabled
                else "review"
                if link.get("review_required") or link["state"] in ("review", "conflict")
                else "failure"
                if link["error_code"]
                else "pending"
            )
            add(
                f"publication:{link['id']}",
                link["id"],
                "publication",
                state,
                [
                    link["state"],
                    link["error_code"],
                    link.get("etag"),
                    link.get("review_required"),
                    source.stale,
                    destination.enabled,
                ],
                destination.id,
            )
        batches = {}
        for proposal in self.db.exec(
            select(GoogleWorkProposal)
            .where(
                GoogleWorkProposal.destination_id.in_(destinations),
                GoogleWorkProposal.deleted == False,  # noqa: E712
                GoogleWorkProposal.state == "pending",
            )
            .order_by(GoogleWorkProposal.id)
        ):
            batches.setdefault((proposal.destination_id, proposal.batch_id), []).append(proposal)
        for (destination_id, batch_id), proposals in batches.items():
            destination = destinations[destination_id]
            state = "review" if destination.enabled and not sources[destination.source_id].stale else "stale"
            add(
                f"batch:{batch_id}",
                batch_id,
                "work_batch",
                state,
                [[(p.id, p.material_json) for p in proposals], state],
                destination_id,
                len(proposals),
            )

        rows = list(
            self.db.exec(
                select(GoogleCalendarAction)
                .where(GoogleCalendarAction.account_id == connection.account_id)
                .order_by(GoogleCalendarAction.id)
            )
        )
        existing = {row.action_key: row for row in rows}
        for key, candidate in candidates.items():
            row = existing.get(key)
            if row is None:
                row = GoogleCalendarAction(account_id=connection.account_id, action_key=key, **candidate)
                self.db.add(row)
                rows.append(row)
            elif row.revision != candidate["revision"] or row.resolved_at is not None:
                for field, value in candidate.items():
                    setattr(row, field, value)
                row.dismissed = False
                row.resolved_at = None
        for row in rows:
            if row.action_key not in candidates and row.resolved_at is None:
                row.state, row.resolved_at = "resolved", now
                row.revision = hashlib.sha256((row.revision + ":resolved").encode()).hexdigest()
        self.db.commit()
        return [row for row in rows if row.resolved_at is None or row.resolved_at >= now - timedelta(days=30)]

    def groups(self):
        groups = {}
        for row in self.refresh():
            groups.setdefault(row.state, []).append(
                {
                    "id": row.id,
                    "kind": row.kind,
                    "target_id": row.target_id,
                    "destination_id": row.destination_id,
                    "item_count": row.item_count,
                    "state": row.state,
                    "revision": row.revision,
                    "dismissed": row.dismissed,
                    "resolved_at": public_time(row.resolved_at),
                    "summary": {
                        "review": "Google Calendar review required",
                        "stale": "Google Calendar access or destination changed",
                        "failure": "Google Calendar sync needs attention",
                        "pending": "Google Calendar write waiting",
                        "resolved": "Google Calendar action resolved",
                    }[row.state],
                }
            )
        return {
            "groups": [
                {"state": state, "count": len(items), "items": items} for state, items in sorted(groups.items())
            ],
            "unresolved_count": sum(len(items) for state, items in groups.items() if state != "resolved"),
        }

    def dismiss(self, identity, revision):
        rows = self.refresh()
        row = next((row for row in rows if row.id == identity), None)
        if row is None:
            raise EntityNotFoundError("Google calendar action", identity)
        lock_sqlite_writer(self.db)
        if row.revision != revision:
            raise ConflictError("Action changed. Read the current action first.", code="google_action_stale")
        row.dismissed = True
        self.db.commit()
        return {"id": row.id, "dismissed": True}
