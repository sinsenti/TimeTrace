"""Reviewed whole-master operations. Following splits are deliberately not performed here."""

import json
from datetime import UTC, datetime

from sqlmodel import select

from timetrace.core.exceptions import ConflictError, GoogleCalendarError, ValidationError
from timetrace.db.models import (
    GoogleCalendarDestination,
    GoogleCalendarSource,
    GooglePlanScopeOverlay,
    GooglePlanSeries,
    ScheduledSession,
    Task,
)
from timetrace.db.session import lock_sqlite_writer
from timetrace.services.google_plan_series_service import check_following_split, native_snapshot
from timetrace.services.google_plan_sync_service import GooglePlanSyncService, fingerprint, plan_context


def material(event):
    result = {k: event.get(k) for k in ("summary", "description", "start", "end", "recurrence", "status")}
    for key in ("start", "end"):
        endpoint = result[key]
        if isinstance(endpoint, dict) and isinstance(endpoint.get("dateTime"), str):
            try:
                value = datetime.fromisoformat(endpoint["dateTime"])
                if value.tzinfo is not None:
                    result[key] = {**endpoint, "dateTime": value.astimezone(UTC).isoformat()}
            except ValueError:
                pass
    rules = result["recurrence"]
    if isinstance(rules, list) and len(rules) == 1 and isinstance(rules[0], str) and rules[0].startswith("RRULE:"):
        result["recurrence"] = ["RRULE:" + ";".join(sorted(rules[0][6:].split(";")))]
    return result


def parse_master_consent(consent_token, now, *, error):
    """Read the exact opaque digest/cutoff format while retaining each operation's error."""
    try:
        digest, stamp = consent_token.split("|")
        cutoff = datetime.fromisoformat(stamp)
        if cutoff.tzinfo is not None or cutoff > now.replace(tzinfo=None):
            raise ValueError
    except ValueError, TypeError:
        raise ConflictError(error, code="google_review_stale") from None
    return digest, cutoff


def master_fields_match(event, patch):
    return material(event) == material({**event, **patch})


def validate_master_offsets(changes):
    if abs(changes.get("offset_seconds", 0)) > 366 * 86400 or changes.get("duration_seconds", 0) > 366 * 86400:
        raise ConflictError("Master timing exceeds the bounded planning limit.", code="google_recurrence_limit")


