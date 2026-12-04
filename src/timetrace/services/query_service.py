"""Executes structured `AnalyticsQuery` objects: resolves request context (timezone,
first-day-of-week, date range), compiles to SQL via `core/query_compiler.py`, runs it, and
post-processes the raw rows into labelled, gap-filled, sorted, truncated API rows.

This is the only place the `core/query_compiler` output touches the database. Business logic
that belongs to "what does a widget mean", not "how do we turn one into SQL", lives here:
labels, gap-filling, sort tie-breaks (weekday reordering), truncation, and the timezone /
localtime-capability resolution described in the plan (section 6.8).
"""

import time as time_module
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from functools import cache
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from dateutil.relativedelta import relativedelta
from pydantic import PrivateAttr
from sqlmodel import Session, select, text

from timetrace.config import settings
from timetrace.core.exceptions import ValidationError
from timetrace.core.query_compiler import CompiledQuery, QueryContext, compile_query
from timetrace.core.query_registry import SOURCES, recorded_measure_capability
from timetrace.core.query_spec import (
    AnalyticsQuery,
    ComparisonMode,
    ComparisonSpec,
    DateRange,
    Dimension,
    Measure,
    QuerySource,
    RangePreset,
    SortKey,
    TagAttribution,
)
from timetrace.core.recurrence import is_occurrence_id
from timetrace.core.timezones import daemon_timezone_name, reporting_timezone
from timetrace.db.models import Habit, Task
from timetrace.db.session import sqlite_read_snapshot
from timetrace.interfaces.api.schemas import (
    AgendaProjectedPlanRead,
    AnalyticsQueryBatchRequest,
    AnalyticsQueryBatchResponse,
    AnalyticsQueryResponse,
    CapabilityDimension,
    CapabilityFilterField,
    CapabilityMeasure,
    ColumnSpec,
    ComparisonMeta,
    QueryCapabilitiesResponse,
    QueryContextRequest,
    QueryMeta,
    QueryRow,
    ScheduledSessionRead,
    SourceCapabilities,
    StructuredQueryExport,
)

_WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

_ZERO_FILLABLE_MEASURES = {"sum_duration", "session_count", "task_count", "sum_estimated_duration"}

_localtime_supported_cache: bool | None = None

type _DimensionIdentity = tuple[str | int | float | bytes | None, ...]
type _PlanLookup = Callable[[str], ScheduledSessionRead | AgendaProjectedPlanRead]


class _QueryRow(QueryRow):
    # Presentation keys are lossy (NULL and empty text both become ""). Keep the SQL
    # dimension values on each row through sorting/filling, never in public serialization.
    _source_identity: _DimensionIdentity = PrivateAttr(default=())


def _check_localtime_support(db: Session) -> bool:
    global _localtime_supported_cache
    if _localtime_supported_cache is not None:
        return _localtime_supported_cache
    try:
        row = db.exec(text("SELECT datetime('2026-01-01 00:00:00', 'localtime')")).first()
        _localtime_supported_cache = row is not None and row[0] is not None
    except Exception:
        _localtime_supported_cache = False
    return _localtime_supported_cache


def _resolve_timezone(requested: str | None, warnings: list[str]) -> tuple[ZoneInfo, str]:
    daemon_tz_name = daemon_timezone_name()

    if requested and requested == daemon_tz_name:
        try:
            return ZoneInfo(requested), requested
        except Exception:
            pass
    elif requested:
        warnings.append(
            f"Requested timezone '{requested}' does not match the daemon's timezone "
            f"'{daemon_tz_name}'; results use '{daemon_tz_name}' (SQLite's 'localtime' modifier "
            "follows the server process's zone)."
        )

    try:
        return ZoneInfo(daemon_tz_name), daemon_tz_name
    except Exception:
        warnings.append(f"Could not resolve daemon timezone '{daemon_tz_name}'; falling back to UTC.")
        return ZoneInfo("UTC"), "UTC"


@dataclass
class _ResolvedRange:
    start_date: date | None
    end_date: date | None  # inclusive
    start_utc: datetime | None
    end_utc: datetime | None  # exclusive


def _week_start(d: date, first_day_of_week: int) -> date:
    sqlite_weekday = (d.weekday() + 1) % 7
    return d - timedelta(days=(sqlite_weekday - first_day_of_week) % 7)


def _month_start(d: date) -> date:
    return d.replace(day=1)


def _add_month(d: date) -> date:
    if d.month == 12:
        return d.replace(year=d.year + 1, month=1)
    return d.replace(month=d.month + 1)


