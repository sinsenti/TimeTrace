from datetime import date
from hashlib import sha256
from itertools import islice

from pydantic import ValidationError as ModelValidationError
from sqlalchemy import delete, or_, update
from sqlmodel import Session, select

from timetrace.core.all_day_event_changes import ChangeResult, EventChange, plan_change
from timetrace.core.all_day_events import EventInput, EventOccurrence, EventSeries, Segment, shift
from timetrace.core.exceptions import ConflictError, EntityNotFoundError, ValidationError
from timetrace.db.models import LocalAllDayEvent


class AllDayEventService:
    def __init__(self, db: Session):
        self.db = db

    @staticmethod
    def occurrence(
        row: LocalAllDayEvent, segment: Segment, index: int, slot: date, detached=False, multiple=False
    ) -> EventOccurrence:
        first = index == 0 and slot == segment.anchor and not detached
        suffix = ":detached" if detached else ""
        return EventOccurrence(
            id=f"{row.id}:{index}:{slot}{suffix}",
            revision=row.revision,
            recurring=segment.base.repeat is not None or multiple or bool(segment.detached),
            first=first,
            repeat=segment.base.repeat,
            **segment.fields(slot, detached).model_dump(),
        )

    def create(self, event: EventInput) -> EventOccurrence:
        segment = Segment(base=event)
        series = EventSeries(segments=[segment])
        start, end = series.bounds()
        row = LocalAllDayEvent(start_date=start, end_date=end, state=series.model_dump_json())
        self.db.add(row)
        self.db.commit()
        return self.occurrence(row, segment, 0, event.start_date)

    def list(self, start: date, end: date) -> list[EventOccurrence]:
        if end <= start or (end - start).days > 400:
            raise ValidationError("Choose a date range of 1–400 days.")
        rows = self.db.exec(
            select(LocalAllDayEvent).where(
                LocalAllDayEvent.start_date < end,
                or_(LocalAllDayEvent.end_date.is_(None), LocalAllDayEvent.end_date > start),
            )
        )
        events = []
        for row in rows:
            series = EventSeries.model_validate_json(row.state)
            for index, segment in enumerate(series.segments):
                start_window = shift(start, 1 - segment.base.days)
                slots = (set(segment.slots(start_window, end)) - segment.skips) | segment.overrides.keys()
                for detached, candidates in ((False, slots), (True, segment.detached)):
                    for slot in candidates:
                        event = self.occurrence(row, segment, index, slot, detached, len(series.segments) > 1)
                        if event.start_date < end and event.end_date > start:
                            events.append(event)
        return sorted(events, key=lambda event: (event.start_date, event.title.casefold(), event.id))

    def change(self, occurrence_id: str, change: EventChange) -> ChangeResult:
        not_found = EntityNotFoundError("All-day event", occurrence_id)
        try:
            row_id, raw_index, raw_slot, *suffix = occurrence_id.split(":")
            index, slot = int(raw_index), date.fromisoformat(raw_slot)
        except ValueError:
            raise not_found from None
        if index < 0 or suffix not in ([], ["detached"]):
            raise not_found
        row = self.db.get(LocalAllDayEvent, row_id)
        if row is None:
            raise not_found
        if row.revision != change.revision:
            raise ConflictError("This event changed. Reload it before making another change.")
        series = EventSeries.model_validate_json(row.state)
        if index >= len(series.segments):
            raise not_found
        segment = series.segments[index]
        detached = bool(suffix)
        if (
            detached
            and slot not in segment.detached
            or not detached
            and (slot in segment.skips or not segment.contains(slot))
        ):
            raise not_found
        try:
            plan = plan_change(series.segments, index, slot, detached, change)
            updated = EventSeries(segments=plan.segments)
            bounds = updated.bounds() if plan.segments else None
        except ModelValidationError as exc:
            raise ValidationError(exc.errors()[0]["msg"]) from None
        if plan.preview_from is not None:
            payload = change.model_dump_json(exclude_unset=True, exclude={"confirmation"})
            token = sha256(f"{occurrence_id}:{payload}".encode()).hexdigest()
            if change.confirmation != token:
                last_new = max(part.last_slot() or plan.preview_from for part in plan.segments)
                return ChangeResult(
                    confirmation=token,
                    preview_from=plan.preview_from,
                    next_before=_preview_dates(series.segments, plan.preview_from),
                    next_after=_preview_dates(plan.segments, plan.preview_from),
                    removed_later_starts=_preview_dates(series.segments, shift(last_new, 1), include_moves=False),
                    removed_exceptions=plan.removed_exceptions,
                )
        condition = (LocalAllDayEvent.id == row.id, LocalAllDayEvent.revision == change.revision)
        if bounds is None:
            statement = delete(LocalAllDayEvent).where(*condition)
        else:
            statement = (
                update(LocalAllDayEvent)
                .where(*condition)
                .values(
                    start_date=bounds[0],
                    end_date=bounds[1],
                    state=updated.model_dump_json(),
                    revision=change.revision + 1,
                )
            )
        if self.db.execute(statement).rowcount != 1:
            self.db.rollback()
            raise ConflictError("This event changed. Reload it before making another change.")
        self.db.commit()
        return ChangeResult()


def _preview_dates(segments: list[Segment], start: date, *, include_moves: bool = True) -> list[date]:
    """A bounded sample alongside the new repeat settings and all removed one-time edits."""
    dates = set()
    for part in segments:
        slots = (
            slot
            for slot in part.slots(start, date.max)
            if slot not in part.skips
            and (include_moves or slot not in part.overrides or part.overrides[slot].start_date is None)
        )
        dates.update(part.fields(slot).start_date for slot in islice(slots, 8))
    return sorted(dates)[:8]
