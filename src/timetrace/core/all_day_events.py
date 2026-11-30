"""Calendar-date recurrence for local informational events."""

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class EventModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Repeat(EventModel):
    frequency: Literal["daily", "weekly", "monthly", "yearly"]
    until: date | None = None
    count: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def one_end(self):
        if self.until is not None and self.count is not None:
            raise ValueError("Choose only one repeat end.")
        return self


class EventFields(EventModel):
    title: str = Field(min_length=1)
    notes: str = ""
    start_date: date
    end_date: date

    @model_validator(mode="after")
    def valid_range(self):
        if self.end_date <= self.start_date:
            raise ValueError("The end must be after the start.")
        return self

    @property
    def days(self) -> int:
        return (self.end_date - self.start_date).days


class EventInput(EventFields):
    repeat: Repeat | None = None

    @model_validator(mode="after")
    def valid_until(self):
        if self.repeat and self.repeat.until and self.repeat.until < self.start_date:
            raise ValueError("The repeat end cannot precede the first date.")
        return self


class EventOccurrence(EventFields):
    id: str
    recurring: bool
    first: bool
    revision: int
    # A moved occurrence can be displayed later than its rule's until date.
    repeat: Repeat | None = None


def shift(day: date, days: int) -> date:
    return date.fromordinal(max(1, min(date.max.toordinal(), day.toordinal() + days)))


def period(anchor: date, day: date, frequency: str) -> int:
    if frequency == "monthly":
        return (day.year - anchor.year) * 12 + day.month - anchor.month
    if frequency == "yearly":
        return day.year - anchor.year
    return (day - anchor).days // (7 if frequency == "weekly" else 1)


def period_start(anchor: date, index: int, frequency: str) -> date | None:
    try:
        if frequency == "monthly":
            year, month = divmod(anchor.year * 12 + anchor.month - 1 + index, 12)
            return date(year, month + 1, anchor.day)
        if frequency == "yearly":
            return anchor.replace(year=anchor.year + index)
        return date.fromordinal(anchor.toordinal() + index * (7 if frequency == "weekly" else 1))
    except ValueError, OverflowError:
        return None


class Segment(EventModel):
    base: EventInput
    cutoff: date | None = None  # Split/delete boundary, exclusive, keeps the original cadence.
    overrides: dict[date, dict[str, str]] = Field(default_factory=dict)
    skips: set[date] = Field(default_factory=set)
    detached: dict[date, dict[str, str]] = Field(default_factory=dict)

    @property
    def anchor(self) -> date:
        return self.base.start_date

    @property
    def cadence(self) -> str:
        return self.base.repeat.frequency if self.base.repeat else "daily"

    def count_before(self, index: int) -> int:
        if self.cadence in ("daily", "weekly"):
            return index
        return sum(period_start(self.anchor, i, self.cadence) is not None for i in range(index))

    def slots(self, start: date, end: date):
        """Generate only periods overlapping the query's half-open start-date range."""
        if self.cutoff:
            end = min(end, self.cutoff)
        if self.base.repeat and self.base.repeat.until:
            end = min(end, shift(self.base.repeat.until, 1))
        if end <= start or end <= self.anchor:
            return
        if not self.base.repeat:
            if start <= self.anchor < end:
                yield self.anchor
            return
        index = max(0, period(self.anchor, start, self.cadence))
        limit = period(self.anchor, shift(end, -1), self.cadence)
        count = self.base.repeat.count
        found = self.count_before(index) if count is not None else 0
        for i in range(index, limit + 1):
            if count is not None and found >= count:
                break
            slot = period_start(self.anchor, i, self.cadence)
            if slot is not None:
                found += 1
                if start <= slot < end:
                    yield slot

    def contains(self, slot: date) -> bool:
        return any(self.slots(slot, shift(slot, 1)))

    def fields(self, slot: date, detached: bool = False) -> EventFields:
        patch = (self.detached if detached else self.overrides).get(slot, {})
        start = date.fromisoformat(patch["start_date"]) if "start_date" in patch else slot
        return EventFields(
            title=patch.get("title", self.base.title),
            notes=patch.get("notes", self.base.notes),
            start_date=start,
            end_date=shift(start, int(patch.get("days", self.base.days))),
        )

    def before(self, boundary: date) -> Segment:
        return self.model_copy(
            update={
                "cutoff": min(self.cutoff or boundary, boundary),
                "overrides": {slot: patch for slot, patch in self.overrides.items() if slot < boundary},
                "skips": {slot for slot in self.skips if slot < boundary},
                "detached": {slot: patch for slot, patch in self.detached.items() if slot < boundary},
            }
        )

    def tail_at(self, boundary: date) -> EventInput:
        repeat = self.base.repeat
        if repeat and repeat.count is not None:
            consumed = self.count_before(max(0, period(self.anchor, boundary, self.cadence)))
            repeat = repeat.model_copy(update={"count": max(1, repeat.count - consumed)})
        return EventInput(
            title=self.base.title,
            notes=self.base.notes,
            start_date=boundary,
            end_date=shift(boundary, self.base.days),
            repeat=repeat,
        )


class EventSeries(EventModel):
    segments: list[Segment]

    def bounds(self) -> tuple[date, date | None]:
        starts, ends = [], []
        unbounded = False
        for segment in self.segments:
            starts.append(segment.anchor)
            if segment.cutoff is not None:
                ends.append(shift(segment.cutoff, segment.base.days))
            elif segment.base.repeat is None:
                ends.append(segment.base.end_date)
            elif segment.base.repeat.until:
                ends.append(shift(segment.base.repeat.until, segment.base.days))
            else:
                unbounded = True  # A count is enforced on projection; this is only an index envelope.
            for detached, patches in ((False, segment.overrides), (True, segment.detached)):
                for slot in patches:
                    event = segment.fields(slot, detached)
                    starts.append(event.start_date)
                    ends.append(event.end_date)
        return min(starts), None if unbounded else max(ends)
