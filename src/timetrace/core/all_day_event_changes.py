"""Apply one local all-day event change without touching persistence."""

from dataclasses import dataclass, field
from datetime import date
from typing import Literal

from pydantic import Field, model_validator

from timetrace.core.all_day_events import (
    EventFields,
    EventInput,
    EventModel,
    OccurrenceOverride,
    Repeat,
    Segment,
    period,
    period_start,
    shift,
)
from timetrace.core.exceptions import ValidationError


class EventPatch(EventModel):
    title: str | None = None
    notes: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    repeat: Repeat | None = None

    @model_validator(mode="after")
    def no_null_fields(self):
        if any(getattr(self, name) is None for name in self.model_fields_set - {"repeat"}):
            raise ValueError("Only repeat can be cleared; use empty text for notes.")
        return self


class EventChange(EventModel):
    revision: int = Field(ge=1)
    scope: Literal["this", "following", "all"] = "this"
    action: Literal["edit", "delete"] = "edit"
    fields: EventPatch = Field(default_factory=EventPatch)
    confirmation: str | None = None


class ChangeResult(EventModel):
    confirmation: str | None = None
    preview_from: date | None = None
    next_before: list[date] = Field(default_factory=list)
    next_after: list[date] = Field(default_factory=list)
    removed_later_starts: list[date] = Field(default_factory=list)
    removed_exceptions: list[EventFields] = Field(default_factory=list)


@dataclass
class ChangePlan:
    segments: list[Segment]
    removed_exceptions: list[EventFields] = field(default_factory=list)
    preview_from: date | None = None


def _change_one(segment: Segment, slot: date, detached: bool, change: EventChange, edits: dict):
    overrides = segment.detached if detached else segment.overrides
    if change.action == "delete":
        overrides.pop(slot, None)
        if not detached:
            segment.skips.add(slot)
        return
    if "repeat" in edits:
        raise ValidationError("Change the series to change the repeat pattern.")
    current = segment.fields(slot, detached)
    values = current.model_dump() | edits
    if "start_date" in edits and "end_date" not in edits:
        values["end_date"] = shift(edits["start_date"], current.days)
    updated = EventFields.model_validate(values)
    previous = overrides.get(slot)
    patch = previous.model_dump(exclude_unset=True) if previous else {}
    for key in ("title", "notes", "start_date", "days"):
        if getattr(updated, key) != getattr(current, key):
            patch[key] = getattr(updated, key)
    if patch:
        overrides[slot] = OccurrenceOverride.model_validate(patch)


def _transfer(old: Segment, new: Segment, lower: date, new_boundary: date, truncating: bool) -> list[EventFields]:
    removed = []
    offset = period(old.anchor, lower, old.cadence)
    base_index = period(new.anchor, new_boundary, new.cadence)

    def equivalent(slot: date) -> date | None:
        if old.cadence != new.cadence or not old.base.repeat or not new.base.repeat:
            return slot
        return period_start(new.anchor, base_index + period(old.anchor, slot, old.cadence) - offset, new.cadence)

    for slot in old.skips | old.unmatched_skips:
        if slot < lower:
            continue
        target = slot if slot in old.unmatched_skips else equivalent(slot)
        if target is not None and new.contains(target) and target not in new.overrides:
            new.skips.add(target)
        else:
            new.unmatched_skips.add(slot)
    last = new.last_slot() if truncating else None
    for detached, overrides in ((False, old.overrides), (True, old.detached)):
        for slot, patch in sorted(overrides.items()):
            if slot < lower:
                continue
            target = slot if detached else equivalent(slot)
            if target is not None and new.contains(target) and target not in new.overrides and target not in new.skips:
                new.overrides[target] = patch
            elif truncating and (not new.base.repeat or target is not None and last is not None and target > last):
                removed.append(old.fields(slot, detached))
            elif patch.start_date is not None:
                new.detached[slot] = patch
    return removed


def _change_base(base: EventInput, edits: dict, days: int | None) -> EventInput:
    values = base.model_dump() | edits
    if days is not None:
        values["end_date"] = shift(base.start_date, days)
    return EventInput.model_validate(values)


