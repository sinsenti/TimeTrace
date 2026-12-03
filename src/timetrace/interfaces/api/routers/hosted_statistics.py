"""Hosted-only complete structured exports and read-only evidence; no raw SQL route."""

from fastapi import APIRouter, Depends
from sqlmodel import Session

from timetrace.db.session import get_session
from timetrace.interfaces.api.schemas import (
    AnalyticsQueryRequest,
    StatisticsInspectionRequest,
    StatisticsInspectionResponse,
    StructuredQueryExport,
)
from timetrace.services import HostedStatisticsInspectionService, QueryService

router = APIRouter()


@router.post("/analytics/query/export", response_model=StructuredQueryExport)
def export_structured_query(request: AnalyticsQueryRequest, db: Session = Depends(get_session)):
    return QueryService(db).export(request.query, request)


@router.post("/analytics/inspection", response_model=StatisticsInspectionResponse)
def read_statistics_inspection(request: StatisticsInspectionRequest, db: Session = Depends(get_session)):
    return HostedStatisticsInspectionService(db).read(request)