class GooglePlanMasterService:
    def __init__(self, publication):
        self.publication = publication
        self.google, self.db = publication.google, publication.db

    def active(self, identity):
        link = self.db.get(GooglePlanSeries, identity)
        visible = {p["id"] for p in self.publication.publications()}
        if not link or identity not in visible:
            raise ConflictError("Master is unavailable.", code="google_review_stale")
        destination = self.db.get(GoogleCalendarDestination, link.destination_id)
        if not destination.enabled or destination.role != "plans":
            raise ConflictError("Original Plans generation is disabled.", code="google_destination")
        return link, destination, self.db.get(GoogleCalendarSource, destination.source_id)

    def dependencies(self, link):
        from timetrace.services.correction_guards import check_correction_guard
        from timetrace.services.multiple_timer_service import MultipleTimerService

        task = self.db.get(Task, link.task_id)
        if not task:
            raise ConflictError("Native series was removed.", code="google_series_changed")
        check_correction_guard(self.db, task_ids=[task.id])
        timers = MultipleTimerService(self.db).store.inspect()
        # Whole-master consent fences even a timer associated with an unmaterialized slot.
        pending = timers.get("pending_operation") or {}
        if (pending.get("plan_capture") or {}).get("task_id") == task.id:
            raise ConflictError("Recover accepted capture first.", code="projection_pending")
        if any(timer.get("task_id") == task.id for timer in timers.get("timers", {}).values()):
            raise ConflictError("Finish the series timer before master review.", code="google_plan_review_required")
        native = native_snapshot(self.db, task)
        if len(native["overlays"]) >= 100 or len(native["exceptions"]) > 500:
            raise ConflictError("Master policy/exception limit reached.", code="google_recurrence_limit")
        baseline = json.loads(link.native_json)
        if any(native[key] != baseline[key] for key in ("is_recurring", "rule", "start", "duration", "zone")):
            raise ConflictError("Native recurrence changed.", code="google_series_changed")
        contexts = [
            plan_context(self.db, plan.id)
            for plan in self.db.exec(
                select(ScheduledSession).where(ScheduledSession.task_id == task.id).order_by(ScheduledSession.id)
            )
        ]
        return {"native": native, "contexts": contexts, "timers": timers}

    def scan(self, link, source, token):
        items = self.google.provider.plan_series_events(token, source.calendar_id)
        if any(not isinstance(item, dict) or not isinstance(item.get("id"), str) for item in items):
            raise GoogleCalendarError("Invalid Plans preflight.", code="google_response")
        master = self.google.provider.get_event(token, source.calendar_id, link.event_id)
        if (
            not master
            or master.get("id") != link.event_id
            or not master.get("etag")
            or master.get("status") == "cancelled"
        ):
            raise ConflictError("Master was removed or changed kind.", code="google_recurrence_master_unavailable")
        if not master.get("recurrence") or master.get("recurringEventId"):
            raise ConflictError("Master changed kind.", code="google_recurrence_rule_unsupported")
        fields = GooglePlanSyncService.fields({key: value for key, value in master.items() if key != "recurrence"})
        if not fields or "time" not in fields:
            raise ConflictError("Master is not a timed series.", code="google_recurrence_date_only")
        if any(not master[key].get("timeZone") for key in ("start", "end")):
            raise ConflictError("Master has no named timezone.", code="google_recurrence_timezone_unsupported")
        if any(item.get("status") == "cancelled" and not item.get("recurringEventId") for item in items):
            raise ConflictError(
                "Canceled member has no verifiable series identity.",
                code="google_recurrence_exception_identity_unsupported",
            )
        exceptions = sorted(
            [item for item in items if item.get("recurringEventId") == link.event_id], key=lambda item: item["id"]
        )
        if exceptions:
            raise ConflictError(
                "Provider exceptions require individual review before a whole-master write.",
                code="google_recurrence_provider_exceptions",
            )
        # An absent master in an authoritative list is not a complete preflight.
        listed = [item for item in items if item["id"] == link.event_id]
        if len(listed) != 1 or listed[0] != master:
            raise ConflictError("Master changed during preflight.", code="google_review_stale")
        return master

    def snapshot(self, identity, changes, cutoff=None):
        link, destination, source = self.active(identity)
        if link.state != "saved" or link.mutation_json:
            raise ConflictError("Reconcile the current master operation first.", code="google_plan_review_required")
        token = GooglePlanSyncService(self.publication).authorize(source)
        remote = self.scan(link, source, token)
        lock_sqlite_writer(self.db)
        self.db.expire_all()
        dependencies = self.dependencies(link)
        base = json.loads(link.payload_json)
        if material(remote) != material(base):
            raise ConflictError("Review the changed Google master first.", code="google_series_changed")
        now = self.google.clock().astimezone(UTC).replace(tzinfo=None)
        cutoff = cutoff or now
        if datetime.fromisoformat(base["start"]["dateTime"]).astimezone(UTC).replace(tzinfo=None) <= now:
            raise ConflictError(
                "A whole-master write would affect history.", code="google_recurrence_history_unsupported"
            )
        if set(changes) - {"title", "notes", "start_time", "end_time"}:
            raise ConflictError(
                "Rule changes need anchor-lineage review.", code="google_recurrence_rule_change_unsupported"
            )
        if bool("start_time" in changes) != bool("end_time" in changes):
            raise ValidationError("Provide both master endpoints.")
        proposed, patch, local_changes = dict(remote), {}, {}
        for field, key in (("title", "summary"), ("notes", "description")):
            if field in changes:
                value = (
                    changes[field] if field == "notes" else changes[field] or base.get("summary") or "Scheduled session"
                )
                patch[key] = value
                local_changes[field] = value
        if "start_time" in changes:
            from timetrace.services.session_service import SessionService

            if changes["start_time"] is None or changes["end_time"] is None:
                raise ValidationError("Provide non-null master endpoints.")
            start, end = SessionService._scheduled_interval(changes["start_time"], changes["end_time"])
            if start <= now:
                raise ConflictError("A master may not move into history.", code="google_recurrence_history_unsupported")
            rule = remote["recurrence"][0]
            if remote["start"].get("timeZone") != "UTC" or "BY" in rule:
                raise ConflictError(
                    "Timing change cannot preserve native anchors faithfully.",
                    code="google_recurrence_anchor_mapping_unsupported",
                )
            anchor = link.native_anchor
            local_changes.update(
                offset_seconds=(start - anchor).total_seconds(), duration_seconds=(end - start).total_seconds()
            )
            patch.update(
                start={"dateTime": start.replace(tzinfo=UTC).isoformat(), "timeZone": "UTC"},
                end={"dateTime": end.replace(tzinfo=UTC).isoformat(), "timeZone": "UTC"},
            )
        validate_master_offsets(local_changes)
        proposed.update(patch)
        return link, {
            "link": link.model_dump(mode="json"),
            "destination": destination.model_dump(mode="json"),
            "source": source.model_dump(mode="json"),
            "dependencies": dependencies,
            "remote": remote,
            "proposed": proposed,
            "patch": patch,
            "local_changes": local_changes,
            "cutoff": cutoff.isoformat(),
        }

    def preview(self, identity, changes, scope, propagation):
        check_following_split(scope, propagation)
        if scope != "all" or propagation != "both":
            raise ConflictError(
                "This operation supports All + TimeTrace and Google; following needs a split.",
                code="google_recurrence_scope_unsupported",
            )
        try:
            _, snapshot = self.snapshot(identity, changes)
            return {
                "proposed": snapshot["proposed"],
                "google": snapshot["remote"],
                "preserved_native_exceptions": snapshot["dependencies"]["native"]["exceptions"],
                "preserved_local_overlays": snapshot["dependencies"]["native"]["overlays"],
                "consent_token": fingerprint(snapshot) + "|" + snapshot["cutoff"],
                "disclosure": (
                    "Change only the reviewed master fields and future projections; preserve native "
                    "exceptions, Originals, task metadata and work."
                ),
            }
        finally:
            self.db.rollback()

    def confirm(self, identity, changes, scope, propagation, consent_token, consent):
        if not consent:
            raise ValidationError("Explicit master consent is required.")
        check_following_split(scope, propagation)
        if scope != "all" or propagation != "both":
            raise ConflictError(
                "Only reviewed All + both is supported here.", code="google_recurrence_scope_unsupported"
            )
        digest, cutoff = parse_master_consent(consent_token, self.google.clock(), error="Invalid master preview.")
        link, snapshot = self.snapshot(identity, changes, cutoff)
        if fingerprint(snapshot) != digest:
            raise ConflictError("Master/effects changed. Preview again.", code="google_review_stale")
        link.mutation_json, link.state = json.dumps(snapshot), "update_pending"
        self.db.add(link)
        self.db.commit()
        return self.publication.publications()

    def send_pending(self):
        for link in self.db.exec(
            select(GooglePlanSeries).where(GooglePlanSeries.state.in_(["update_pending", "update_uncertain"]))
        ):
            try:
                if link.occurrence_id:
                    from timetrace.services.google_plan_provider_master_service import GooglePlanProviderMasterService

                    GooglePlanProviderMasterService(self.publication).send(link)
                else:
                    self.send(link)
            except (ConflictError, GoogleCalendarError) as exc:
                self.db.rollback()
                link.error_code = exc.code
                # Preserve the exact intent, especially uncertain provider effects. Never rebase it.
                self.db.add(link)
                self.db.commit()

    def send(self, link):
        _, destination, source = self.active(link.id)
        token = GooglePlanSyncService(self.publication).authorize(source)
        intent = json.loads(link.mutation_json)
        remote = self.scan(link, source, token)
        lock_sqlite_writer(self.db)
        self.db.expire_all()
        if self.dependencies(link) != intent["dependencies"]:
            raise ConflictError("Native master effects changed.", code="google_review_stale")
        uncertain = link.state == "update_uncertain"
        acknowledged = uncertain and master_fields_match(remote, intent["patch"])
        if not acknowledged:
            if remote != intent["remote"]:
                raise ConflictError("Provider changed since consent.", code="google_review_stale")
            link.state = "update_uncertain"
            self.db.commit()
            lock_sqlite_writer(self.db)
            if self.dependencies(link) != intent["dependencies"]:
                raise ConflictError("Native master effects changed.", code="google_review_stale")
            remote = self.google.provider.patch_event(
                token, source.calendar_id, link.event_id, intent["patch"], remote["etag"]
            )
            if not master_fields_match(remote, intent["patch"]):
                raise GoogleCalendarError("Master acknowledgment changed.", code="google_event_changed")
        latest = self.scan(link, source, token)
        if latest != remote:
            raise ConflictError("Master changed after transport.", code="google_review_stale")
        if material(remote) != material(intent["proposed"]):
            raise ConflictError("Unreviewed provider master effects changed.", code="google_review_stale")
        policy = GooglePlanScopeOverlay(
            destination_id=destination.id,
            master_id=link.event_id,
            provider_cutoff=datetime.fromisoformat(intent["cutoff"]),
            native_task_id=link.task_id,
            native_cutoff=datetime.fromisoformat(intent["cutoff"]),
            changes_json=json.dumps(intent["local_changes"]),
            local_only=False,
        )
        self.db.add(policy)
        link.payload_json, link.etag = json.dumps(remote), remote["etag"]
        link.mutation_json, link.state, link.error_code = None, "saved", None
        self.db.add(link)
        self.db.commit()

    def observe_changes(self):
        for link in self.db.exec(
            select(GooglePlanSeries).where(
                GooglePlanSeries.state == "saved",
                GooglePlanSeries.task_id != None,  # noqa: E711
            )
        ):
            try:
                _, _, source = self.active(link.id)
                token = GooglePlanSyncService(self.publication).authorize(source)
                remote = self.google.provider.get_event(token, source.calendar_id, link.event_id)
                if not remote or material(remote) != material(json.loads(link.payload_json)):
                    link.state, link.error_code = "review", "google_series_changed"
                    self.db.add(link)
                    self.db.commit()
            except ConflictError, GoogleCalendarError:
                self.db.rollback()

    def review_snapshot(self, identity, cutoff=None):
        link, destination, source = self.active(identity)
        if link.state not in ("saved", "review", "update_pending", "update_uncertain"):
            raise ConflictError("Reconcile initial master publication first.", code="google_plan_review_required")
        token = GooglePlanSyncService(self.publication).authorize(source)
        remote = self.scan(link, source, token)
        lock_sqlite_writer(self.db)
        self.db.expire_all()
        dependencies = self.dependencies(link)
        base = json.loads(link.payload_json)
        # Rule/zone or kind changes cannot be represented by the native anchor-preserving overlays.
        if material(remote)["recurrence"] != material(base)["recurrence"] or any(
            remote[key].get("timeZone") != base[key].get("timeZone") for key in ("start", "end")
        ):
            raise ConflictError(
                "Changed rule/timezone cannot preserve native anchor lineage.",
                code="google_recurrence_rule_change_unsupported",
            )
        fields = GooglePlanSyncService.fields({key: value for key, value in remote.items() if key != "recurrence"})
        if fields is None or "time" not in fields:
            raise ConflictError("Master is not a timed series.", code="google_recurrence_rule_unsupported")
        changes = {}
        for field, key in (("title", "summary"), ("notes", "description")):
            if remote.get(key) != base.get(key):
                changes[field] = fields[field]
        if any(remote[key] != base[key] for key in ("start", "end")):
            if remote["start"].get("timeZone") != "UTC" or "BY" in remote["recurrence"][0]:
                raise ConflictError(
                    "Timing change cannot preserve native anchors.", code="google_recurrence_anchor_mapping_unsupported"
                )
            start, end = [datetime.fromisoformat(value).replace(tzinfo=None) for value in fields["time"]]
            if start <= self.google.clock().replace(tzinfo=None):
                raise ConflictError("Master timing includes history.", code="google_recurrence_history_unsupported")
            anchor = link.native_anchor
            changes.update(
                offset_seconds=(start - anchor).total_seconds(), duration_seconds=(end - start).total_seconds()
            )
        validate_master_offsets(changes)
        return link, {
            "link": link.model_dump(mode="json"),
            "destination": destination.model_dump(mode="json"),
            "source": source.model_dump(mode="json"),
            "dependencies": dependencies,
            "remote": remote,
            "changes": changes,
            "cutoff": (cutoff or self.google.clock().replace(tzinfo=None)).isoformat(),
        }

    def review_preview(self, identity):
        try:
            _, snapshot = self.review_snapshot(identity)
            return {
                "google": snapshot["remote"],
                "changes": snapshot["changes"],
                "pending_intent": snapshot["link"]["mutation_json"],
                "preserved_native_exceptions": snapshot["dependencies"]["native"]["exceptions"],
                "preserved_local_overlays": snapshot["dependencies"]["native"]["overlays"],
                "consent_token": fingerprint(snapshot) + "|" + snapshot["cutoff"],
                "disclosure": (
                    "Accept only the reviewed future master effects; preserve local exceptions, Originals and work."
                ),
            }
        finally:
            self.db.rollback()

    def accept_review(self, identity, consent_token, consent):
        if not consent:
            raise ValidationError("Explicit master review consent is required.")
        digest, cutoff = parse_master_consent(
            consent_token, self.google.clock(), error="Invalid master review preview."
        )
        link, snapshot = self.review_snapshot(identity, cutoff)
        if fingerprint(snapshot) != digest:
            raise ConflictError("Master/dependencies changed. Review again.", code="google_review_stale")
        self.db.add(
            GooglePlanScopeOverlay(
                destination_id=link.destination_id,
                master_id=link.event_id,
                provider_cutoff=cutoff,
                native_task_id=link.task_id,
                native_cutoff=cutoff,
                changes_json=json.dumps(snapshot["changes"]),
                local_only=False,
            )
        )
        link.payload_json, link.etag = json.dumps(snapshot["remote"]), snapshot["remote"]["etag"]
        link.state, link.error_code, link.mutation_json = "saved", None, None
        self.db.add(link)
        self.db.commit()
        return self.publication.publications()
