from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlmodel import Session, select

from timetrace.core.history_export import HistoryExportRequest
from timetrace.core.ids import short_id
from timetrace.core.parser import export_sessions_to_markdown, parse_markdown_to_sessions
from timetrace.core.query_spec import AnalyticsQuery, Dimension, Measure, QuerySource, SortKey
from timetrace.db.models import Habit, HabitLog, Task
from timetrace.db.models import Session as SessionModel
from timetrace.db.session import planning_read_snapshot, sqlite_read_snapshot
from timetrace.interfaces.api.schemas import QueryContextRequest
from timetrace.interfaces.api.utils import ensure_utc
from timetrace.services.query_service import QueryService
from timetrace.services.session_service import SessionService

# `get_detailed()` (backing the old `/analytics/detailed` route) has been retired, not
# re-pointed: it only ever had one caller, `static/js/stats.js`'s `loadAnalyticsData()`, and
# that's been replaced by the `/stats` page composing the same charts itself out of real
# `AnalyticsQuery` widgets via `POST /analytics/query/batch` (see `static/js/dashboards.js`).
# `core/analytics.py`'s `calculate_detailed_analytics` stays as documentation of the exact
# behaviour (including its one deliberate divergence) the new SQL path reproduces.


class AnalyticsService:
    def __init__(self, db: Session):
        self.db = db

    def get_summary(self) -> list[dict[str, Any]]:
        """Time-per-tag summary backing the CLI's `timetrace analytics` output. Re-pointed at
        the structured query engine (sessions x sum_duration x [tag], fan-out attribution,
        all-time) -- this must keep returning the exact same `[{tag, total_hours,
        session_count}]` shape the CLI already prints.
        """
        query = AnalyticsQuery(
            source=QuerySource.SESSIONS,
            measure=Measure.SUM_DURATION,
            group_by=[Dimension.TAG],
            sort=SortKey.VALUE_DESC,
            limit=2000,
        )
        result = QueryService(self.db).run(query, QueryContextRequest())
        return [
            {"tag": row.labels[0], "total_hours": round(row.value or 0.0, 2), "session_count": row.count}
            for row in result.rows
        ]

    def preview_history_export(self, request: HistoryExportRequest) -> dict:
        """Freeze bounded evidence and both artifacts in one read snapshot, without writes."""
        from uuid import UUID
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

        from timetrace.core.exceptions import ValidationError
        from timetrace.core.history_report import render_history
        from timetrace.core.query_compiler import QueryContext
        from timetrace.core.timezones import daemon_timezone_name, reporting_timezone

        if not 0 <= (request.end_date - request.start_date).days < 400:
            raise ValidationError("Choose between 1 and 400 local start days.")
        hosted = self.db.get_bind().dialect.name == "postgresql"
        try:
            requested_zone = reporting_timezone(request.timezone) if hosted else ZoneInfo(request.timezone)
            for identifier in [*request.selected_ids, *([request.task_id] if request.task_id is not None else [])]:
                UUID(identifier)
        except (ValueError, ZoneInfoNotFoundError) as error:
            raise ValidationError("Invalid timezone or saved ID.") from error
        if request.mode == "filtered" and request.selected_ids:
            raise ValidationError("Filtered mode cannot include selected IDs.")
        if request.taskless and request.task_id:
            raise ValidationError("Task and taskless filters cannot be combined.")
        warnings = []
        if hosted:
            # Hosted Agenda dates are the browser's local days, not the server's days.
            zone_name, zone = request.timezone, requested_zone
        else:
            zone_name = daemon_timezone_name()
            try:
                zone = ZoneInfo(zone_name)
            except ZoneInfoNotFoundError, ValueError:
                warnings.append(f"Daemon timezone {zone_name!r} is unavailable; effective fallback is UTC.")
                zone_name, zone = "UTC", ZoneInfo("UTC")
            if zone_name != request.timezone:
                warnings.append(f"Requested {request.timezone}; effective daemon zone is {zone_name}.")
        try:
            start = datetime.combine(request.start_date, datetime.min.time(), zone).astimezone(UTC).replace(tzinfo=None)
            end = (
                datetime.combine(request.end_date + timedelta(days=1), datetime.min.time(), zone)
                .astimezone(UTC)
                .replace(tzinfo=None)
            )
        except (OverflowError, ValueError) as error:
            raise ValidationError("Local date bounds cannot be represented in the effective timezone.") from error
        measurement = datetime.now(UTC)
        with planning_read_snapshot(self.db) as reader:
            statement = (
                select(SessionModel, Task)
                .join(Task, Task.id == SessionModel.task_id, isouter=True)
                .where(
                    SessionModel.start_time >= start,
                    SessionModel.start_time < end,
                    SessionModel.kind.in_(
                        ["recorded_work", "legacy_uncertain"] if request.include_uncertain else ["recorded_work"]
                    ),
                )
                .order_by(SessionModel.start_time, SessionModel.id)
                .limit(10001)
            )
            if request.mode == "selected":
                import json

                from sqlalchemy import text

                membership = (
                    "session.id IN (SELECT jsonb_array_elements_text(CAST(:selected_ids AS jsonb)))"
                    if hosted
                    else "session.id IN (SELECT value FROM json_each(:selected_ids))"
                )
                statement = statement.where(text(membership))
                candidates = reader.exec(statement, params={"selected_ids": json.dumps(request.selected_ids)}).all()
            else:
                candidates = reader.exec(statement).all()
            if len(candidates) > 10000:
                raise ValidationError(
                    "History scan exceeds 10,000 candidates; narrow dates/filters. No truncated export produced."
                )
            rows = []
            for record, task in candidates:
                if record.kind == "recorded_work" and (
                    not record.end_time
                    or ensure_utc(record.end_time) > measurement
                    or record.end_time <= record.start_time
                ):
                    continue
                if request.task_id and record.task_id != request.task_id:
                    continue
                if request.taskless and record.task_id is not None:
                    continue
                if any(
                    needle.lower() not in (value or "").lower()
                    for needle, value in (
                        (
                            request.title,
                            task.title if task else ("No task" if record.task_id is None else "Task unavailable"),
                        ),
                        (request.tag, record.tags),
                        (request.note, record.notes),
                    )
                ):
                    continue
                rows.append(
                    {
                        "id": record.id,
                        "classification": record.kind,
                        "task_id": record.task_id,
                        "task_name": task.title
                        if task
                        else ("Taskless" if record.task_id is None else "Missing task metadata"),
                        "start": ensure_utc(record.start_time).astimezone(zone).isoformat(),
                        "end": ensure_utc(record.end_time).astimezone(zone).isoformat() if record.end_time else None,
                        "duration_seconds": (record.end_time - record.start_time).total_seconds()
                        if record.kind == "recorded_work"
                        else None,
                        "note": record.notes or "",
                        "source": record.provenance,
                        "timezone": zone_name,
                    }
                )
            if len(rows) > 2000:
                raise ValidationError("More than 2,000 eligible rows; narrow dates/filters.")
            if request.mode == "selected":
                selected = set(request.selected_ids)
                if selected - {row["id"] for row in rows}:
                    raise ValidationError(
                        "Stale selection: saved IDs missing or outside current filters; refresh/reselect."
                    )
                rows = [row for row in rows if row["id"] in selected]
            work_ids = tuple(row["id"] for row in rows if row["classification"] == "recorded_work")
            context = QueryContext(
                timezone=zone_name,
                first_day_of_week=1,
                range_start_utc=start,
                range_end_utc=end,
                now_utc=measurement.replace(tzinfo=None),
            )
            totals = QueryService(reader).summarize_recorded_cohort(work_ids, context)
            artifacts = render_history(
                rows, measurement.isoformat(), zone_name, totals, request.model_dump(mode="json")
            )
            for artifact in artifacts.values():
                artifact["byte_count"] = len(artifact["content"].encode("utf-8"))
            size = sum(artifact["byte_count"] for artifact in artifacts.values())
            if size > 4 * 1024 * 1024:
                raise ValidationError("Combined artifacts exceed 4 MiB; narrow dates/filters.")
            return {
                "snapshot_at": measurement.isoformat(),
                "timezone": zone_name,
                "warnings": warnings,
                "request": request.model_dump(mode="json"),
                "rows": rows,
                "work_count": len(work_ids),
                "legacy_count": len(rows) - len(work_ids),
                "artifact_bytes": size,
                **totals,
                **artifacts,
            }

    def export_markdown(self) -> str:
        sessions = self.db.exec(select(SessionModel)).all()
        session_dicts = []
        for s in sessions:
            s_dict = s.model_dump()
            s_dict["start_time"] = ensure_utc(s.start_time).isoformat() if s.start_time else None
            s_dict["end_time"] = ensure_utc(s.end_time).isoformat() if s.end_time else None
            session_dicts.append(s_dict)

        return export_sessions_to_markdown(session_dicts, date.today())

    def import_markdown(self, content: str) -> int:
        parsed_sessions = parse_markdown_to_sessions(content)
        added_count = 0
        for s in parsed_sessions:
            db_session = SessionModel(
                start_time=ensure_utc(s["start_time"]),
                end_time=ensure_utc(s["end_time"]),
                duration_seconds=s["duration_seconds"],
                tags=s["tags"],
                notes=s["notes"],
            )
            self.db.add(db_session)
            self.db.commit()
            self.db.refresh(db_session)
            added_count += 1
        return added_count

    def export_agenda_briefing(
        self, mode: str = "sessions", start_date: str | None = None, end_date: str | None = None
    ) -> str:
        """Generates clean, scannable Markdown briefings for sessions, tasks, or habits without decorative icons."""
        now = datetime.now(UTC)
        if mode == "tasks_short":
            tasks = self.db.exec(select(Task)).all()
            lines = [
                "---",
                "type: tasks_concise_briefing",
                f"generated_at: {now.strftime('%Y-%m-%d %H:%M:%S UTC')}",
                f"total_tasks: {len(tasks)}",
                "---",
                "",
                "# TimeTrace Task Agenda Summary",
                "",
                "| ID | Title | Status | Priority | Category | Target / Due Day | Tags |",
                "|---|---|---|---|---|---|---|",
            ]
            for t in sorted(tasks, key=lambda x: (x.status != "To Do", x.status != "Ongoing")):
                due_info = t.due_date.strftime("%Y-%m-%d %H:%M") if t.due_date else (t.assigned_date or "-")
                lines.append(
                    f"| #{short_id(t.id)} | {t.title} | {t.status} | {t.priority.upper()} | {t.category} | {due_info} | {t.tags or '-'} |"
                )
            lines.append("")
            return "\n".join(lines)

        elif mode == "tasks_full":
            tasks = self.db.exec(select(Task)).all()
            lines = [
                "---",
                "type: tasks_complete_dossier",
                f"generated_at: {now.strftime('%Y-%m-%d %H:%M:%S UTC')}",
                f"total_tasks: {len(tasks)}",
                "---",
                "",
                "# TimeTrace Complete Task Dossier",
                "",
            ]

            root_tasks = [t for t in tasks if not t.parent_id]
            for t in root_tasks:
                subtasks = [child for child in tasks if child.parent_id == t.id]
                lines.extend(
                    [
                        f"## Task #{short_id(t.id)}: {t.title}",
                        f"- Status: {t.status}",
                        f"- Priority: {t.priority.upper()}",
                        f"- Category: {t.category}",
                        f"- Estimated Duration: {t.estimated_minutes or 15} mins",
                        f"- Target Day: {t.assigned_date or 'Unassigned'}",
                        f"- Due Day: {t.due_date.strftime('%Y-%m-%d %H:%M') if t.due_date else 'None'}",
                        f"- Recurrent: {'Yes (' + (t.recurrence_rule or 'daily') + ')' if t.is_recurring else 'No'}",
                        f"- Tags: {t.tags or 'None'}",
                    ]
                )

                if t.description and t.description.strip():
                    lines.extend(["", "### Description", t.description.strip()])

                if t.attachments:
                    lines.extend(["", f"- Attachments: {t.attachments}"])

                if subtasks:
                    lines.extend(["", "### Subtasks Breakdown"])
                    for sub in subtasks:
                        check = "[x]" if sub.status in ("Done", "completed") else "[ ]"
                        lines.append(
                            f"- {check} #{short_id(sub.id)} {sub.title} ({sub.estimated_minutes or 15}m) [{sub.status}]"
                        )

                lines.extend(["", "---", ""])

            return "\n".join(lines)

        elif mode == "habits":
            habits = self.db.exec(select(Habit)).all()
            logs = self.db.exec(select(HabitLog)).all()
            log_map: dict[str, list[HabitLog]] = {}
            for l in logs:
                log_map.setdefault(l.habit_id, []).append(l)

            lines = [
                "---",
                "type: habits_briefing",
                f"generated_at: {now.strftime('%Y-%m-%d %H:%M:%S UTC')}",
                f"total_habits: {len(habits)}",
                "---",
                "",
                "# TimeTrace Habits Briefing",
                "",
                "| ID | Habit Name | Type | Target | Frequency | Total Logs | Completed | Compliance % |",
                "|---|---|---|---|---|---|---|---|",
            ]
            for h in habits:
                h_logs = log_map.get(h.id, [])
                comp = sum(1 for l in h_logs if l.status == "completed")
                tot = len(h_logs)
                rate = f"{round((comp / tot) * 100)}%" if tot > 0 else "0%"
                target_str = f"{h.target_value} {h.unit or ''}".strip() if h.habit_type == "numeric" else "Checkmark"
                lines.append(
                    f"| #{short_id(h.id)} | {h.name} | {h.habit_type} | {target_str} | {h.frequency} | {tot} | {comp} | {rate} |"
                )
            lines.append("")
            return "\n".join(lines)

        elif mode in ("all", "all_date_range"):
            tasks = self.db.exec(select(Task)).all()
            lines = [
                "---",
                "type: complete_system_export",
                f"generated_at: {now.strftime('%Y-%m-%d %H:%M:%S UTC')}",
                f"date_filter_start: {start_date or 'None'}",
                f"date_filter_end: {end_date or 'None'}",
                "---",
                "",
                "# TimeTrace System-Wide Export",
                "",
            ]

            # 1. Sessions Section
            sess_query = select(SessionModel)
            all_sessions = self.db.exec(sess_query).all()
            filtered_sessions = []
            for s in all_sessions:
                if not s.start_time:
                    continue
                st_str = ensure_utc(s.start_time).strftime("%Y-%m-%d")
                if start_date and st_str < start_date:
                    continue
                if end_date and st_str > end_date:
                    continue
                filtered_sessions.append(s)

            lines.extend(
                [
                    f"## 1. Sessions Log ({len(filtered_sessions)} entries)",
                    "",
                    "| ID | Start Time | End Time | Duration (mins) | Task ID | Tags | Notes |",
                    "|---|---|---|---|---|---|---|",
                ]
            )
            for s in sorted(filtered_sessions, key=lambda x: x.start_time or datetime.min):
                st = ensure_utc(s.start_time).strftime("%Y-%m-%d %H:%M") if s.start_time else "-"
                et = ensure_utc(s.end_time).strftime("%Y-%m-%d %H:%M") if s.end_time else "-"
                dur_m = round((s.duration_seconds or 0) / 60)
                lines.append(
                    f"| #{short_id(s.id)} | {st} | {et} | {dur_m}m | {s.task_id or '-'} | {s.tags or '-'} | {s.notes or '-'} |"
                )

            lines.extend(["", "---", ""])

            # 2. Tasks Section
            lines.extend(
                [
                    f"## 2. Tasks ({len(tasks)} entries)",
                    "",
                    "| ID | Title | Status | Priority | Category | Target Day | Due Day | Tags |",
                    "|---|---|---|---|---|---|---|---|",
                ]
            )
            for t in tasks:
                due_info = t.due_date.strftime("%Y-%m-%d %H:%M") if t.due_date else "-"
                lines.append(
                    f"| #{short_id(t.id)} | {t.title} | {t.status} | {t.priority.upper()} | {t.category} "
                    f"| {t.assigned_date or '-'} | {due_info} | {t.tags or '-'} |"
                )

            lines.extend(["", "---", ""])

            # 3. Habits Section
            habits = self.db.exec(select(Habit)).all()
            lines.extend(
                [
                    f"## 3. Habits ({len(habits)} entries)",
                    "",
                    "| ID | Name | Type | Target | Frequency | Reminder Time |",
                    "|---|---|---|---|---|---|",
                ]
            )
            for h in habits:
                target_str = f"{h.target_value} {h.unit or ''}".strip() if h.habit_type == "numeric" else "Checkmark"
                lines.append(
                    f"| #{short_id(h.id)} | {h.name} | {h.habit_type} | {target_str} | {h.frequency} | {h.reminder_time or '-'} |"
                )

            lines.append("")
            return "\n".join(lines)

        else:
            # Default Mode: "sessions" (Chronological Agenda)
            # Preserve the legacy briefing horizon as well as the bounded plan window. Both
            # reads must agree on whether an occurrence is projected or already a real row.
            with sqlite_read_snapshot(self.db) as reader:
                # Scalar rows stay valid after PostgreSQL commits/expires its ORM identity map.
                sessions = reader.exec(
                    select(
                        SessionModel.task_id,
                        SessionModel.start_time,
                        SessionModel.end_time,
                        SessionModel.tags,
                        SessionModel.notes,
                        SessionModel.kind,
                    )
                ).all()
                tasks_map = dict(reader.exec(select(Task.id, Task.title)).all())
                plans = SessionService(reader).list_planning_plans(now, now + timedelta(days=30))
            today_date = now.date()
            tomorrow_date = today_date + timedelta(days=1)

            group_now: list[dict] = []
            group_later: list[dict] = []
            group_tomorrow: list[dict] = []
            group_upcoming: list[dict] = []

            agenda_records: list[tuple[str | None, datetime, datetime, str, str, str, bool]] = []
            for session in sessions:
                st_utc = ensure_utc(session.start_time)
                et_utc = ensure_utc(session.end_time) if session.end_time else st_utc + timedelta(minutes=15)
                agenda_records.append(
                    (session.task_id, st_utc, et_utc, session.tags, session.notes or "", session.kind, False)
                )
            for plan in plans:
                agenda_records.append(
                    (
                        plan.task_id,
                        plan.start_time,
                        plan.end_time,
                        plan.tags,
                        plan.notes or "",
                        plan.kind,
                        plan.is_virtual,
                    )
                )

            for rec_task_id, st_utc, et_utc, rec_tags, rec_notes, kind, is_virtual in agenda_records:
                st_local = st_utc.astimezone()
                et_local = et_utc.astimezone()
                sess_date = st_local.date()

                title = tasks_map.get(rec_task_id, rec_notes or rec_tags or "Session Log")
                if kind == "scheduled_session":
                    title = f"{title} ({'PROJECTED OCCURRENCE' if is_virtual else 'SCHEDULED SESSION'})"
                elif kind == "recorded_work":
                    title = f"{title} (RECORDED WORK)"

                item = {
                    "title": title,
                    "start_str": st_local.strftime("%H:%M"),
                    "end_str": et_local.strftime("%H:%M"),
                    "date_str": st_local.strftime("%Y-%m-%d"),
                    "tags": rec_tags or "#general",
                    "notes": rec_notes,
                    "in_progress": st_utc <= now < et_utc if kind == "scheduled_session" else st_utc <= now <= et_utc,
                    "is_plan": kind == "scheduled_session",
                }

                if item["in_progress"]:
                    group_now.append(item)
                elif sess_date == today_date and st_utc > now:
                    group_later.append(item)
                elif sess_date == tomorrow_date:
                    group_tomorrow.append(item)
                elif sess_date > tomorrow_date:
                    group_upcoming.append(item)

            lines = [
                "---",
                "type: session_agenda_briefing",
                f"generated_at: {now.strftime('%Y-%m-%d %H:%M:%S UTC')}",
                f"total_sessions: {len(agenda_records)}",
                "---",
                "",
                "# TimeTrace Session Agenda",
                "",
                "## Now",
            ]

            if group_now:
                for item in group_now:
                    marker = "" if item["is_plan"] else " (ACTIVE)"
                    lines.append(
                        f"- [{item['start_str']} - {item['end_str']}] {item['title']} | {item['tags']}{marker}"
                    )
            else:
                lines.append("- No active session running.")

            lines.extend(["", "## Later Today"])
            if group_later:
                for item in sorted(group_later, key=lambda x: x["start_str"]):
                    lines.append(f"- [{item['start_str']} - {item['end_str']}] {item['title']} | {item['tags']}")
            else:
                lines.append("- No remaining sessions scheduled for today.")

            lines.extend(["", f"## Tomorrow ({tomorrow_date.strftime('%Y-%m-%d')})"])
            if group_tomorrow:
                for item in sorted(group_tomorrow, key=lambda x: x["start_str"]):
                    lines.append(f"- [{item['start_str']} - {item['end_str']}] {item['title']} | {item['tags']}")
            else:
                lines.append("- No sessions scheduled for tomorrow.")

            lines.extend(["", "## Upcoming"])
            if group_upcoming:
                if len(group_upcoming) > 15:
                    lines.append(
                        f"Showing 15 of {len(group_upcoming)} upcoming entries; narrow the Calendar view for details."
                    )
                for item in sorted(group_upcoming, key=lambda x: (x["date_str"], x["start_str"]))[:15]:
                    lines.append(
                        f"- [{item['date_str']} {item['start_str']} - {item['end_str']}] {item['title']} | {item['tags']}"
                    )
            else:
                lines.append("- No future upcoming sessions found.")

            lines.append("")
            return "\n".join(lines)