def _shared_fields_change(
    segments: list[Segment], index: int, slot: date, edits: dict, scope: str, days: int | None
) -> ChangePlan:
    if scope == "all":
        index = 0
        slot = segments[0].anchor
    segment = segments[index]
    boundary = next(segment.slots(slot, date.max), None)
    if scope != "following" or slot <= segment.anchor:
        return ChangePlan(segments[:index] + _updated_bases(segments[index:], edits, days))
    if boundary is None:
        # Only detached occurrences remain in this tail.
        tail = Segment(base=_change_base(segment.base, edits, days), cutoff=segment.anchor)
    else:
        tail = Segment(base=_change_base(segment.tail_at(boundary), edits, days), cutoff=segment.cutoff)
        _transfer(segment, tail, boundary, boundary, False)
    # Detached changes are scoped by original date, even in a gap before the next nominal slot.
    transferred_from = boundary or date.max
    tail.detached.update({key: patch for key, patch in segment.detached.items() if slot <= key < transferred_from})
    tail.unmatched_skips.update(key for key in segment.unmatched_skips if slot <= key < transferred_from)
    return ChangePlan(_prefix(segments, index, slot) + [tail] + _updated_bases(segments[index + 1 :], edits, days))


def _updated_bases(segments: list[Segment], edits: dict, days: int | None) -> list[Segment]:
    return [row.model_copy(update={"base": _change_base(row.base, edits, days)}) for row in segments]


def _prefix(segments: list[Segment], index: int, boundary: date) -> list[Segment]:
    segment = segments[index].before(boundary)
    if boundary <= segment.anchor and not (segment.detached or segment.unmatched_skips):
        return segments[:index]
    return [*segments[:index], segment]


def plan_change(segments: list[Segment], index: int, slot: date, detached: bool, change: EventChange) -> ChangePlan:
    """Change only the selected logical portion of the series."""
    # The caller supplies a request-local aggregate; no persisted data changes until confirmation.
    segment = segments[index]
    recurring = len(segments) > 1 or segment.base.repeat is not None or bool(segment.detached)
    scope = change.scope if recurring else "all"
    if scope == "following" and index == 0 and slot == segment.anchor and not detached and change.action == "edit":
        raise ValidationError("Use All events to edit from the first occurrence.")
    edits = change.fields.model_dump(exclude_unset=True)
    if change.action == "delete":
        if scope == "all":
            return ChangePlan([])
        if scope == "following":
            return ChangePlan(_prefix(segments, index, slot))
    if scope == "this":
        _change_one(segment, slot, detached, change, edits)
        return ChangePlan(segments)
    original = segment.fields(slot, detached)
    if not edits.keys() & {"start_date", "repeat"}:
        end = edits.pop("end_date", None)
        days = (end - original.start_date).days if end else None
        return _shared_fields_change(segments, index, slot, edits, scope, days)

    first = segments[0]
    boundary = first.anchor if scope == "all" else slot
    nominal = (
        (first.base if scope == "all" else segment.tail_at(slot))
        if not detached or scope == "all"
        else (segment.base.model_copy(update={"start_date": slot, "end_date": shift(slot, segment.base.days)}))
    )
    shifted = boundary
    if "start_date" in edits:
        reference = original.start_date if detached or slot in segment.overrides else slot
        shifted = shift(boundary, (edits["start_date"] - reference).days)
    days = nominal.days
    if "end_date" in edits:
        days = (edits["end_date"] - edits.get("start_date", original.start_date)).days
    base = EventInput.model_validate(
        nominal.model_dump()
        | edits
        | {
            "start_date": shifted,
            "end_date": shift(shifted, days),
        }
    )
    updated = Segment(base=base)
    old_repeat, new_repeat = nominal.repeat, base.repeat
    affected = segments if scope == "all" else segments[index:]
    old_counts = [part.slot_count(boundary if i == 0 else part.anchor) for i, part in enumerate(affected)]
    new_count = updated.slot_count(updated.anchor)
    fewer_slots = new_count is not None and (
        None in old_counts or new_count < sum(count for count in old_counts if count is not None)
    )
    ending_repeat = old_repeat is not None and new_repeat is None
    same_pattern = new_repeat is not None and old_repeat is not None and new_repeat.frequency == old_repeat.frequency
    truncating = ending_repeat or (fewer_slots and same_pattern)
    preview_needed = ending_repeat or fewer_slots
    removed = []
    for position, old in enumerate(affected):
        lower = boundary if position == 0 else old.anchor
        equivalent_boundary = shifted if position == 0 else shift(shifted, (old.anchor - boundary).days)
        removed.extend(_transfer(old, updated, lower, equivalent_boundary, truncating))
    prefix = [] if scope == "all" else _prefix(segments, index, boundary)
    return ChangePlan([*prefix, updated], removed, min(boundary, shifted) if preview_needed else None)
