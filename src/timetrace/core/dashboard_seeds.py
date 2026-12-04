"""Editable Statistics starter dashboards and the legacy Overview reset template.

These include the original nine charts the hardcoded `/stats` page used to draw, transcribed out of
`static/js/dashboards.js`'s former `OVERVIEW_SEED` array into real `AnalyticsQuery` objects.
Transcribing them here rather than leaving them in JS is free validation: a typo in a measure
or dimension name is now a Pydantic error at import time instead of a widget that silently
fails to load in the browser.

Pure module: imports only `dataclasses` and `core/query_spec.py` -- no FastAPI, no DB. The
service layer (`services/dashboard_service.py`) is what turns a `SeedWidget` into a
`DashboardWidget` row.

`seed_key` is a stable identifier for "which seeded widget is this", carried onto the row so
the frontend can attach the presentation extras that don't belong in a query spec (accent
color, badge text, the estimation tile's "Tracked: Xh / Est: Yh" subtitle, and which
drilldown a click opens). It is NULL for anything the user builds themselves.
"""

from dataclasses import dataclass

from timetrace.core.query_spec import (
    AnalyticsQuery,
    ChartType,
    ComparisonMode,
    ComparisonSpec,
    DateRange,
    Dimension,
    FilterField,
    Measure,
    QueryFilter,
    QuerySource,
    RangePreset,
    SortKey,
    TagAttribution,
)

OVERVIEW_NAME = "Overview"


@dataclass(frozen=True)
class SeedWidget:
    seed_key: str
    title: str
    width: str  # "half" | "full"
    query: AnalyticsQuery


PERFORMED_TIME_PRESET = SeedWidget(
    seed_key="performed_time_by_day",
    title="Performed time by day",
    width="half",
    query=AnalyticsQuery(
        source=QuerySource.SESSIONS,
        measure=Measure.SUM_DURATION,
        group_by=[Dimension.DAY],
        chart=ChartType.LINE,
        sort=SortKey.DIMENSION_ASC,
        fill_gaps=True,
        date_range=DateRange(preset=RangePreset.LAST_14_DAYS),
        filters=[QueryFilter(field=FilterField.SESSION_TIME_RELATIVE, values=["past"])],
        comparison=ComparisonSpec(mode=ComparisonMode.PREVIOUS_PERIOD),
        tag_attribution=TagAttribution.FAN_OUT,
    ),
)


# Existing seeded Overview boards retain their original explicit reset behavior.
OVERVIEW_SEED: tuple[SeedWidget, ...] = (
    SeedWidget(
        seed_key="total_time",
        title="Recorded session time",
        width="half",
        query=AnalyticsQuery(
            source=QuerySource.SESSIONS,
            measure=Measure.SUM_DURATION,
            chart=ChartType.TILE,
        ),
    ),
    SeedWidget(
        seed_key="total_sessions",
        title="Recorded sessions",
        width="half",
        query=AnalyticsQuery(
            source=QuerySource.SESSIONS,
            measure=Measure.SESSION_COUNT,
            chart=ChartType.TILE,
        ),
    ),
    SeedWidget(
        seed_key="total_tasks",
        title="Total Tasks",
        width="half",
        query=AnalyticsQuery(
            source=QuerySource.TASKS,
            measure=Measure.TASK_COUNT,
            chart=ChartType.TILE,
        ),
    ),
    SeedWidget(
        seed_key="estimation_score",
        title="Estimation Score",
        width="half",
        query=AnalyticsQuery(
            source=QuerySource.TASKS,
            measure=Measure.ESTIMATION_ACCURACY,
            chart=ChartType.TILE,
        ),
    ),
    # The estimation tile's subtitle needs total *estimated* hours, which no other widget
    # produces. It used to be an extra out-of-band query key ("est_total_hours") bolted onto
    # the batch call; as a real widget it is a normal, deletable tile of its own.
    SeedWidget(
        seed_key="est_total_hours",
        title="Total Estimated",
        width="half",
        query=AnalyticsQuery(
            source=QuerySource.TASKS,
            measure=Measure.SUM_ESTIMATED_DURATION,
            chart=ChartType.TILE,
        ),
    ),
    SeedWidget(
        seed_key="estimation_breakdown",
        title="Estimation Accuracy Breakdown",
        width="half",
        query=AnalyticsQuery(
            source=QuerySource.TASKS,
            measure=Measure.TASK_COUNT,
            group_by=[Dimension.ESTIMATION_BUCKET],
            chart=ChartType.DOUGHNUT,
            sort=SortKey.DIMENSION_ASC,
        ),
    ),
    SeedWidget(
        seed_key="daily_trend",
        title="Daily Focus Trend (last 14 days)",
        width="half",
        query=AnalyticsQuery(
            source=QuerySource.SESSIONS,
            measure=Measure.SUM_DURATION,
            group_by=[Dimension.DAY],
            chart=ChartType.BAR,
            sort=SortKey.DIMENSION_ASC,
            fill_gaps=True,
            date_range=DateRange(preset=RangePreset.LAST_14_DAYS),
        ),
    ),
    PERFORMED_TIME_PRESET,
    SeedWidget(
        seed_key="peak_hours",
        title="Peak Focus Hours (24h distribution)",
        width="half",
        query=AnalyticsQuery(
            source=QuerySource.SESSIONS,
            measure=Measure.SUM_DURATION,
            group_by=[Dimension.HOUR_OF_DAY],
            chart=ChartType.BAR,
            sort=SortKey.DIMENSION_ASC,
            fill_gaps=True,
        ),
    ),
    SeedWidget(
        seed_key="tags_breakdown",
        title="Activity Breakdown (#tags)",
        width="half",
        query=AnalyticsQuery(
            source=QuerySource.SESSIONS,
            measure=Measure.SUM_DURATION,
            group_by=[Dimension.TAG],
            chart=ChartType.DOUGHNUT,
            sort=SortKey.VALUE_DESC,
            tag_attribution=TagAttribution.FAN_OUT,
        ),
    ),
)


