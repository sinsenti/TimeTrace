"""PostgreSQL launcher: indexed lossless candidates, exact tiers, complete SQL ranking."""

import json
from datetime import UTC, datetime, time, timedelta
from typing import Literal

from sqlalchemy import text
from sqlmodel import Session

from timetrace.core.query_compiler import QueryContext, compile_query
from timetrace.core.query_spec import AnalyticsQuery
from timetrace.core.timezones import daemon_tzinfo
from timetrace.services.session_service import SessionService


def hosted_task_suggestions(
    db: Session,
    query: str,
    limit: int,
    include_completed: bool,
    timezone: str | None,
    now: datetime,
    tag_contains: str,
    view: Literal["suggested", "priority"],
    priority: Literal["all", "high", "medium", "low", "none"],
) -> dict:
    db.execute(text("SET LOCAL statement_timeout = '5000ms'"))
    # The local launcher uses the daemon-local recorded-work day, not the browser day.
    zone = daemon_tzinfo()
    today = now.replace(tzinfo=UTC).astimezone(zone).date()
    context = QueryContext(
        timezone=zone.key,
        first_day_of_week=1,
        range_start_utc=datetime.combine(today - timedelta(days=29), time.min, zone)
        .astimezone(UTC)
        .replace(tzinfo=None),
        range_end_utc=datetime.combine(today + timedelta(days=1), time.min, zone).astimezone(UTC).replace(tzinfo=None),
        now_utc=now,
        postgres_spike=True,
        recorded_work_rank_relation=True,
    )
    evidence = compile_query(
        AnalyticsQuery(source="recorded_work", measure="recorded_task_time", group_by=["task"]), context
    )
    plans = {}
    for plan in SessionService(db).list_planning_plans(now, now + timedelta(hours=1)):
        if plan.task_id:
            start = plan.start_time
            if start.tzinfo:
                start = start.astimezone(UTC).replace(tzinfo=None)
            key = (0 if start <= now else 1, start)
            if plan.task_id not in plans or key < plans[plan.task_id]:
                plans[plan.task_id] = key
    query = query.casefold()

    def grams(width: int) -> list[str]:
        return sorted({f"{width}:" + query[i : i + width] for i in range(len(query) - width + 1)})

    literal_width = min(3, len(query))
    params = {
        **evidence.params,
        "query": query,
        "literal_grams": grams(literal_width) if query else [],
        "edits": 1 if len(query) <= 5 else 2,
        "fuzzy": 3 <= len(query) <= 64,
        "include_completed": include_completed,
        "priority": priority,
        "tag": tag_contains.translate(str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")),
        "view": view,
        "limit": limit,
        "plans": json.dumps(
            [
                {"task_id": task_id, "state": state, "start": start.isoformat()}
                for task_id, (state, start) in plans.items()
            ]
        ),
    }
    # Up to two Levenshtein edits leave a shared deletion signature on both
    # strings. Whole titles and Python-whitespace-delimited words are indexed.
    # This is lossless, unlike trigram similarity or a prelimited shortlist.
    candidate = (
        ""
        if not query
        else """AND t.id IN (
        SELECT task_id FROM launcher_candidates(CAST(:literal_grams AS text[]),
          CASE WHEN :fuzzy THEN launcher_signatures(:query,:edits) ELSE ARRAY[]::text[] END))"""
    )
    sql = f"""WITH evidence AS ({evidence.sql}), plans AS (
        SELECT * FROM jsonb_to_recordset(CAST(:plans AS jsonb)) AS p(task_id text,state integer,start timestamp)
    ), candidates AS MATERIALIZED (
        SELECT t.id,t.title,t.priority,t.launcher_title AS launcher_title,p.title AS parent_title,
          coalesce(s.is_completed,lower(t.status) IN ('done','completed'),false) AS completed,
          launcher_rank(t.launcher_title,:query) AS match,
          CASE lower(t.priority) WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 ELSE 0 END AS importance
        FROM task t LEFT JOIN task p ON p.id=t.parent_id LEFT JOIN taskstatus s ON s.name=t.status
        WHERE (:include_completed OR NOT coalesce(s.is_completed,lower(t.status) IN ('done','completed'),false))
          AND (:priority='all' OR CASE WHEN :priority='none' THEN
            coalesce(lower(t.priority),'') NOT IN ('high','medium','low') ELSE lower(t.priority)=:priority END)
          AND (:tag='' OR strpos(translate(coalesce(t.tags,''),
            'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),:tag)>0) {candidate}
    ) SELECT c.*,coalesce(e.value,0) AS recorded_hours,p.state,p.start
      FROM candidates c LEFT JOIN evidence e ON e.g0=c.id LEFT JOIN plans p ON p.task_id=c.id
      WHERE c.match<4
      ORDER BY c.match,
        CASE WHEN :query='' AND :view='suggested' THEN coalesce(p.state,2) ELSE 0 END,
        CASE WHEN :query='' AND :view='suggested' AND p.state=1 THEN p.start ELSE NULL END NULLS FIRST,
        c.importance DESC,coalesce(e.value,0) DESC,c.launcher_title COLLATE "C",c.id COLLATE "C"
      LIMIT :limit"""
    rows = db.execute(text(sql), params).mappings()
    return {
        "suggestions": [
            {
                "id": row["id"],
                "title": row["title"],
                "parent_title": row["parent_title"],
                "priority": row["priority"],
                "completed": row["completed"],
                "match_kind": ["exact", "prefix", "contains", "fuzzy"][row["match"]] if query else "default",
                "recorded_hours": float(row["recorded_hours"]),
                "scheduled_state": ("now" if row["state"] == 0 else "soon") if row["state"] is not None else None,
                "scheduled_start": row["start"].replace(tzinfo=UTC).isoformat() if row["start"] else None,
            }
            for row in rows
        ],
        "measurement_at": now.replace(tzinfo=UTC).isoformat(),
        "timezone": zone.key,
        "warnings": ["Recorded-time ranking uses the daemon timezone, not the requested browser timezone."]
        if timezone and timezone != zone.key
        else [],
    }
