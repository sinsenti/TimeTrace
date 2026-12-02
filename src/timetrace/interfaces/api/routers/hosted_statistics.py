"""Hosted-only complete structured exports; raw SQL has no route."""

from fastapi import APIRouter, Depends
from sqlmodel import Session

from timetrace.db.session import get_session
from timetrace.interfaces.api.schemas import AnalyticsQueryRequest, StructuredQueryExport
from timetrace.services import QueryService

router = APIRouter()


@router.post("/analytics/query/export", response_model=StructuredQueryExport)
def export_structured_query(request: AnalyticsQueryRequest, db: Session = Depends(get_session)):
    return QueryService(db).export(request.query, request)