@dataclass(frozen=True)
class StarterDashboard:
    name: str
    widgets: tuple[SeedWidget, ...]


def _widget(
    key: str,
    title: str,
    source: QuerySource,
    measure: Measure,
    chart: ChartType,
    *,
    period: RangePreset = RangePreset.LAST_30_DAYS,
    groups: tuple[Dimension, ...] = (),
    sort: SortKey = SortKey.VALUE_DESC,
    limit: int = 200,
    width: str = "half",
    ended: bool = False,
    previous: bool = False,
    plan_basis: str | None = None,
) -> SeedWidget:
    return SeedWidget(
        key,
        title,
        width,
        AnalyticsQuery(
            source=source,
            measure=measure,
            chart=chart,
            date_range=DateRange(preset=period),
            group_by=list(groups),
            sort=sort,
            limit=limit,
            filters=[QueryFilter(field=FilterField.SESSION_TIME_RELATIVE, values=["past"])] if ended else [],
            comparison=ComparisonSpec(mode=ComparisonMode.PREVIOUS_PERIOD) if previous else None,
            fill_gaps=previous,
            plan_basis=plan_basis,
        ),
    )


_DAY = (Dimension.DAY,)

STARTER_OVERVIEW = StarterDashboard(
    OVERVIEW_NAME,
    (
        _widget(
            "elapsed_today",
            "Elapsed recorded time today",
            QuerySource.RECORDED_WORK,
            Measure.ELAPSED_RECORDED_TIME,
            ChartType.TILE,
            period=RangePreset.TODAY,
        ),
        _widget(
            "elapsed_week",
            "Elapsed recorded time this week",
            QuerySource.RECORDED_WORK,
            Measure.ELAPSED_RECORDED_TIME,
            ChartType.TILE,
            period=RangePreset.THIS_WEEK,
        ),
        _widget(
            "elapsed_daily",
            "Daily elapsed recorded time",
            QuerySource.RECORDED_WORK,
            Measure.ELAPSED_RECORDED_TIME,
            ChartType.LINE,
            groups=_DAY,
            sort=SortKey.DIMENSION_ASC,
            width="full",
        ),
        _widget(
            "ended_daily_comparison",
            "Daily ended stored session duration vs previous period",
            QuerySource.SESSIONS,
            Measure.SUM_DURATION,
            ChartType.LINE,
            groups=_DAY,
            sort=SortKey.DIMENSION_ASC,
            ended=True,
            previous=True,
            width="full",
        ),
        _widget(
            "top_recorded_tasks",
            "Top tasks by recorded time",
            QuerySource.RECORDED_WORK,
            Measure.RECORDED_TASK_TIME,
            ChartType.BAR,
            groups=(Dimension.TASK,),
            limit=10,
        ),
        _widget(
            "recorded_tags",
            "Elapsed recorded time by tag (overlapping)",
            QuerySource.RECORDED_WORK,
            Measure.ELAPSED_RECORDED_TIME,
            ChartType.BAR,
            groups=(Dimension.TAG,),
        ),
        _widget(
            "unassigned_recorded",
            "Unassigned recorded time (sum)",
            QuerySource.RECORDED_WORK,
            Measure.UNASSIGNED_RECORDED_TIME,
            ChartType.TILE,
        ),
    ),
)