def _resolve_date_range(
    query: AnalyticsQuery, tz: ZoneInfo, first_day_of_week: int, measurement_at: datetime | None = None
) -> _ResolvedRange:
    today_local = (measurement_at.replace(tzinfo=UTC).astimezone(tz) if measurement_at else datetime.now(tz)).date()
    dr = query.date_range
    preset = dr.preset

    if preset == RangePreset.ALL_TIME:
        start_date, end_date = None, None
    elif preset == RangePreset.TODAY:
        start_date = end_date = today_local
    elif preset == RangePreset.YESTERDAY:
        start_date = end_date = today_local - timedelta(days=1)
    elif preset == RangePreset.LAST_7_DAYS:
        start_date, end_date = today_local - timedelta(days=6), today_local
    elif preset == RangePreset.LAST_14_DAYS:
        start_date, end_date = today_local - timedelta(days=13), today_local
    elif preset == RangePreset.LAST_30_DAYS:
        start_date, end_date = today_local - timedelta(days=29), today_local
    elif preset == RangePreset.THIS_WEEK:
        start_date = _week_start(today_local, first_day_of_week)
        end_date = start_date + timedelta(days=6)
    elif preset == RangePreset.THIS_MONTH:
        start_date = _month_start(today_local)
        end_date = _add_month(start_date) - timedelta(days=1)
    elif preset == RangePreset.CUSTOM:
        if not dr.start_date or not dr.end_date:
            raise ValidationError("date_range.preset=custom requires both start_date and end_date")
        try:
            start_date = date.fromisoformat(dr.start_date)
            end_date = date.fromisoformat(dr.end_date)
        except ValueError as e:
            raise ValidationError("date_range.start_date and end_date must be valid ISO dates") from e
        if end_date < start_date:
            raise ValidationError("date_range.end_date must not be before start_date")
    else:
        raise ValidationError(f"Unknown range preset: {preset}")

    if start_date is None:
        return _ResolvedRange(None, None, None, None)

    start_utc = datetime.combine(start_date, time.min, tz).astimezone(UTC).replace(tzinfo=None)
    end_utc = datetime.combine(end_date + timedelta(days=1), time.min, tz).astimezone(UTC).replace(tzinfo=None)
    return _ResolvedRange(start_date, end_date, start_utc, end_utc)


_CALENDAR_DIMS = (Dimension.DAY, Dimension.WEEK, Dimension.MONTH)

# Measures whose unit is already a percentage or a score: their delta is expressed in
# *points*, and a "percent change of a percent" would be actively misleading, so delta_pct is
# suppressed for these (see `_apply_comparison`).
_POINT_UNITS = ("percent", "score")

_COMPARISON_MODE_LABELS = {
    ComparisonMode.PREVIOUS_PERIOD: "Previous period",
    ComparisonMode.SAME_PERIOD_LAST_YEAR: "Same period last year",
    ComparisonMode.CUSTOM: "Custom range",
}


def _resolve_comparison_range(primary: _ResolvedRange, spec: ComparisonSpec) -> tuple[date, date]:
    """Compute the baseline window as LOCAL dates, given an already-resolved primary window.

    Local dates, never a `timedelta` off the UTC instants: subtracting 14 days from a UTC
    instant lands an hour off wall-clock time whenever a DST transition falls inside the
    shifted window, which would reassign sessions near midnight to the neighbouring bucket.
    The caller converts these dates to UTC through the same
    `datetime.combine(d, time.min, tz)` path `_resolve_date_range` uses.
    """
    if primary.start_date is None or primary.end_date is None:
        raise ValidationError("A comparison baseline requires a bounded date_range (not all_time).")

    if spec.mode == ComparisonMode.PREVIOUS_PERIOD:
        period_days = (primary.end_date - primary.start_date).days + 1
        end = primary.start_date - timedelta(days=1)
        return end - timedelta(days=period_days - 1), end

    if spec.mode == ComparisonMode.SAME_PERIOD_LAST_YEAR:
        # relativedelta handles Feb 29 -> Feb 28 on its own.
        return primary.start_date - relativedelta(years=1), primary.end_date - relativedelta(years=1)

    if spec.mode == ComparisonMode.CUSTOM:
        if not spec.start_date or not spec.end_date:
            raise ValidationError("comparison.mode=custom requires both start_date and end_date")
        try:
            start = date.fromisoformat(spec.start_date)
            end = date.fromisoformat(spec.end_date)
        except ValueError as e:
            raise ValidationError(f"comparison start_date/end_date must be YYYY-MM-DD: {e}") from e
        if end < start:
            raise ValidationError("comparison.end_date must not be before start_date")
        return start, end

    raise ValidationError(f"Unknown comparison mode: {spec.mode}")


def _label_for(dim: Dimension, key: str) -> str:
    try:
        if dim == Dimension.DAY:
            return date.fromisoformat(key).strftime("%b %-d")
        if dim == Dimension.WEEK:
            start = date.fromisoformat(key)
            end = start + timedelta(days=6)
            return f"{start.strftime('%b %-d')} - {end.strftime('%b %-d')}"
        if dim == Dimension.MONTH:
            return date.fromisoformat(key).strftime("%b %Y")
        if dim == Dimension.HOUR_OF_DAY:
            return f"{int(key):02d}:00"
        if dim == Dimension.WEEKDAY:
            return _WEEKDAY_LABELS[int(key)]
    except ValueError, IndexError:
        return key
    return key


