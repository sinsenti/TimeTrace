"""Read-only Calendar accounting for the hosted workspace."""

from datetime import datetime

from fastapi import APIRouter, Depends
from sqlmodel import Session

from timetrace.db.session import get_session
from timetrace.interfaces.api.schemas import CalendarCompatibilityRow
from timetrace.services import SessionService

router = APIRouter(prefix="/calendar", tags=["Hosted Calendar"])


@router.get("/compatibility-rows", response_model=list[CalendarCompatibilityRow])
def calendar_compatibility_rows(start: datetime, end: datetime, db: Session = Depends(get_session)):
    return SessionService(db).calendar_compatibility_rows(start, end)