STARTER_DASHBOARDS = (
    STARTER_OVERVIEW,
    StarterDashboard(
        "Focus & Activity",
        (
            _widget(
                "elapsed_hour",
                "Elapsed recorded time by start hour",
                QuerySource.RECORDED_WORK,
                Measure.ELAPSED_RECORDED_TIME,
                ChartType.BAR,
                groups=(Dimension.HOUR_OF_DAY,),
                sort=SortKey.DIMENSION_ASC,
            ),
            _widget(
                "elapsed_weekday",
                "Elapsed recorded time by start weekday",
                QuerySource.RECORDED_WORK,
                Measure.ELAPSED_RECORDED_TIME,
                ChartType.BAR,
                groups=(Dimension.WEEKDAY,),
                sort=SortKey.DIMENSION_ASC,
            ),
            _widget(
                "ended_count",
                "Ended stored sessions by day",
                QuerySource.SESSIONS,
                Measure.SESSION_COUNT,
                ChartType.LINE,
                groups=_DAY,
                sort=SortKey.DIMENSION_ASC,
                ended=True,
            ),
            _widget(
                "ended_average",
                "Average ended stored session length by day",
                QuerySource.SESSIONS,
                Measure.AVG_SESSION_LENGTH,
                ChartType.LINE,
                groups=_DAY,
                sort=SortKey.DIMENSION_ASC,
                ended=True,
            ),
            _widget(
                "daily_tags",
                "Daily elapsed recorded time by tag (overlapping)",
                QuerySource.RECORDED_WORK,
                Measure.ELAPSED_RECORDED_TIME,
                ChartType.STACKED_BAR,
                groups=(Dimension.DAY, Dimension.TAG),
                sort=SortKey.DIMENSION_ASC,
                width="full",
            ),
        ),
    ),
    StarterDashboard(
        "Planning & Estimates",
        (
            _widget(
                "recent_estimates",
                "Estimates for tasks created in the last 30 days",
                QuerySource.TASKS,
                Measure.SUM_ESTIMATED_DURATION,
                ChartType.TILE,
            ),
            _widget(
                "recent_recorded_task_time",
                "Recorded task time in the last 30 days (all tasks)",
                QuerySource.RECORDED_WORK,
                Measure.RECORDED_TASK_TIME,
                ChartType.TILE,
            ),
            _widget(
                "stored_estimation_buckets",
                "Estimate accuracy by stored session duration (all time)",
                QuerySource.TASKS,
                Measure.TASK_COUNT,
                ChartType.BAR,
                period=RangePreset.ALL_TIME,
                groups=(Dimension.ESTIMATION_BUCKET,),
            ),
            _widget(
                "inside_schedule",
                "Recorded task time inside current schedules",
                QuerySource.RECORDED_WORK,
                Measure.INSIDE_SCHEDULED_TASK_TIME,
                ChartType.TILE,
                plan_basis="current",
            ),
            _widget(
                "outside_schedule",
                "Recorded task time outside current schedules",
                QuerySource.RECORDED_WORK,
                Measure.OUTSIDE_SCHEDULED_TASK_TIME,
                ChartType.TILE,
                plan_basis="current",
            ),
        ),
    ),
    StarterDashboard(
        "Habits & Reviews",
        (
            _widget(
                "habit_week",
                "Habit log completion by week",
                QuerySource.HABIT_LOGS,
                Measure.HABIT_COMPLETION_RATE,
                ChartType.LINE,
                groups=(Dimension.WEEK,),
                sort=SortKey.DIMENSION_ASC,
            ),
            _widget(
                "habit_name",
                "Habit log completion by habit",
                QuerySource.HABIT_LOGS,
                Measure.HABIT_COMPLETION_RATE,
                ChartType.BAR,
                groups=(Dimension.HABIT,),
            ),
            _widget(
                "day_rating",
                "Daily review ratings",
                QuerySource.DAY_REVIEWS,
                Measure.AVG_RATING,
                ChartType.LINE,
                groups=_DAY,
                sort=SortKey.DIMENSION_ASC,
                width="full",
            ),
        ),
    ),
)
