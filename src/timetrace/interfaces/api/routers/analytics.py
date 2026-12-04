from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlmodel import Session as DBSession

from timetrace.core.exceptions import ValidationError
from timetrace.core.history_export import HistoryExportRequest
from timetrace.db.session import get_session
from timetrace.interfaces.api.schemas import (
    AnalyticsQueryBatchRequest,
    AnalyticsQueryBatchResponse,
    AnalyticsQueryRequest,
    AnalyticsQueryResponse,
    QueryCapabilitiesResponse,
    SqlQueryResponse,
    SqlSchemaResponse,
    SqlWidgetQuery,
)
from timetrace.services import AnalyticsService, QueryService, SqlQueryService

router = APIRouter(tags=["Analytics & Markdown Agenda"])

# Leave headroom under the hosted 4.5 MB response limit. The envelope includes rows,
# two artifacts, and JSON escaping; the raw artifact byte cap cannot bound it.
_HOSTED_HISTORY_RESPONSE_LIMIT = 4_000_000


@router.post("/api/agenda/history-export/preview")
def preview_history_export(request: HistoryExportRequest, db: DBSession = Depends(get_session)):
    return AnalyticsService(db).preview_history_export(request)


def preview_hosted_history_export(request: HistoryExportRequest, db: DBSession = Depends(get_session)):
    payload = AnalyticsService(db).preview_history_export(request)
    response = JSONResponse(jsonable_encoder(payload))
    if len(response.body) > _HOSTED_HISTORY_RESPONSE_LIMIT:
        raise ValidationError("History export exceeds the hosted response limit; narrow dates or filters.")
    return response


@router.get("/analytics/summary")
def get_analytics_summary(db: DBSession = Depends(get_session)):
    return AnalyticsService(db).get_summary()


@router.post("/analytics/query", response_model=AnalyticsQueryResponse)
def run_analytics_query(request: AnalyticsQueryRequest, db: DBSession = Depends(get_session)):
    return QueryService(db).run(request.query, request)


@router.post("/analytics/query/batch", response_model=AnalyticsQueryBatchResponse)
def run_analytics_query_batch(request: AnalyticsQueryBatchRequest, db: DBSession = Depends(get_session)):
    return QueryService(db).run_batch(request)


@router.get("/analytics/capabilities", response_model=QueryCapabilitiesResponse)
def get_analytics_capabilities(db: DBSession = Depends(get_session)):
    return QueryService(db).capabilities()


@router.post("/analytics/sql", response_model=SqlQueryResponse)
def run_analytics_sql(spec: SqlWidgetQuery, db: DBSession = Depends(get_session)):
    """Run a read-only SQL widget query. Sandbox: see `core/sql_guard.py`.

    Disabled unless `TIMETRACE_SQL_WIDGETS_ENABLED` is set; the service raises
    `ValidationError` (HTTP 400) when it is off.
    """
    return SqlQueryService(db).run(spec)


@router.get("/analytics/sql/schema", response_model=SqlSchemaResponse)
def get_analytics_sql_schema(db: DBSession = Depends(get_session)):
    return SqlQueryService(db).schema_snapshot()


@router.get("/markdown/export", response_class=PlainTextResponse)
def export_markdown(db: DBSession = Depends(get_session)):
    return AnalyticsService(db).export_markdown()


@router.post("/markdown/import", status_code=status.HTTP_201_CREATED)
async def import_markdown(request: Request, db: DBSession = Depends(get_session)):
    body_bytes = await request.body()
    content = body_bytes.decode("utf-8")
    added_count = AnalyticsService(db).import_markdown(content)
    return {"status": "success", "imported_sessions": added_count}


@router.get(
    "/api/agenda/export",
    response_class=Response,
    responses={
        200: {
            "content": {"text/markdown": {"schema": {"type": "string"}}},
            "headers": {"Content-Disposition": {"schema": {"type": "string"}}},
        },
    },
)
def export_agenda_briefing(
    mode: str = Query(
        "sessions",
        description="Export mode: 'sessions', 'tasks_short', 'tasks_full', 'habits', 'all', 'all_date_range'",
    ),
    start_date: str | None = Query(None, description="Optional YYYY-MM-DD start filter"),
    end_date: str | None = Query(None, description="Optional YYYY-MM-DD end filter"),
    db: DBSession = Depends(get_session),
):
    """Exports structured, scannable Markdown briefing logs without decorative icons."""
    content = AnalyticsService(db).export_agenda_briefing(mode=mode, start_date=start_date, end_date=end_date)
    filename = f"timetrace_export_{mode}.md"
    return Response(
        content=content, media_type="text/markdown", headers={"Content-Disposition": f"attachment; filename={filename}"}
    )
