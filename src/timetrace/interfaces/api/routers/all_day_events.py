from datetime import date

from fastapi import APIRouter, Depends
from sqlmodel import Session

from timetrace.core.all_day_event_changes import ChangeResult, EventChange
from timetrace.core.all_day_events import EventInput, EventOccurrence
from timetrace.db.session import get_session
from timetrace.services import AllDayEventService

router = APIRouter(prefix="/all-day-events", tags=["All-day events"])


@router.get("")
def list_events(start: date, end: date, db: Session = Depends(get_session)) -> list[EventOccurrence]:
    return AllDayEventService(db).list(start, end)


@router.post("", status_code=201)
def create_event(event: EventInput, db: Session = Depends(get_session)) -> EventOccurrence:
    return AllDayEventService(db).create(event)


@router.post("/{occurrence_id}/change")
def change_event(occurrence_id: str, change: EventChange, db: Session = Depends(get_session)) -> ChangeResult:
    return AllDayEventService(db).change(occurrence_id, change)
