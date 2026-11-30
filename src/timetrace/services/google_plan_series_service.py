"""Destination-bound native masters. Never allocate a scheduled row for a projection."""

import json
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlmodel import select

from timetrace.core.exceptions import ConflictError, GoogleCalendarError
from timetrace.db.models import (
    GoogleCalendarConnection,
    GoogleCalendarDestination,
    GoogleCalendarSource,
    GooglePlanScopeOverlay,
    GooglePlanSeries,
    RecurrenceException,
    Task,
    generate_uuid7,
)


def check_following_split(scope, propagation):
    """An event If-Match cannot fence independently edited instances in a series split."""
    if scope == "following" and propagation == "both":
        raise ConflictError(
            "Google cannot condition a series split on an unchanged exception set. "
            "A complete scan and master ETag cannot prevent losing a concurrent instance edit. "
            "Use TimeTrace only or edit individual occurrences instead.",
            code="google_recurrence_split_atomicity_unsupported",
        )


def native_snapshot(db, task):
    return {
        "task_id": task.id,
        "title": task.title,
        "is_recurring": task.is_recurring,
        "rule": task.recurrence_rrule,
        "start": task.recurrence_dtstart.isoformat() if task.recurrence_dtstart else None,
        "duration": task.recurrence_duration_minutes,
        "zone": task.recurrence_timezone,
        "exceptions": [
            e.model_dump(mode="json")
            for e in db.exec(
                select(RecurrenceException)
                .where(RecurrenceException.task_id == task.id)
                .order_by(RecurrenceException.id)
            )
        ],
        "overlays": [
            e.model_dump(mode="json")
            for e in db.exec(
                select(GooglePlanScopeOverlay)
                .where(GooglePlanScopeOverlay.native_task_id == task.id)
                .order_by(GooglePlanScopeOverlay.id)
            )
        ],
    }


