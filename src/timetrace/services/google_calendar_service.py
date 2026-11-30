"""Google connection and ordinary context; opt-in publication is delegated separately."""

import base64
import hashlib
import json
import secrets
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlmodel import Session, and_, or_, select

from timetrace.core.ai.secrets import decrypt_secret, encrypt_secret
from timetrace.core.exceptions import ConflictError, GoogleCalendarError, ValidationError
from timetrace.db.models import (
    GoogleCalendarConnection,
    GoogleCalendarDestination,
    GoogleCalendarSource,
    GoogleImportedEvent,
    GooglePlanOccurrence,
    GooglePlanPublication,
    GoogleWorkPublication,
)
from timetrace.db.session import lock_sqlite_writer
from timetrace.services.google_calendar_provider import READ_SCOPE, WRITE_SCOPE, GoogleCalendarProvider


class GoogleCalendarService:
    def __init__(self, db: Session, provider: GoogleCalendarProvider, clock=None):
        self.db = db
        self.provider = provider
        self.clock = clock or (lambda: datetime.now(UTC))

    def work_review(self):
        from timetrace.services.google_work_review_service import GoogleWorkReviewService

        return GoogleWorkReviewService(self)

    def publication(self):
        from timetrace.services.google_publication_service import GooglePublicationService

        return GooglePublicationService(self)

    def _connection(self):
        return self.db.exec(select(GoogleCalendarConnection).where(GoogleCalendarConnection.slot == 1)).first()

    def status(self):
        connection = self._connection()
        credentials = (
            self._decrypt(connection.credentials_encrypted) if connection and connection.credentials_encrypted else None
        )
        return {
            "connected": credentials is not None,
            "account": {"id": connection.account_id, "email": connection.email} if credentials else None,
            "granted_scopes": credentials["scopes"] if credentials else [],
            "roles": {
                role: any(d.role == role for d in self.publication().destinations())
                for role in ("plans", "recorded_work")
            },
            "paused": connection.paused if connection else False,
            "window": {
                "days_back": connection.days_back if connection else 30,
                "days_ahead": connection.days_ahead if connection else 90,
            },
            "calendars": [self._source_response(s) for s in self._sources(connection.account_id)] if connection else [],
        }

    @staticmethod
    def _decrypt(value):
        try:
            return json.loads(decrypt_secret(value))
        except Exception:
            raise GoogleCalendarError("Google credentials unavailable. Reconnect.", code="google_credentials") from None

    def begin_connection(self, role=None, source_id=None):
        lock_sqlite_writer(self.db)
        connection = self._connection()
        if connection and connection.credentials_encrypted and role is None:
            raise ConflictError("Google is already connected.", code="google_connected")
        state = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(64)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        if role is not None:
            self.publication().source(role, source_id)
            if connection.paused:
                raise ConflictError("Resume before requesting write consent.", code="google_paused")
        url = (
            self.provider.authorization_url(state, challenge, writable=True)
            if role
            else self.provider.authorization_url(state, challenge)
        )
        if connection is None:
            connection = GoogleCalendarConnection()
            self.db.add(connection)
        connection.pending_encrypted = encrypt_secret(
            json.dumps(
                {
                    "role": role,
                    "source_id": source_id,
                    "account_id": connection.account_id if role else None,
                    "state": state,
                    "verifier": verifier,
                    "expires_at": (self.clock() + timedelta(minutes=10)).timestamp(),
                }
            )
        )
        self.db.commit()
        return {"authorization_url": url}

    def complete_connection(self, state: str, code: str):
        lock_sqlite_writer(self.db)
        connection = self._connection()
        pending = self._decrypt(connection.pending_encrypted) if connection and connection.pending_encrypted else None
        if (
            not pending
            or not secrets.compare_digest(pending.get("state", ""), state)
            or pending.get("expires_at", 0) <= self.clock().timestamp()
        ):
            raise ValidationError(
                "Google consent expired or state did not match. Start connection again.", code="google_consent"
            )
        if connection.paused:
            raise ConflictError("Resume before completing Google consent.", code="google_paused")
        # Consume consent once, including a failed exchange; never replay a code after an uncertain send.
        exchange_id = secrets.token_urlsafe(32)
        connection.pending_encrypted = encrypt_secret(json.dumps({"exchange_id": exchange_id}))
        self.db.commit()
        token = self.provider.exchange(code, pending["verifier"])
        scopes = sorted(set(token.get("scope", "").split()))
        if READ_SCOPE not in scopes or not token.get("access_token") or not token.get("refresh_token"):
            raise ValidationError(
                "Read-only calendar access and offline consent are required. Connect again.", code="google_grant"
            )
        if pending.get("role") and WRITE_SCOPE not in scopes:
            raise ValidationError("Owned-event write consent was not granted.", code="google_write_consent")
        account = self.provider.account(token["access_token"])
        if not account.get("sub") or not account.get("email"):
            raise GoogleCalendarError("Google account identity unavailable. Connect again.", code="google_identity")
        lock_sqlite_writer(self.db)
        connection = self._connection()
        if pending.get("role"):
            if (
                not connection.credentials_encrypted
                or account["sub"] != pending["account_id"]
                or connection.account_id != pending["account_id"]
            ):
                raise ConflictError("Write consent must use the connected account.", code="google_account_mismatch")
            self.publication().source(pending["role"], pending["source_id"])
        elif connection.credentials_encrypted:
            raise ConflictError("Google is already connected.", code="google_connected")
        current = self._decrypt(connection.pending_encrypted) if connection.pending_encrypted else {}
        if current.get("exchange_id") != exchange_id:
            raise ConflictError(
                "Google consent was superseded. Complete the latest connection.", code="google_consent_stale"
            )
        connection.pending_encrypted = None
        connection.paused = False
        connection.account_id = account["sub"]
        connection.email = account["email"]
        connection.credentials_encrypted = encrypt_secret(
            json.dumps(
                {
                    "access_token": token["access_token"],
                    "refresh_token": token["refresh_token"],
                    "scopes": scopes,
                    "expires_at": self.clock().timestamp() + token.get("expires_in", 3600),
                }
            )
        )
        self.db.commit()
        return self.status()

    def _connected(self):
        connection = self._connection()
        if not connection or not connection.credentials_encrypted:
            raise ConflictError("Connect Google first.", code="google_disconnected")
        return connection, self._decrypt(connection.credentials_encrypted)

    def _authorized(self):
        connection, credentials = self._connected()
        if credentials["expires_at"] > self.clock().timestamp() + 60:
            return connection, credentials
        # Serialize renewal so a rotated refresh token cannot be overwritten by an older one.
        lock_sqlite_writer(self.db)
        connection, credentials = self._connected()
        if credentials["expires_at"] <= self.clock().timestamp() + 60:
            token = self.provider.refresh(credentials["refresh_token"])
            scopes = sorted(set(token.get("scope", " ".join(credentials["scopes"])).split()))
            if not token.get("access_token") or READ_SCOPE not in scopes:
                raise GoogleCalendarError("Read-only Google grant unavailable. Reconnect.", code="google_grant")
            credentials.update(
                {
                    "access_token": token["access_token"],
                    "refresh_token": token.get("refresh_token", credentials["refresh_token"]),
                    "scopes": scopes,
                    "expires_at": self.clock().timestamp() + token.get("expires_in", 3600),
                }
            )
            connection.credentials_encrypted = encrypt_secret(json.dumps(credentials))
            self.db.commit()
        return connection, credentials

    def _sources(self, account_id):
        return list(
            self.db.exec(
                select(GoogleCalendarSource)
                .where(GoogleCalendarSource.account_id == account_id)
                .order_by(GoogleCalendarSource.id)
            )
        )

    @staticmethod
    def _source_response(source):
        return {
            "id": source.id,
            "account_id": source.account_id,
            "calendar_id": source.calendar_id,
            "name": source.name,
            "access_role": source.access_role,
            "selected": source.selected,
            "stale": source.stale,
            "last_success": public_time(source.last_success),
            "error_code": source.error_code,
            "recovery": "reconnect"
            if source.error_code in ("google_access", "google_grant", "google_credentials")
            else "retry"
            if source.error_code
            else None,
            "next_attempt": public_time(source.next_attempt),
            "coverage_start": public_time(source.coverage_start),
            "coverage_end": public_time(source.coverage_end),
            "query_start": public_time(source.query_start),
            "query_end": public_time(source.query_end),
        }

    def discover(self):
        connection, _ = self._connected()
        if connection.paused:
            return {
                "account": self.status()["account"],
                "calendars": [self._source_response(s) for s in self._sources(connection.account_id)],
            }
        connection, credentials = self._authorized()
        account_id = connection.account_id
        items = self.provider.calendars(credentials["access_token"])
        lock_sqlite_writer(self.db)
        existing = {s.calendar_id: s for s in self._sources(account_id)}
        found = set()
        for item in items:
            if item.get("deleted"):
                continue
            calendar_id = item["id"]
            found.add(calendar_id)
            source = existing.get(calendar_id)
            if source is None:
                source = GoogleCalendarSource(
                    account_id=account_id,
                    calendar_id=calendar_id,
                    name=item.get("summary", "Calendar"),
                    access_role=item["accessRole"],
                )
                self.db.add(source)
            source.name = item.get("summary", "Calendar")
            source.access_role = item["accessRole"]
        for calendar_id, source in existing.items():
            if calendar_id not in found:
                source.stale = True
                source.error_code = "google_access"
        self.db.commit()
        return {
            "account": self.status()["account"],
            "calendars": [self._source_response(s) for s in self._sources(account_id)],
        }

    def select_sources(self, source_ids: list[str]):
        lock_sqlite_writer(self.db)
        connection, _ = self._connected()
        sources = self._sources(connection.account_id)
        if set(source_ids) - {s.id for s in sources}:
            raise ValidationError("Select only discovered calendars for the connected account.", code="google_source")
        for source in sources:
            source.selected = source.id in source_ids
        self.db.commit()
        return {"calendars": [self._source_response(s) for s in sources]}

    def _window(self, start=None, end=None):
        now = self.clock()
        connection = self._connection()
        start = start or now - timedelta(days=connection.days_back if connection else 30)
        end = end or now + timedelta(days=connection.days_ahead if connection else 90)
        if start.tzinfo is None or end.tzinfo is None:
            raise ValidationError("Google event bounds require timezone offsets.")
        start, end = start.astimezone(UTC), end.astimezone(UTC)
        if end <= start or end - start > timedelta(days=400):
            raise ValidationError("Google event bounds must be positive and at most 400 days.")
        return start, end

    @staticmethod
    def _instant(value):
        instant = datetime.fromisoformat(value["dateTime"])
        if instant.tzinfo is None:
            instant = instant.replace(tzinfo=ZoneInfo(value["timeZone"]))
        return instant.astimezone(UTC).replace(tzinfo=None)

    @classmethod
    def _event_values(cls, item):
        if item.get("status") == "cancelled":
            return None
        attendees = item.get("attendees", [])
        if (
            not isinstance(attendees, list)
            or any(not isinstance(a, dict) for a in attendees)
            or any(
                item.get(field) is not None and not isinstance(item[field], str)
                for field in ("summary", "description", "recurringEventId")
            )
        ):
            raise GoogleCalendarError("Invalid Google event details. Retry.", code="google_response")
        if any(a.get("self") and a.get("responseStatus") == "declined" for a in attendees):
            return None
        try:
            # Google expands recurrence in the bounded request; never approximate a master locally.
            if item.get("recurrence"):
                raise ValueError
            start_value, end_value = item["start"], item["end"]
            values = {
                "title": item.get("summary") or "Busy",
                "description": item.get("description"),
                "start_time": None,
                "end_time": None,
                "start_date": None,
                "end_date": None,
                "recurring_event_id": item.get("recurringEventId"),
                "original_start_time": None,
                "original_start_date": None,
            }
            if "date" in start_value and "date" in end_value:
                start, end = date.fromisoformat(start_value["date"]), date.fromisoformat(end_value["date"])
                values.update(start_date=start, end_date=end)
            else:
                start, end = cls._instant(start_value), cls._instant(end_value)
                values.update(start_time=start, end_time=end)
            if end <= start:
                raise ValueError
            if values["recurring_event_id"]:
                anchor = item["originalStartTime"]
                if "date" in anchor:
                    values["original_start_date"] = date.fromisoformat(anchor["date"])
                else:
                    values["original_start_time"] = cls._instant(anchor)
            return values
        except KeyError, TypeError, ValueError, ZoneInfoNotFoundError:
            raise GoogleCalendarError("Invalid Google event interval. Retry.", code="google_response") from None

    def set_paused(self, paused):
        lock_sqlite_writer(self.db)
        connection, _ = self._connected()
        connection.paused = paused
        self.db.commit()
        return self.status()

    def disconnect(self):
        lock_sqlite_writer(self.db)
        connection = self._connection()
        if connection:
            self.publication().disable_all()
            connection.credentials_encrypted = None
            connection.pending_encrypted = None
            connection.paused = False
            self.db.commit()
        return self.status()

    def configure_window(self, days_back, days_ahead):
        if days_back < 0 or days_ahead < 1 or days_back + days_ahead > 400:
            raise ValidationError("Google display window must be positive and at most 400 days.")
        lock_sqlite_writer(self.db)
        connection, _ = self._connected()
        connection.days_back, connection.days_ahead = days_back, days_ahead
        for source in self._sources(connection.account_id):
            source.coverage_start = source.coverage_end = None
            source.next_attempt = None
        self.db.commit()
        return self.status()

    def retry(self, source_id):
        connection, _ = self._connected()
        source = next((s for s in self._sources(connection.account_id) if s.id == source_id and s.selected), None)
        if source is None:
            raise ValidationError("Retry only a selected source belonging to this account.", code="google_source")
        source.next_attempt = None
        self.db.commit()
        return self.sync(source_id=source_id)

    def sync(self, *, automatic=False, startup=False, source_id=None):
        self.db.expire_all()
        connection, _ = self._connected()
        if connection.paused:
            return {"paused": True, "calendars": []}
        start, end = self._window()
        outcomes = []
        for source in self._sources(connection.account_id):
            if not source.selected or source_id is not None and source.id != source_id:
                continue
            now = self.clock().astimezone(UTC).replace(tzinfo=None)
            if (
                source.next_attempt
                and source.next_attempt > now
                and (automatic and not startup or source.failure_count)
            ):
                outcomes.append(self._source_response(source))
                continue
            try:
                connection, credentials = self._authorized()
                full = not source.sync_token
                advance = not full and (
                    source.coverage_end is None
                    or source.coverage_start is None
                    or start.replace(tzinfo=None) < source.coverage_start
                    or end.replace(tzinfo=None) > source.coverage_end
                )
                coverage = []
                if advance:
                    coverage, _ = self.provider.event_changes(
                        credentials["access_token"], source.calendar_id, start, end
                    )
                try:
                    items, token = self.provider.event_changes(
                        credentials["access_token"], source.calendar_id, start, end, source.sync_token
                    )
                except GoogleCalendarError as exc:
                    if exc.code != "google_cursor_expired":
                        raise
                    full = True
                    items, token = self.provider.event_changes(
                        credentials["access_token"], source.calendar_id, start, end
                    )
                if advance and not full:
                    # Read the delta after coverage: newer changes must win over the bounded snapshot.
                    items = coverage + items
                incoming = {}
                for item in items:
                    if not isinstance(item, dict) or not isinstance(item.get("id"), str) or not item["id"]:
                        raise GoogleCalendarError("Invalid Google event identity. Retry.", code="google_response")
                    incoming[item["id"]] = self._event_values(item)
                lock_sqlite_writer(self.db)
                existing = {
                    e.event_id: e
                    for e in self.db.exec(select(GoogleImportedEvent).where(GoogleImportedEvent.source_id == source.id))
                }
                for event_id, values in incoming.items():
                    event = existing.pop(event_id, None)
                    if values is None:
                        if event is not None:
                            self.db.delete(event)
                        continue
                    if event is None:
                        event = GoogleImportedEvent(source_id=source.id, event_id=event_id, **values)
                        self.db.add(event)
                    else:
                        for key, value in values.items():
                            setattr(event, key, value)
                if full or advance:
                    for event in existing.values():
                        self.db.delete(event)
                    source.coverage_start = start.replace(tzinfo=None)
                    source.coverage_end = end.replace(tzinfo=None)
                if full:
                    source.query_start = start.replace(tzinfo=None)
                    source.query_end = end.replace(tzinfo=None)
                source.sync_token = token
                source.failure_count = 0
                source.next_attempt = now + timedelta(minutes=5)
                source.last_success = self.clock().astimezone(UTC).replace(tzinfo=None)
                source.stale = False
                source.error_code = None
                self.db.commit()
            except GoogleCalendarError as exc:
                self.db.rollback()
                source.stale = True
                source.error_code = exc.code
                source.failure_count += 1
                source.next_attempt = now + timedelta(seconds=min(3600, 60 * 2 ** min(source.failure_count - 1, 6)))
                self.db.add(source)
                self.db.commit()
            outcomes.append(self._source_response(source))
        self.publication().send_pending()
        from timetrace.services.google_plan_sync_service import GooglePlanSyncService
        from timetrace.services.google_work_lifecycle_service import GoogleWorkLifecycleService

        GooglePlanSyncService(self.publication()).sync(automatic=automatic, startup=startup)
        GoogleWorkLifecycleService(self).sync(automatic=automatic, startup=startup)
        work_review = self.work_review().sync(automatic=automatic, startup=startup)
        return {
            "calendars": outcomes,
            "start": public_time(start),
            "end": public_time(end),
            "publications": self.publication().publications(),
            "work_review": work_review,
        }

    def events(self, start=None, end=None):
        utc_start, utc_end = self._window(start, end)
        # Date-only context follows the requested calendar dates, never UTC conversion.
        date_start = (start or utc_start).date()
        local_end = end or utc_end
        date_end = local_end.date() + (timedelta(days=1) if local_end.time() != time.min else timedelta())
        start, end = utc_start, utc_end
        connection = self._connection()
        if not connection or not connection.account_id:
            return {"events": []}
        rows = self.db.exec(
            select(GoogleImportedEvent, GoogleCalendarSource)
            .join(GoogleCalendarSource)
            .where(
                GoogleCalendarSource.account_id == connection.account_id,
                GoogleCalendarSource.selected == True,  # noqa: E712
                ~select(GooglePlanPublication.id)
                .join(GoogleCalendarDestination, GooglePlanPublication.destination_id == GoogleCalendarDestination.id)
                .where(
                    GoogleCalendarDestination.source_id == GoogleCalendarSource.id,
                    GooglePlanPublication.event_id == GoogleImportedEvent.event_id,
                    GooglePlanPublication.state != "detached",
                )
                .exists(),
                # A timed provider occurrence already has a planning representation.
                # All-day imports remain informational even on a Plans calendar.
                or_(
                    GoogleImportedEvent.start_time.is_(None),
                    ~select(GooglePlanOccurrence.id)
                    .join(
                        GoogleCalendarDestination, GooglePlanOccurrence.destination_id == GoogleCalendarDestination.id
                    )
                    .where(
                        GoogleCalendarDestination.source_id == GoogleCalendarSource.id,
                        GooglePlanOccurrence.event_id == GoogleImportedEvent.event_id,
                    )
                    .exists(),
                ),
                ~select(GoogleWorkPublication.id)
                .join(GoogleCalendarDestination, GoogleWorkPublication.destination_id == GoogleCalendarDestination.id)
                .where(
                    GoogleCalendarDestination.source_id == GoogleCalendarSource.id,
                    GoogleWorkPublication.event_id == GoogleImportedEvent.event_id,
                )
                .exists(),
                or_(
                    and_(
                        GoogleImportedEvent.start_time < end.replace(tzinfo=None),
                        GoogleImportedEvent.end_time > start.replace(tzinfo=None),
                    ),
                    and_(GoogleImportedEvent.start_date < date_end, GoogleImportedEvent.end_date > date_start),
                ),
            )
            .order_by(GoogleImportedEvent.start_time, GoogleCalendarSource.id, GoogleImportedEvent.id)
        ).all()
        return {
            "events": [
                {
                    "id": event.id,
                    "kind": "google_all_day_event" if event.start_date else "google_timed_event",
                    "account_id": source.account_id,
                    "source_id": source.id,
                    "calendar_id": source.calendar_id,
                    "calendar_name": source.name,
                    "event_id": event.event_id,
                    "recurring_event_id": event.recurring_event_id,
                    "original_start_time": public_time(event.original_start_time),
                    "original_start_date": event.original_start_date.isoformat() if event.original_start_date else None,
                    "title": event.title,
                    "description": event.description,
                    "start_time": public_time(event.start_time),
                    "end_time": public_time(event.end_time),
                    "start_date": event.start_date.isoformat() if event.start_date else None,
                    "end_date": event.end_date.isoformat() if event.end_date else None,
                    "stale": source.stale,
                }
                for event, source in rows
                if not self._native_master_event(source.id, event.recurring_event_id or event.event_id)
            ]
        }

    def _native_master_event(self, source_id, master_id):
        from timetrace.services.google_plan_series_service import native_master_link

        return native_master_link(self.db, source_id, master_id) is not None


def public_time(value):
    if value is None:
        return None
    return value.replace(tzinfo=UTC).isoformat().replace("+00:00", "Z")