def _gap_fill_day_keys(rr: _ResolvedRange) -> list[str]:
    keys = []
    d = rr.start_date
    while d <= rr.end_date:
        keys.append(d.isoformat())
        d += timedelta(days=1)
    return keys


def _gap_fill_week_keys(rr: _ResolvedRange, first_day_of_week: int) -> list[str]:
    keys = []
    d = _week_start(rr.start_date, first_day_of_week)
    last = _week_start(rr.end_date, first_day_of_week)
    while d <= last:
        keys.append(d.isoformat())
        d += timedelta(days=7)
    return keys


def _gap_fill_month_keys(rr: _ResolvedRange) -> list[str]:
    keys = []
    d = _month_start(rr.start_date)
    last = _month_start(rr.end_date)
    while d <= last:
        keys.append(d.isoformat())
        d = _add_month(d)
    return keys


class QueryService:
    def __init__(self, db: Session):
        self.db = db

    def recorded_progress(self, start_date: str, end_date: str, plan_ids: list[str]) -> dict:
        """Folio's bounded read; every metric shares one snapshot and measurement instant."""
        from timetrace.services.session_service import SessionService

        measurement = datetime.now(UTC)
        result = {
            "measurement_at": measurement,
            "cohort": (
                "Whole typed work intervals by local record-start date; legacy and live buffers excluded. "
                "Task credit, elapsed coverage, unassigned interval sums and plan fills are not additive to each other."
            ),
        }
        with sqlite_read_snapshot(self.db) as reader:
            service = QueryService(reader)
            session_service = SessionService(reader)
            get_saved_plan = cache(session_service.get_scheduled_session)

            def get_plan(plan_id: str) -> ScheduledSessionRead | AgendaProjectedPlanRead:
                # Projections also depend on wall-clock liveness; preserve their existing checks.
                if is_occurrence_id(plan_id):
                    return session_service.get_scheduled_session(plan_id)
                return get_saved_plan(plan_id)

            def run(measure, group_by=None, basis=None):
                query = AnalyticsQuery.model_validate(
                    {
                        "source": "recorded_work",
                        "measure": measure,
                        "group_by": group_by or [],
                        "date_range": {"preset": "custom", "start_date": start_date, "end_date": end_date},
                        "plan_ids": plan_ids if basis else [],
                        "plan_basis": basis,
                    }
                )
                return service._run(query, QueryContextRequest(), measurement.replace(tzinfo=None), get_plan=get_plan)

            for measure in ("recorded_task_time", "elapsed_recorded_time", "unassigned_recorded_time"):
                result[measure] = run(measure)
            result["tasks"] = run("recorded_task_time", ["task"])
            if plan_ids:
                for basis in ("original", "current"):
                    result[basis] = {
                        "fill": run("plan_fill", ["plan_id"], basis),
                        "inside": run("inside_scheduled_task_time", basis=basis),
                        "outside": run("outside_scheduled_task_time", basis=basis),
                    }
        return result

    def capabilities(self) -> QueryCapabilitiesResponse:
        sources = []
        for source_spec in SOURCES.values():
            sources.append(
                SourceCapabilities(
                    source=source_spec.source,
                    measures=[
                        CapabilityMeasure(
                            value=m.measure,
                            label=m.label,
                            unit=m.unit,
                            capabilities=recorded_measure_capability(m.measure)
                            if source_spec.source.value == "recorded_work"
                            else None,
                        )
                        for m in source_spec.measures.values()
                    ],
                    dimensions=[
                        CapabilityDimension(value=d.dimension, label=d.label) for d in source_spec.dimensions.values()
                    ],
                    filter_fields=[
                        CapabilityFilterField(value=f.field.value, label=f.label)
                        for f in source_spec.filter_fields.values()
                    ],
                )
            )
        return QueryCapabilitiesResponse(
            sources=sources,
            sql_enabled=settings.sql_widgets_enabled and self.db.get_bind().dialect.name != "postgresql",
        )

    def summarize_recorded_cohort(self, ids: tuple[str, ...], context: QueryContext) -> dict[str, float]:
        """Exact physical evidence within the caller's existing read snapshot, in seconds."""
        from dataclasses import replace

        if len(ids) > 2000:
            raise ValidationError("Recorded-work cohort cannot exceed 2,000 IDs.")
        context = replace(
            context,
            recorded_work_ids=ids,
            recorded_work_seconds=True,
            postgres_spike=self.db.get_bind().dialect.name == "postgresql",
        )
        result = {}
        for measure in (Measure.SUMMED_RECORDED_WORK, Measure.ELAPSED_RECORDED_TIME):
            compiled = compile_query(AnalyticsQuery(source=QuerySource.RECORDED_WORK, measure=measure), context)
            seconds = self.db.exec(text(compiled.sql), params=compiled.params).first()[0]
            # PostgreSQL SUM/union return Decimal; keep the existing numeric envelope and report text.
            result[measure.value + "_seconds"] = float(seconds)
        return result

    def summed_work_total(
        self,
        task_id: str | None,
        start_date: date | None = None,
        end_date: date | None = None,
        include_descendants: bool = False,
        *,
        measurement_at: datetime | None = None,
        timezone: str | None = None,
        first_day_of_week: int = 1,
    ) -> dict:
        """Internal all-time task scalar; retain public recorded-work date-cap policy."""
        warnings = []
        if self.db.get_bind().dialect.name == "postgresql":
            name = timezone or "UTC"
            tz = reporting_timezone(name)
        else:
            tz, name = _resolve_timezone(timezone, warnings)
        if self.db.get_bind().dialect.name == "sqlite" and not _check_localtime_support(self.db):
            warnings.append("This SQLite build does not support localtime; frozen goal context is unavailable.")
        lower = (
            datetime.combine(start_date, time.min, tz).astimezone(UTC).replace(tzinfo=None)
            if start_date
            else datetime.min
        )
        cutoff = measurement_at or datetime.now(UTC).replace(tzinfo=None)
        from timetrace.core.query_spec import FilterField, QueryFilter

        query = AnalyticsQuery(
            source=QuerySource.RECORDED_WORK,
            measure=Measure.SUMMED_RECORDED_WORK,
            filters=[]
            if task_id is None or include_descendants
            else [QueryFilter(field=FilterField.TASK, values=[task_id])],
        )
        upper = (
            datetime.combine(end_date + timedelta(days=1), time.min, tz).astimezone(UTC).replace(tzinfo=None)
            if end_date
            else datetime.max
        )
        ctx = QueryContext(
            timezone=name,
            first_day_of_week=first_day_of_week,
            range_start_utc=lower,
            range_end_utc=upper,
            recorded_work_descendant_root=task_id if include_descendants else None,
            range_start_local=(start_date or date.min).isoformat(),
            range_end_local=(end_date or date.max).isoformat(),
            now_utc=cutoff,
            recorded_work_seconds=True,
            recorded_work_all_time_scalar=True,
            postgres_spike=self.db.get_bind().dialect.name == "postgresql",
        )
        compiled = compile_query(query, ctx)
        seconds = self.db.exec(text(compiled.sql), params=compiled.params).first()[0]
        return {
            "seconds": seconds,
            "timezone": name,
            "warnings": warnings,
            "measurement_at": cutoff.isoformat(),
            "first_day_of_week": first_day_of_week,
            "range_start_utc": lower.isoformat() if start_date else None,
            "range_end_utc": upper.isoformat() if end_date else None,
            "basis": "summed_recorded_work",
            "cohort": "Whole explicit physical intervals by local start; no clipping, legacy/live/plans excluded",
        }

    def run(
        self, query: AnalyticsQuery, context: QueryContextRequest, *, measurement_at: datetime | None = None
    ) -> AnalyticsQueryResponse:
        if self.db.get_bind().dialect.name == "postgresql":
            if self.db.in_transaction():
                with self.db.begin_nested():
                    self.db.execute(text("SET LOCAL statement_timeout = '5000ms'"))
                    return self._run(query, context, measurement_at)
            # Keep grouped rows, the independent scalar and evidence on the same snapshot.
            with self.db.begin():
                self.db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
                self.db.execute(text("SET LOCAL statement_timeout = '5000ms'"))
                return self._run(query, context, measurement_at)
        if query.source.value == "recorded_work":
            with sqlite_read_snapshot(self.db) as reader:
                return QueryService(reader)._run(query, context, measurement_at)
        return self._run(query, context, measurement_at)

    def export(self, query: AnalyticsQuery, context: QueryContextRequest) -> StructuredQueryExport:
        """Complete bounded structured results, including baseline-only groups, in one snapshot."""
        with self.db.begin():
            self.db.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
            self.db.execute(text("SET LOCAL statement_timeout = '5000ms'"))
            cutoff = datetime.now(UTC).replace(tzinfo=None)
            expanded = query.model_copy(update={"limit": 2000})
            result = self._run(expanded, context, cutoff)
            baseline = None
            if result.comparison is not None:
                zone = ZoneInfo(result.meta.timezone)
                start = result.comparison.range_start_utc.replace(tzinfo=UTC).astimezone(zone).date()
                end = result.comparison.range_end_utc.replace(tzinfo=UTC).astimezone(zone).date() - timedelta(days=1)
                baseline = self._run(
                    expanded.model_copy(
                        update={
                            "comparison": None,
                            "date_range": DateRange(
                                preset=RangePreset.CUSTOM, start_date=start.isoformat(), end_date=end.isoformat()
                            ),
                        }
                    ),
                    context,
                    cutoff,
                )
            if result.meta.truncated or (baseline is not None and baseline.meta.truncated):
                raise ValidationError(
                    "Complete export exceeds 2000 rows in the selected or comparison period. "
                    "Narrow the range or grouping.",
                    code="report_export_too_large",
                )
            return StructuredQueryExport(
                query=query,
                context=QueryContextRequest(
                    timezone=result.meta.timezone, first_day_of_week=result.meta.first_day_of_week
                ),
                row_limit=2000,
                result=result,
                baseline=baseline,
            )

    def _run(
        self,
        query: AnalyticsQuery,
        context: QueryContextRequest,
        measurement_at: datetime | None = None,
        *,
        get_plan: _PlanLookup | None = None,
    ) -> AnalyticsQueryResponse:
        start = time_module.monotonic()
        if self.db.get_bind().dialect.name == "postgresql" and measurement_at is None:
            measurement_at = datetime.now(UTC).replace(tzinfo=None)
        warnings: list[str] = []

        if self.db.get_bind().dialect.name == "postgresql":
            # PostgreSQL buckets using the compiler's bound :tz, not the daemon process zone.
            tz_name = context.timezone if context.timezone is not None else "UTC"
            try:
                tz = reporting_timezone(tz_name)
            except ValueError, ZoneInfoNotFoundError:
                raise ValidationError("Expected an IANA reporting timezone.") from None
        else:
            tz, tz_name = _resolve_timezone(context.timezone, warnings)
        first_day_of_week = context.first_day_of_week if context.first_day_of_week is not None else 1

        if self.db.get_bind().dialect.name == "sqlite" and not _check_localtime_support(self.db):
            warnings.append(
                "This SQLite build does not support the 'localtime' modifier; time-bucketed "
                "results may be reported in UTC rather than local time."
            )

        rows, resolved_range, compiled, truncated = self._execute(
            query, tz, tz_name, first_day_of_week, measurement_at, get_plan=get_plan
        )

        columns = self._build_columns(query)
        total = rows[0].value if not query.group_by and rows else None
        if query.source.value == "recorded_work" and query.group_by and query.measure.value != "plan_fill":
            scalar_query = query.model_copy(update={"group_by": []})
            scalar_ctx = compiled.context
            scalar = compile_query(scalar_query, scalar_ctx)
            total = self.db.exec(text(scalar.sql), params=scalar.params).first()[0]

        comparison_meta: ComparisonMeta | None = None
        comparison_total: float | None = None
        if query.comparison is not None and query.comparison.mode != ComparisonMode.NONE:
            comparison_meta, comparison_total = self._run_comparison(
                query, resolved_range, rows, tz, tz_name, first_day_of_week, warnings, measurement_at
            )

        elapsed_ms = int((time_module.monotonic() - start) * 1000)

        meta = QueryMeta(
            timezone=tz_name,
            first_day_of_week=first_day_of_week,
            range_start_utc=resolved_range.start_utc,
            range_end_utc=resolved_range.end_utc,
            tag_attribution=query.tag_attribution,
            totals_overlap=compiled.totals_overlap,
            truncated=truncated,
            elapsed_ms=elapsed_ms,
            warnings=warnings,
        )

        if query.source.value == "recorded_work":
            meta.measurement_at = compiled.context.now_utc.replace(tzinfo=UTC)
            meta.basis = query.plan_basis or (
                "summed_recorded_work"
                if query.measure == Measure.SUMMED_RECORDED_WORK
                else "unassigned_recorded_sum"
                if query.measure == Measure.UNASSIGNED_RECORDED_TIME
                else "recorded_work_union"
            )
            meta.cohort = "Whole typed intervals by local record-start range; legacy/live/future-ended rows excluded"
            if query.measure == Measure.UNASSIGNED_RECORDED_TIME:
                meta.cohort += "; each unassigned record counts in full, including overlaps (not elapsed coverage)"
            meta.non_additive = bool(query.group_by) and query.measure != Measure.SUMMED_RECORDED_WORK
            if query.measure == Measure.UNASSIGNED_RECORDED_TIME:
                meta.non_additive = Dimension.TAG in query.group_by and query.tag_attribution == TagAttribution.FAN_OUT
            meta.cohort_predicate = [f.model_dump(mode="json") for f in query.filters]
            if query.measure.value != "plan_fill":
                physical_query = query.model_copy(update={"group_by": [], "tag_attribution": TagAttribution.FAN_OUT})
                physical = compile_query(physical_query, compiled.context)
                physical_result = self.db.exec(text(physical.sql), params=physical.params).first()
                meta.physical_cohort_seconds = physical_result[0] * 3600
                meta.cohort_count = physical_result[1]
                meta.attributed_total_seconds = total * 3600

        return AnalyticsQueryResponse(
            columns=columns,
            rows=rows,
            total=total,
            row_count=len(rows),
            meta=meta,
            comparison_total=comparison_total,
            comparison=comparison_meta,
        )

    def _execute(
        self,
        query: AnalyticsQuery,
        tz: ZoneInfo,
        tz_name: str,
        first_day_of_week: int,
        measurement_at: datetime | None = None,
        *,
        get_plan: _PlanLookup | None = None,
    ) -> tuple[list[_QueryRow], _ResolvedRange, CompiledQuery, bool]:
        """Compile and run one query pass, returning fully post-processed rows.

        Factored out of `run()` so the comparison baseline (slice 4) can take exactly the
        same path -- same compiled SQL shape, same gap-filling and sorting, only the date
        binds shifted. Doing the baseline as a second pass rather than a UNION keeps top-N
        `LIMIT` semantics defined for each period independently.
        """
        fills_calendar_dim = query.group_by and query.group_by[0] in _CALENDAR_DIMS
        if query.fill_gaps and not query.group_by:
            raise ValidationError("fill_gaps requires a group_by dimension")
        if query.fill_gaps and fills_calendar_dim and query.date_range.preset == RangePreset.ALL_TIME:
            raise ValidationError("fill_gaps on day/week/month requires a bounded date_range (not all_time)")
        if query.fill_gaps and fills_calendar_dim and len(query.group_by) > 1:
            # _fill_gaps keys rows by group_by[0] alone, so a second dimension would collapse
            # every (bucket, dim2) row down to one arbitrary survivor per bucket.
            raise ValidationError("fill_gaps on day/week/month doesn't support a second group_by dimension")
        if (
            query.fill_gaps
            and query.group_by[0] in (Dimension.HOUR_OF_DAY, Dimension.WEEKDAY)
            and len(query.group_by) > 1
        ):
            raise ValidationError("fill_gaps on hour_of_day/weekday doesn't support a second group_by dimension")

        postgres = self.db.get_bind().dialect.name == "postgresql"
        resolved_range = _resolve_date_range(query, tz, first_day_of_week, measurement_at if postgres else None)

        if self.db.get_bind().dialect.name == "postgresql" and resolved_range.start_date is not None:
            if (resolved_range.end_date - resolved_range.start_date).days >= 400:
                raise ValidationError("Hosted reports cannot exceed 400 local days.")

        ctx = QueryContext(
            timezone=tz_name,
            first_day_of_week=first_day_of_week,
            range_start_utc=resolved_range.start_utc,
            range_end_utc=resolved_range.end_utc,
            range_start_local=resolved_range.start_date.isoformat() if resolved_range.start_date else None,
            range_end_local=resolved_range.end_date.isoformat() if resolved_range.end_date else None,
            now_utc=measurement_at or datetime.now(UTC).replace(tzinfo=None),
            postgres_spike=self.db.get_bind().dialect.name == "postgresql",
        )

        if query.source.value == "recorded_work":
            compile_query(query, ctx)  # Reject unsupported capabilities before looking up any plans.
        if query.source.value == "recorded_work" and query.plan_ids:
            if get_plan is None:
                from timetrace.services.session_service import SessionService

                get_plan = SessionService(self.db).get_scheduled_session

            for plan_id in dict.fromkeys(query.plan_ids):
                plan = get_plan(plan_id)
                start = plan.original_start if query.plan_basis == "original" else plan.start_time
                end = plan.original_end if query.plan_basis == "original" else plan.end_time
                ctx.plan_windows.append((plan.id, plan.task_id, start, end))

        compiled = compile_query(query, ctx)
        raw_rows = self.db.exec(text(compiled.sql), params=compiled.params).all()

        truncated = False
        if compiled.has_rows_limit and len(raw_rows) > query.limit:
            raw_rows = raw_rows[: query.limit]
            truncated = True

        rows = self._build_rows(query, compiled, raw_rows, resolved_range, first_day_of_week)

        if query.fill_gaps:
            rows = self._fill_gaps(query, rows, resolved_range, first_day_of_week)
        elif query.group_by and query.group_by[0] == Dimension.WEEKDAY and query.sort.value.startswith("dimension"):
            rows = self._reorder_weekday(rows, first_day_of_week, query.sort.value.endswith("desc"))

        if self.db.get_bind().dialect.name == "postgresql" and len(rows) > query.limit:
            rows = rows[: query.limit]
            truncated = True

        if query.source.value == "recorded_work":
            compiled.context = ctx
        return rows, resolved_range, compiled, truncated

    def _run_comparison(
        self,
        query: AnalyticsQuery,
        primary_range: _ResolvedRange,
        rows: list[_QueryRow],
        tz: ZoneInfo,
        tz_name: str,
        first_day_of_week: int,
        warnings: list[str],
        measurement_at: datetime | None = None,
    ) -> tuple[ComparisonMeta, float | None]:
        """Run the baseline period and attach its values onto `rows` in place."""
        spec = query.comparison
        if spec is None:
            raise ValidationError("No comparison spec on this query.")

        if query.date_range.preset == RangePreset.ALL_TIME:
            raise ValidationError(
                "A comparison baseline requires a bounded date_range: 'all time' has no defined previous period."
            )

        is_calendar = bool(query.group_by) and query.group_by[0] in _CALENDAR_DIMS
        if is_calendar and (query.sort != SortKey.DIMENSION_ASC or not query.fill_gaps):
            # Positional pairing (bucket i vs bucket i) is only meaningful if both series are
            # dense and in calendar order. Coercing silently would change what the widget
            # displays without the user asking, so this is an error, and the builder UI sets
            # both options for the user the moment comparison is switched on.
            raise ValidationError(
                "Comparing a day/week/month widget requires sort='dimension_asc' and fill_gaps=true "
                "so the two periods line up bucket for bucket."
            )

        base_start, base_end = _resolve_comparison_range(primary_range, spec)

        baseline_query = query.model_copy(
            update={
                "date_range": DateRange(
                    preset=RangePreset.CUSTOM,
                    start_date=base_start.isoformat(),
                    end_date=base_end.isoformat(),
                ),
                "comparison": None,
            }
        )
        baseline_rows, baseline_range, _, baseline_truncated = self._execute(
            baseline_query, tz, tz_name, first_day_of_week, measurement_at
        )

        if baseline_truncated and self.db.get_bind().dialect.name == "postgresql":
            warnings.append(
                "Comparison baseline truncated at the row limit; narrow the range or export complete results."
            )

        alignment, dropped_keys, comparison_total = self._apply_comparison(
            query, rows, baseline_rows, is_calendar, warnings
        )

        mode_label = _COMPARISON_MODE_LABELS.get(spec.mode, str(spec.mode))
        label = f"{mode_label} ({base_start.isoformat()} to {base_end.isoformat()})"

        return (
            ComparisonMeta(
                mode=spec.mode,
                range_start_utc=baseline_range.start_utc,
                range_end_utc=baseline_range.end_utc,
                label=label,
                alignment=alignment,
                dropped_keys=dropped_keys,
            ),
            comparison_total,
        )

    def _apply_comparison(
        self,
        query: AnalyticsQuery,
        rows: list[_QueryRow],
        baseline_rows: list[_QueryRow],
        is_calendar: bool,
        warnings: list[str],
    ) -> tuple[str, int, float | None]:
        measure_spec = SOURCES[query.source].measures.get(query.measure)
        point_based = bool(measure_spec) and measure_spec.unit in _POINT_UNITS

        def _attach(row: QueryRow, baseline_value: float | None) -> None:
            row.comparison_value = baseline_value
            if row.value is None or baseline_value is None:
                return
            row.delta = row.value - baseline_value
            # delta_pct only where a ratio means something: a real (non-zero) baseline and a
            # measure that isn't already a percentage or a score.
            if not point_based and baseline_value:
                row.delta_pct = 100.0 * row.delta / baseline_value

        if not query.group_by:
            baseline_value = baseline_rows[0].value if baseline_rows else None
            if rows:
                _attach(rows[0], baseline_value)
            return "scalar", 0, baseline_value

        if is_calendar:
            pairs = min(len(rows), len(baseline_rows))
            for i in range(pairs):
                _attach(rows[i], baseline_rows[i].value)
            if len(rows) != len(baseline_rows):
                warnings.append(
                    f"The comparison period has {len(baseline_rows)} buckets against "
                    f"{len(rows)} in the selected period; the unmatched buckets have no baseline value."
                )
            return "positional", 0, None

        by_key = {r._source_identity: r.value for r in baseline_rows}
        matched: set[_DimensionIdentity] = set()
        for row in rows:
            key = row._source_identity
            if key in by_key:
                matched.add(key)
                _attach(row, by_key[key])
        dropped = len(by_key) - len(matched)
        return "by_key", dropped, None

    def run_batch(self, batch: AnalyticsQueryBatchRequest) -> AnalyticsQueryBatchResponse:
        results: dict[str, AnalyticsQueryResponse] = {}
        errors: dict[str, str] = {}
        for key, query in batch.queries.items():
            try:
                results[key] = self.run(query, batch)
            except ValidationError as e:
                errors[key] = str(e)
            except Exception as e:  # noqa: BLE001
                errors[key] = (
                    "This hosted report could not be loaded."
                    if self.db.get_bind().dialect.name == "postgresql"
                    else f"Unexpected error: {e}"
                )
        return AnalyticsQueryBatchResponse(results=results, errors=errors)

    def _build_columns(self, query: AnalyticsQuery) -> list[ColumnSpec]:
        source_spec = SOURCES[query.source]
        columns = []
        for i, dim in enumerate(query.group_by):
            dim_spec = source_spec.dimensions.get(dim)
            columns.append(
                ColumnSpec(
                    key=f"k{i}", label=dim_spec.label if dim_spec else dim.value, kind="dimension", dimension=dim
                )
            )
        measure_spec = source_spec.measures.get(query.measure)
        columns.append(
            ColumnSpec(
                key="value",
                label=measure_spec.label if measure_spec else query.measure.value,
                kind="measure",
                measure=query.measure,
                unit=measure_spec.unit if measure_spec else None,
            )
        )
        return columns

    def _build_rows(
        self,
        query: AnalyticsQuery,
        compiled: CompiledQuery,
        raw_rows: list,
        resolved_range: _ResolvedRange,
        first_day_of_week: int,
    ) -> list[_QueryRow]:
        n_dims = len(query.group_by)

        task_titles: dict[str, str] = {}
        habit_names: dict[str, str] = {}
        if Dimension.TASK in query.group_by:
            idx = query.group_by.index(Dimension.TASK)
            ids = {str(r[idx]) for r in raw_rows if r[idx] is not None}
            if ids:
                task_titles = {t.id: t.title for t in self.db.exec(select(Task).where(Task.id.in_(ids))).all()}
        if Dimension.HABIT in query.group_by:
            idx = query.group_by.index(Dimension.HABIT)
            ids = {str(r[idx]) for r in raw_rows if r[idx] is not None}
            if ids:
                habit_names = {h.id: h.name for h in self.db.exec(select(Habit).where(Habit.id.in_(ids))).all()}

        rows: list[_QueryRow] = []
        for r in raw_rows:
            keys = [str(r[i]) if r[i] is not None else "" for i in range(n_dims)]
            value = r[n_dims]
            count = r[n_dims + 1]

            labels = []
            for i, dim in enumerate(query.group_by):
                if dim == Dimension.TASK:
                    raw_key = keys[i]
                    if not raw_key or raw_key == "__none__":
                        labels.append(
                            "Unassigned recorded work"
                            if query.source.value == "recorded_work"
                            else "Direct Session Log"
                        )
                    else:
                        labels.append(task_titles.get(raw_key, raw_key))
                elif dim == Dimension.HABIT:
                    labels.append(habit_names.get(keys[i], keys[i]))
                else:
                    labels.append(_label_for(dim, keys[i]))

            row = _QueryRow(keys=keys, labels=labels, value=float(value) if value is not None else None, count=count)
            if query.source.value == "recorded_work":
                row.value_seconds = row.value * 3600 if row.value is not None else None
                row.physical_cohort_seconds = float(r[n_dims + 2]) if len(r) > n_dims + 2 else row.value_seconds
            row._source_identity = tuple(r[i] for i in range(n_dims))
            rows.append(row)
        return rows

    def _fill_gaps(
        self, query: AnalyticsQuery, rows: list[_QueryRow], resolved_range: _ResolvedRange, first_day_of_week: int
    ) -> list[_QueryRow]:
        dim = query.group_by[0]
        by_key = {r.keys[0]: r for r in rows}

        if dim in (Dimension.DAY, Dimension.WEEK, Dimension.MONTH):
            if resolved_range.start_date is None:
                raise ValidationError("fill_gaps requires a bounded date_range")
            if dim == Dimension.DAY:
                keys = _gap_fill_day_keys(resolved_range)
            elif dim == Dimension.WEEK:
                keys = _gap_fill_week_keys(resolved_range, first_day_of_week)
            else:
                keys = _gap_fill_month_keys(resolved_range)
        elif dim == Dimension.HOUR_OF_DAY:
            keys = [str(h) for h in range(24)]
        elif dim == Dimension.WEEKDAY:
            keys = [str((first_day_of_week + i) % 7) for i in range(7)]
        else:
            return rows

        default_value = 0.0 if query.measure.value in _ZERO_FILLABLE_MEASURES else None
        filled = []
        for key in keys:
            existing = by_key.get(key)
            if existing:
                filled.append(existing)
            else:
                extra_keys = rows[0].keys[1:] if rows and len(rows[0].keys) > 1 else []
                row = _QueryRow(
                    keys=[key] + extra_keys,
                    labels=[_label_for(dim, key)] + (rows[0].labels[1:] if rows else []),
                    value=default_value,
                    count=0,
                )
                # The compiler emits integer hour/weekday buckets, not presentation strings.
                row._source_identity = (int(key) if dim in (Dimension.HOUR_OF_DAY, Dimension.WEEKDAY) else key,)
                filled.append(row)
        return filled

    def _reorder_weekday(self, rows: list[_QueryRow], first_day_of_week: int, descending: bool) -> list[_QueryRow]:
        order = [(first_day_of_week + i) % 7 for i in range(7)]
        if descending:
            order = list(reversed(order))
        rank = {str(key): index for index, key in enumerate(order)}
        # Stable sorting retains every secondary group in its existing SQL order.
        return sorted((row for row in rows if row.keys[0] in rank), key=lambda row: rank[row.keys[0]])