def native_master(snapshot, now):
    """Translate only a faithful future master; exceptions require separate provider operations."""
    if snapshot["exceptions"]:
        return None, "google_recurrence_native_exceptions"
    if snapshot["overlays"]:
        return None, "google_recurrence_local_overlays"
    if not snapshot["is_recurring"] or not snapshot["rule"] or not snapshot["start"]:
        return None, "google_recurrence_master_unavailable"
    start = datetime.fromisoformat(snapshot["start"])
    zone = ZoneInfo(snapshot["zone"])
    left = start.replace(tzinfo=UTC).astimezone(zone)
    right = (start.replace(tzinfo=UTC) + timedelta(minutes=snapshot["duration"])).astimezone(zone)
    from dateutil.rrule import rrulestr
    from dateutil.tz import datetime_ambiguous, datetime_exists

    rule = snapshot["rule"].strip().upper().removeprefix("RRULE:")
    try:
        chunks = [part.split("=", 1) for part in rule.split(";")]
        parts = dict(chunks)
    except ValueError:
        return None, "google_recurrence_rule_unsupported"
    if len(parts) != len(chunks):
        return None, "google_recurrence_rule_unsupported"
    allowed = {"FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "BYSETPOS", "WKST"}
    if (
        set(parts) - allowed
        or parts.get("FREQ") not in ("DAILY", "WEEKLY", "MONTHLY", "YEARLY")
        or {"COUNT", "UNTIL"} <= set(parts)
    ):
        return None, "google_recurrence_rule_unsupported"
    native_rule = rrulestr(rule, dtstart=left.replace(tzinfo=None))
    first = next(iter(native_rule), None)
    now_local = now.astimezone(zone).replace(tzinfo=None)
    if first is None:
        return None, "google_recurrence_no_upcoming"
    if first <= now_local:
        if set(parts) - {"FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "WKST"} or parts["FREQ"] not in (
            "DAILY",
            "WEEKLY",
        ):
            return None, "google_recurrence_history_rule_unsupported"
        if "COUNT" in parts:
            if int(parts["COUNT"]) > 500:
                return None, "google_recurrence_limit"
            remaining = [tick for tick in native_rule if tick > now_local]
            first = remaining[0] if remaining else None
            parts["COUNT"] = str(len(remaining))
        else:
            first = native_rule.after(now_local, inc=False)
        if first is None:
            return None, "google_recurrence_no_upcoming"
    left = first.replace(tzinfo=zone)
    right = (left.astimezone(UTC) + timedelta(minutes=snapshot["duration"])).astimezone(zone)
    if snapshot["zone"] != "UTC":
        if not ({"COUNT", "UNTIL"} & set(parts)):
            return None, "google_recurrence_timezone_unbounded"
        ticks = rrulestr(";".join(f"{key}={value}" for key, value in parts.items()), dtstart=left.replace(tzinfo=None))
        for index, tick in enumerate(ticks):
            if index == 500:
                return None, "google_recurrence_limit"
            finish = tick + timedelta(minutes=snapshot["duration"])
            if (
                any(not datetime_exists(value, zone) or datetime_ambiguous(value, zone) for value in (tick, finish))
                or tick.replace(tzinfo=zone).utcoffset() != finish.replace(tzinfo=zone).utcoffset()
            ):
                return None, "google_recurrence_dst_unsupported"
    if "UNTIL" in parts:
        until = datetime.strptime(parts["UNTIL"], "%Y%m%dT%H%M%S")
        if not datetime_exists(until, zone) or datetime_ambiguous(until, zone):
            return None, "google_recurrence_dst_unsupported"
        parts["UNTIL"] = until.replace(tzinfo=zone).astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
    rule = ";".join(f"{key}={value}" for key, value in parts.items())
    return {
        "summary": snapshot["title"],
        "description": None,
        "start": {"dateTime": left.isoformat(), "timeZone": snapshot["zone"]},
        "end": {"dateTime": right.isoformat(), "timeZone": snapshot["zone"]},
        "recurrence": ["RRULE:" + rule],
    }, None


class GooglePlanSeriesService:
    def __init__(self, publication):
        self.publication = publication
        self.google, self.db = publication.google, publication.db

    def candidates(self):
        eligible, unsupported = [], []
        tasks = self.db.exec(select(Task).where(Task.is_recurring == True).order_by(Task.id))  # noqa: E712
        for task in tasks:
            if self.db.exec(select(GooglePlanSeries.id).where(GooglePlanSeries.task_id == task.id)).first():
                continue
            snapshot = native_snapshot(self.db, task)
            payload, reason = native_master(snapshot, self.google.clock())
            if reason:
                unsupported.append({"task_id": task.id, "reason": reason})
            else:
                eligible.append({"task_id": task.id, "native": snapshot, "payload": payload})
        if len(eligible) + len(unsupported) > 500:
            raise ConflictError("Series preview exceeds 500 masters.", code="google_recurrence_limit")
        return eligible, unsupported

    @staticmethod
    def stage(db, destination, candidate):
        identity = generate_uuid7()
        payload = {
            **candidate["payload"],
            "id": identity.replace("-", ""),
            "extendedProperties": {"private": {"timetracePublication": identity}},
        }
        db.add(
            GooglePlanSeries(
                id=identity,
                task_id=candidate["task_id"],
                destination_id=destination.id,
                event_id=payload["id"],
                payload_json=json.dumps(payload),
                native_json=json.dumps(candidate["native"]),
                native_anchor=datetime.fromisoformat(payload["start"]["dateTime"]).astimezone(UTC).replace(tzinfo=None),
            )
        )

    def publications(self):
        connection = self.google._connection()
        if not connection or not connection.account_id:
            return []
        return [
            {
                "id": link.id,
                "series_task_id": link.task_id,
                "master_occurrence_id": link.occurrence_id,
                "event_id": link.event_id,
                "destination_id": destination.id,
                "destination_enabled": destination.enabled,
                "role": destination.role,
                "account_id": source.account_id,
                "calendar_id": source.calendar_id,
                "calendar_name": source.name,
                "state": link.state,
                "error_code": link.error_code,
                "etag": link.etag,
            }
            for link, destination, source in self.db.exec(
                select(GooglePlanSeries, GoogleCalendarDestination, GoogleCalendarSource)
                .join(GoogleCalendarDestination, GooglePlanSeries.destination_id == GoogleCalendarDestination.id)
                .join(GoogleCalendarSource, GoogleCalendarDestination.source_id == GoogleCalendarSource.id)
                .where(GoogleCalendarSource.account_id == connection.account_id)
                .order_by(GooglePlanSeries.id)
            )
        ]

    @staticmethod
    def matches(event, expected):
        if event.get("status") == "cancelled" or any(
            event.get(key) != expected.get(key) for key in ("id", "summary", "description", "extendedProperties")
        ):
            return False
        try:
            for key in ("start", "end"):
                actual, desired = event[key], expected[key]
                if actual.get("timeZone") != desired.get("timeZone") or datetime.fromisoformat(
                    actual["dateTime"]
                ) != datetime.fromisoformat(desired["dateTime"]):
                    return False
            rules = event["recurrence"], expected["recurrence"]
            if any(len(value) != 1 or not value[0].startswith("RRULE:") for value in rules):
                return False
            return sorted(rules[0][0][6:].split(";")) == sorted(rules[1][0][6:].split(";"))
        except KeyError, ValueError, TypeError:
            return False

    def send_pending(self):
        from timetrace.services.google_plan_sync_service import GooglePlanSyncService

        connection, _ = self.google._connected()
        if connection.paused:
            return
        for link in self.db.exec(select(GooglePlanSeries).where(GooglePlanSeries.state.in_(["pending", "uncertain"]))):
            if link.next_attempt and link.next_attempt > self.google.clock().replace(tzinfo=None):
                continue
            destination = self.db.get(GoogleCalendarDestination, link.destination_id)
            source = self.db.get(GoogleCalendarSource, destination.source_id)
            if not destination.enabled or destination.role != "plans" or source.account_id != connection.account_id:
                continue
            try:
                token = GooglePlanSyncService(self.publication).authorize(source)
                expected = json.loads(link.payload_json)
                event = self.google.provider.get_event(token, source.calendar_id, link.event_id)
                if event is None:
                    task = self.db.get(Task, link.task_id)
                    if not task or native_snapshot(self.db, task) != json.loads(link.native_json):
                        raise GoogleCalendarError(
                            "Native series changed before publication.", code="google_series_changed"
                        )
                    if datetime.fromisoformat(expected["start"]["dateTime"]) <= self.google.clock():
                        raise GoogleCalendarError(
                            "Series elapsed before first publication.", code="google_plan_elapsed"
                        )
                    link.state = "uncertain"
                    self.db.commit()
                    event = self.google.provider.insert_event(token, source.calendar_id, expected)
                if event.get("extendedProperties", {}).get("private", {}).get("timetracePublication") != link.id:
                    raise GoogleCalendarError("Master identity changed.", code="google_identity_conflict")
                if not self.matches(event, expected):
                    raise GoogleCalendarError("Master changed; review required.", code="google_event_changed")
                link.payload_json = json.dumps(event)
                link.state, link.etag, link.error_code, link.next_attempt = "saved", event.get("etag"), None, None
            except (GoogleCalendarError, ConflictError) as exc:
                link.error_code = exc.code
                if exc.code in (
                    "google_series_changed",
                    "google_identity_conflict",
                    "google_event_changed",
                    "google_plan_elapsed",
                ):
                    link.state = "review"
                link.next_attempt = self.google.clock().replace(tzinfo=None) + timedelta(minutes=1)
            self.db.add(link)
            self.db.commit()


def stage_new_series_publication(db, task):
    """New-series opt-in only; no transport or separate transaction."""
    if not task.is_recurring or db.exec(select(GooglePlanSeries.id).where(GooglePlanSeries.task_id == task.id)).first():
        return
    connection = db.exec(select(GoogleCalendarConnection)).first()
    if not connection or not connection.credentials_encrypted:
        return
    destination = db.exec(
        select(GoogleCalendarDestination)
        .join(GoogleCalendarSource)
        .where(
            GoogleCalendarDestination.role == "plans",
            GoogleCalendarDestination.enabled == True,  # noqa: E712
            GoogleCalendarSource.account_id == connection.account_id,
        )
    ).first()
    if not destination:
        return
    snapshot = native_snapshot(db, task)
    payload, reason = native_master(snapshot, datetime.now(UTC))
    if reason is None:
        GooglePlanSeriesService.stage(db, destination, {"task_id": task.id, "native": snapshot, "payload": payload})


def native_master_link(db, source_id, master_id):
    """Include disabled generations: replacement never reimports an old native master."""
    return db.exec(
        select(GooglePlanSeries)
        .join(GoogleCalendarDestination)
        .where(
            GoogleCalendarDestination.source_id == source_id,
            GooglePlanSeries.event_id == master_id,
            GooglePlanSeries.task_id != None,  # noqa: E711
        )
    ).first()


def cache_native_instance(recurrence, destination, event, series, master):
    """Link independently changed instances at native anchors, never duplicate ordinary expansions."""
    from timetrace.core.exceptions import EntityNotFoundError, ValidationError
    from timetrace.core.recurrence import format_occurrence_id
    from timetrace.db.models import GooglePlanOccurrence, GooglePlanPublication, ScheduledSession
    from timetrace.db.session import lock_sqlite_writer
    from timetrace.interfaces.api.schemas import ScheduledOccurrenceUpdate
    from timetrace.services.correction_guards import check_correction_guard
    from timetrace.services.google_plan_master_service import material
    from timetrace.services.google_plan_recurrence_service import occurrence_fields
    from timetrace.services.google_plan_scope_service import native_fields
    from timetrace.services.google_plan_sync_service import GooglePlanSyncService, plan_context
    from timetrace.services.session_service import SessionService

    db = recurrence.db
    if series.state != "saved" or series.mutation_json:
        return  # A pending/broad master change is not an isolated instance change.
    agreed = json.loads(series.payload_json)
    if material(master or {}) != material(agreed):
        return
    try:
        anchor = datetime.fromisoformat(event["originalStartTime"]["dateTime"])
        if anchor.tzinfo is None:
            raise ValueError
        anchor = anchor.astimezone(UTC).replace(tzinfo=None)
    except KeyError, ValueError, TypeError:
        raise GoogleCalendarError("Native instance anchor unavailable.", code="google_response") from None
    left = datetime.fromisoformat(agreed["start"]["dateTime"])
    duration = datetime.fromisoformat(agreed["end"]["dateTime"]) - left
    baseline = {
        **{key: value for key, value in agreed.items() if key != "recurrence"},
        "id": event["id"],
        "recurringEventId": series.event_id,
        "originalStartTime": event["originalStartTime"],
        "start": {"dateTime": anchor.replace(tzinfo=UTC).isoformat()},
        "end": {"dateTime": (anchor.replace(tzinfo=UTC) + duration).isoformat()},
    }
    lock_sqlite_writer(db)
    known = db.exec(
        select(GooglePlanOccurrence).where(
            GooglePlanOccurrence.destination_id == destination.id,
            GooglePlanOccurrence.event_id == event["id"],
        )
    ).first()
    if known:
        if known.anchor != anchor or known.master_id != series.event_id:
            known.read_only_reason = "google_recurrence_anchor_changed"
            db.add(known)
            return
        known.event_json = json.dumps(event)
        db.add(known)
        if known.plan_id or known.local_only:
            return
        if occurrence_fields(event) == occurrence_fields(baseline):
            db.delete(known)  # An unaccepted provider change was withdrawn; keep the native projection.
            return
    elif occurrence_fields(event) == occurrence_fields(baseline):
        return
    native_anchor = anchor - (left.astimezone(UTC).replace(tzinfo=None) - series.native_anchor)
    service = SessionService(db)
    task = db.get(Task, series.task_id)
    if not service.recurrence.occurrence_exists(task, native_anchor):
        raise GoogleCalendarError("Native instance mapping changed.", code="google_recurrence_anchor_changed")
    identity = format_occurrence_id(series.task_id, native_anchor)
    exception = service.recurrence.get_exception(series.task_id, native_anchor)
    row = known or GooglePlanOccurrence(
        destination_id=destination.id,
        event_id=event["id"],
        master_id=series.event_id,
        anchor=anchor,
        event_json=json.dumps(event),
        master_json=json.dumps(master),
    )
    row.read_only_reason = None
    if exception:
        # Preexisting skips and overrides are native choices, not routine sync authority.
        row.plan_id = exception.scheduled_session_id
        if row.plan_id:
            plan = db.get(ScheduledSession, row.plan_id)
            _, policy = native_fields(db, series.task_id, native_anchor, native_anchor + duration)
            row.local_only = bool(policy) or GooglePlanSyncService(recurrence.publication).local_fields(
                plan, occurrence_fields(baseline)
            ) != occurrence_fields(baseline)
            row.local_overlay_id = policy
        else:
            row.local_only = True
            row.read_only_reason = "google_recurrence_native_exception"
    else:
        try:
            occurrence = service.recurrence.projected_occurrence(identity, planning=True)
            context = plan_context(db, identity)
            if context["unfinished_timers"] or context.get("pending_capture_operation_id"):
                raise ConflictError("Recover native capture first.", code="projection_pending")
            check_correction_guard(db, plan_ids=[identity], task_ids=[series.task_id])
            effective, policy = native_fields(db, series.task_id, occurrence.start_utc, occurrence.end_utc)
        except (ConflictError, EntityNotFoundError, ValidationError) as exc:
            row.read_only_reason = (
                "google_recurrence_native_history" if isinstance(exc, EntityNotFoundError) else exc.code
            )
        else:
            plan = service._materialize_scheduled_occurrence(
                identity,
                ScheduledOccurrenceUpdate(
                    start_time=effective["time"][0],
                    end_time=effective["time"][1],
                    expected_projection_revision=occurrence.projection_revision,
                ),
                resize_series=False,
                commit=False,
            )
            row.plan_id = plan.id
            row.local_only, row.local_overlay_id = bool(policy), policy
    if row.plan_id:
        existing = db.exec(
            select(GooglePlanPublication).where(
                GooglePlanPublication.plan_id == row.plan_id,
            )
        ).first()
        if existing:
            row.read_only_reason = "google_plan_review_required"
            row.plan_id = None
        else:
            db.add(
                GooglePlanPublication(
                    plan_id=row.plan_id,
                    destination_id=destination.id,
                    event_id=event["id"],
                    origin="native",
                    payload_json=json.dumps(baseline),
                    state="saved",
                    etag=baseline.get("etag"),
                )
            )
    db.add(row)
    db.flush()
