"""Approved seam: production daemon HTTP, migrated on-disk SQLite, fake Google only."""

from datetime import UTC, datetime
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, create_engine

from timetrace.config import settings
from timetrace.db.session import get_session
from timetrace.main import create_daemon_app


class QuietRuntime:
    def __init__(self, *args):
        pass

    async def run(self):
        import asyncio

        await asyncio.Event().wait()


class FakeGoogle:
    def __init__(self):
        self.traffic = []
        self.now = datetime(2026, 3, 8, 12, tzinfo=UTC)
        self.token_overrides = {}
        self.window = ("2026-02-06T12:00:00Z", "2026-06-06T12:00:00Z")
        self.fail_calendar = None
        self.on_exchange = None
        self.delivered = {}
        self.calendars = [
            {"id": "team@example.test", "summary": "Team", "accessRole": "reader"},
            {"id": "shared@example.test", "summary": "Shared", "accessRole": "owner"},
        ]
        self.events = {
            calendar["id"]: [
                {
                    "id": "same-meeting",
                    "summary": "Visible meeting",
                    "description": "<b>Plain data</b>",
                    "start": {"dateTime": "2026-03-08T01:30:00-05:00"},
                    "end": {"dateTime": "2026-03-08T03:30:00-04:00"},
                    "etag": "event-v1",
                }
            ]
            for calendar in self.calendars
        }

    def handle(self, request):
        self.traffic.append(request)
        if request.url.path == "/token":
            fields = parse_qs(request.content.decode())
            assert fields["client_id"] == ["synthetic-client"]
            if fields["grant_type"] == ["refresh_token"]:
                assert fields["refresh_token"] == ["private-refresh"]
                return httpx.Response(200, json={"access_token": "renewed-access", "expires_in": 3600})
            assert fields["grant_type"] == ["authorization_code"]
            assert fields["code_verifier"][0]
            if self.on_exchange:
                self.on_exchange()
            return httpx.Response(
                200,
                json={
                    "access_token": "private-access",
                    "refresh_token": "private-refresh",
                    "expires_in": 3600,
                    "token_type": "Bearer",
                    "scope": "https://www.googleapis.com/auth/calendar.readonly openid email",
                    **self.token_overrides,
                },
            )
        if request.url.path == "/v1/userinfo":
            assert request.headers["authorization"] == "Bearer private-access"
            return httpx.Response(200, json={"sub": "account-one", "email": "one@example.test"})
        if request.url.path == "/calendar/v3/users/me/calendarList":
            return httpx.Response(200, json={"items": self.calendars})
        if request.url.path.endswith("/events"):
            from urllib.parse import unquote

            calendar_id = unquote(request.url.path.split("/calendars/")[1].removesuffix("/events"))
            assert request.method == "GET"
            if calendar_id == self.fail_calendar:
                return httpx.Response(403, json={"error": "private-access private-provider-message"})
            if request.url.params.get("syncToken"):
                assert "timeMin" not in request.url.params and "timeMax" not in request.url.params
            elif request.url.params.get("singleEvents") != "false":
                assert request.url.params["timeMin"] == self.window[0]
                assert request.url.params["timeMax"] == self.window[1]
            items = self.events[calendar_id]
            ids = {item["id"] for item in items}
            removed = self.delivered.get(calendar_id, set()) - ids
            self.delivered[calendar_id] = ids
            return httpx.Response(
                200,
                json={
                    "items": items + [{"id": event_id, "status": "cancelled"} for event_id in sorted(removed)],
                    "nextSyncToken": "synthetic-cursor",
                },
            )
        raise AssertionError(f"Unexpected Google request: {request.method} {request.url.path}")


@pytest.fixture
def google_daemon(tmp_path, monkeypatch, request):
    import timetrace.db.session as storage
    import timetrace.main as main

    database = tmp_path / "calendar.db"
    monkeypatch.setattr(settings, "db_file", database)
    monkeypatch.setattr(settings, "idle_detection_enabled", getattr(request, "param", False))
    monkeypatch.setattr(settings, "port", 18797)
    engine = create_engine(f"sqlite:///{database}", connect_args={"check_same_thread": False})
    monkeypatch.setattr(storage, "engine", engine)
    monkeypatch.setattr(main, "engine", engine)
    fake = FakeGoogle()
    app = create_daemon_app(focus_runtime_factory=QuietRuntime)
    from timetrace.services.google_calendar_provider import GoogleCalendarProvider

    app.state.google_calendar_provider = GoogleCalendarProvider(
        client_id="synthetic-client",
        client_secret="synthetic-secret",
        redirect_uri="http://127.0.0.1:18797/google-calendar/oauth/callback",
        http=httpx.Client(transport=httpx.MockTransport(fake.handle)),
    )
    app.state.google_calendar_clock = lambda: fake.now

    def sessions():
        with Session(engine) as db:
            yield db

    app.dependency_overrides[get_session] = sessions
    with TestClient(app) as client:
        yield client, fake
    engine.dispose()


def test_google_calendar_disconnected_by_default_without_affecting_native_plans(google_daemon):
    client, google = google_daemon
    response = client.get("/google-calendar/status")
    assert response.status_code == 200
    assert response.json() == {
        "connected": False,
        "account": None,
        "granted_scopes": [],
        "roles": {"plans": False, "recorded_work": False},
        "paused": False,
        "window": {"days_back": 30, "days_ahead": 90},
        "calendars": [],
    }
    plan = client.post(
        "/scheduled-sessions",
        json={"start_time": "2026-03-08T13:00:00Z", "end_time": "2026-03-08T14:00:00Z"},
    )
    assert plan.status_code == 201, plan.text
    assert client.get(f"/scheduled-sessions/{plan.json()['id']}").status_code == 200
    assert google.traffic == []


def connect(client):
    begin = client.post("/google-calendar/connection")
    assert begin.status_code == 200, begin.text
    url = urlsplit(begin.json()["authorization_url"])
    query = parse_qs(url.query)
    assert url.scheme == "https" and url.netloc == "accounts.google.com"
    assert set(query["scope"][0].split()) == {
        "https://www.googleapis.com/auth/calendar.readonly",
        "openid",
        "email",
    }
    assert query["code_challenge_method"] == ["S256"]
    assert query["redirect_uri"] == ["http://127.0.0.1:18797/google-calendar/oauth/callback"]
    assert query["access_type"] == ["offline"]
    complete = client.post(
        "/google-calendar/connection/complete",
        json={
            "state": query["state"][0],
            "code": "private-code",
        },
    )
    assert complete.status_code == 200, complete.text
    return complete.json()


def test_google_calendar_installed_consent_is_readonly_and_public_status_has_no_credentials(google_daemon):
    client, google = google_daemon
    status = connect(client)
    assert status == {
        "connected": True,
        "account": {"id": "account-one", "email": "one@example.test"},
        "granted_scopes": ["email", "https://www.googleapis.com/auth/calendar.readonly", "openid"],
        "roles": {"plans": False, "recorded_work": False},
        "paused": False,
        "window": {"days_back": 30, "days_ahead": 90},
        "calendars": [],
    }
    assert client.get("/google-calendar/status").json() == status
    assert len(google.traffic) == 2
    assert "private-" not in str(status)


def test_google_calendar_selected_timed_sources_remain_distinct_context_without_native_credit(google_daemon):
    client, google = google_daemon
    connect(client)
    discovery = client.get("/google-calendar/calendars")
    assert discovery.status_code == 200, discovery.text
    sources = discovery.json()["calendars"]
    assert [(s["calendar_id"], s["name"], s["selected"]) for s in sources] == [
        ("team@example.test", "Team", False),
        ("shared@example.test", "Shared", False),
    ]
    assert all(s["account_id"] == "account-one" for s in sources)
    selected = client.put("/google-calendar/selection", json={"source_ids": [s["id"] for s in sources]})
    assert selected.status_code == 200, selected.text
    sync = client.post("/google-calendar/sync")
    assert sync.status_code == 200, sync.text
    imported = client.get("/google-calendar/events").json()["events"]
    assert len(imported) == 2
    assert len({e["id"] for e in imported}) == 2
    assert {e["calendar_name"] for e in imported} == {"Team", "Shared"}
    assert {e["calendar_id"] for e in imported} == {"team@example.test", "shared@example.test"}
    assert all(e["event_id"] == "same-meeting" and e["account_id"] == "account-one" for e in imported)
    assert all(e["start_time"] == "2026-03-08T06:30:00Z" and e["end_time"] == "2026-03-08T07:30:00Z" for e in imported)
    assert all(e["title"] == "Visible meeting" and e["description"] == "<b>Plain data</b>" for e in imported)
    assert all(e["kind"] == "google_timed_event" for e in imported)
    assert client.post("/google-calendar/sync").status_code == 200
    assert client.get("/google-calendar/events").json()["events"] == imported
    assert client.get("/api/tasks?status=all").json() == []
    agenda = client.get("/agenda", params={"start": "2026-03-01T00:00:00Z", "end": "2026-03-10T00:00:00Z"})
    assert agenda.status_code == 200, agenda.text
    assert agenda.json()["items"] == []
    assert all(r.method == "GET" or r.url.path == "/token" for r in google.traffic)
    hide = client.put("/google-calendar/selection", json={"source_ids": [sources[0]["id"]]})
    assert hide.status_code == 200
    visible = client.get("/google-calendar/events").json()["events"]
    assert len(visible) == 1 and visible[0] in imported
    assert client.put("/google-calendar/selection", json={"source_ids": [s["id"] for s in sources]}).status_code == 200
    assert client.get("/google-calendar/events").json()["events"] == imported


def test_browser_oauth_returns_to_preferences_without_callback_parameters(google_daemon):
    client, google = google_daemon
    headers = {"Accept": "text/html,application/xhtml+xml"}
    begin = client.post("/google-calendar/connection").json()
    state = parse_qs(urlsplit(begin["authorization_url"]).query)["state"][0]
    failed = client.get(
        "/google-calendar/oauth/callback",
        params={"state": state, "error": "access_denied"},
        headers=headers,
        follow_redirects=False,
    )
    assert failed.status_code == 303
    assert failed.headers["location"] == "/settings-preview?google=failed#google-calendar"
    assert google.traffic == []
    accepted = client.get(
        "/google-calendar/oauth/callback",
        params={"state": state, "code": "private-code"},
        headers=headers,
        follow_redirects=False,
    )
    assert accepted.status_code == 303
    assert accepted.headers["location"] == "/settings-preview?google=complete#google-calendar"
    assert accepted.headers["cache-control"] == "no-store"
    assert accepted.headers["referrer-policy"] == "no-referrer"
    assert "private-code" not in accepted.text
    assert client.get("/google-calendar/status").json()["connected"]


def test_disconnect_while_paused_allows_fresh_read_only_connection(google_daemon):
    client, google = google_daemon
    connect(client)
    client.post("/google-calendar/pause").raise_for_status()
    before = len(google.traffic)
    client.post("/google-calendar/disconnect").raise_for_status()
    assert len(google.traffic) == before
    connect(client)
    latest = client.get("/google-calendar/status").json()
    assert latest["connected"] and not latest["paused"]
    assert latest["roles"] == {"plans": False, "recorded_work": False}


def test_google_calendar_callback_validates_state_consumes_consent_and_scrubs_credentials(google_daemon):
    client, google = google_daemon
    begin = client.post("/google-calendar/connection").json()
    state = parse_qs(urlsplit(begin["authorization_url"]).query)["state"][0]
    rejected = client.get("/google-calendar/oauth/callback", params={"state": "wrong", "code": "private-code"})
    assert rejected.status_code == 400
    assert google.traffic == []
    accepted = client.get("/google-calendar/oauth/callback", params={"state": state, "code": "private-code"})
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["account"]["id"] == "account-one"
    assert accepted.headers["cache-control"] == "no-store"
    assert accepted.headers["referrer-policy"] == "no-referrer"
    assert (
        client.get("/google-calendar/oauth/callback", params={"state": state, "code": "private-code"}).status_code
        == 400
    )
    assert len(google.traffic) == 2
    invalid = client.post(
        "/google-calendar/connection/complete", json={"state": "private-state", "code": ["private-code"]}
    )
    assert invalid.status_code == 422
    assert "private-" not in invalid.text


def test_google_calendar_renews_readonly_offline_grant_before_discovery_without_exposing_tokens(google_daemon):
    client, google = google_daemon
    connect(client)
    google.now = datetime(2026, 3, 8, 14, tzinfo=UTC)
    discovery = client.get("/google-calendar/calendars")
    assert discovery.status_code == 200, discovery.text
    renewed = [
        r
        for r in google.traffic
        if r.url.path == "/token" and b"refresh_token" in r.content and b"authorization_code" not in r.content
    ]
    assert len(renewed) == 1
    assert google.traffic[-1].headers["authorization"] == "Bearer renewed-access"
    assert "renewed-access" not in client.get("/google-calendar/status").text
    assert "private-refresh" not in client.get("/google-calendar/status").text


def test_google_calendar_grant_and_selection_reject_unapproved_access_without_provider_writes(google_daemon):
    client, google = google_daemon
    assert client.post("/google-calendar/sync").status_code == 409
    connect(client)
    discovered = client.get("/google-calendar/calendars").json()["calendars"]
    rejected = client.put(
        "/google-calendar/selection", json={"source_ids": [discovered[0]["id"], "other-account-source"]}
    )
    assert rejected.status_code == 400
    assert all(not s["selected"] for s in client.get("/google-calendar/calendars").json()["calendars"])
    assert client.post("/google-calendar/connection").status_code == 409
    for bounds in [
        {"start": "2026-01-01T00:00:00", "end": "2026-01-02T00:00:00"},
        {"start": "2026-01-01T00:00:00Z", "end": "2028-01-02T00:00:00Z"},
        {"start": "2026-01-02T00:00:00Z", "end": "2026-01-01T00:00:00Z"},
    ]:
        assert client.get("/google-calendar/events", params=bounds).status_code == 400
    assert all(r.method == "GET" or r.url.path == "/token" for r in google.traffic)


def test_google_calendar_import_hides_declined_and_cancelled_but_keeps_dates_busy_and_unanswered(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    timed = google.events["team@example.test"][0]
    google.events["team@example.test"] = [
        timed,
        {**timed, "id": "declined", "attendees": [{"self": True, "responseStatus": "declined"}]},
        {"id": "deleted", "status": "cancelled"},
        {"id": "dates", "start": {"date": "2026-03-08"}, "end": {"date": "2026-03-09"}},
        {**timed, "id": "unanswered", "attendees": [{"self": True, "responseStatus": "needsAction"}]},
        {"id": "redacted", "start": timed["start"], "end": timed["end"]},
    ]
    assert client.post("/google-calendar/sync").status_code == 200
    events = client.get("/google-calendar/events").json()["events"]
    assert {e["event_id"] for e in events} == {"same-meeting", "unanswered", "redacted", "dates"}
    assert next(e for e in events if e["event_id"] == "redacted")["title"] == "Busy"


@pytest.mark.parametrize("grant", [{"scope": "openid email"}, {"refresh_token": None}])
def test_google_calendar_connection_requires_verified_readonly_and_offline_grants(google_daemon, grant):
    client, google = google_daemon
    google.token_overrides = grant
    url = client.post("/google-calendar/connection").json()["authorization_url"]
    state = parse_qs(urlsplit(url).query)["state"][0]
    result = client.post("/google-calendar/connection/complete", json={"state": state, "code": "private-code"})
    assert result.status_code == 400 and result.json()["code"] == "google_grant"
    assert "private-" not in result.text
    assert not client.get("/google-calendar/status").json()["connected"]
    assert len(google.traffic) == 1


def test_google_calendar_failed_refresh_keeps_last_known_events_and_other_sources_usable(google_daemon):
    client, google = google_daemon
    connect(client)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    client.put("/google-calendar/selection", json={"source_ids": [s["id"] for s in sources]})
    client.post("/google-calendar/sync")
    before = client.get("/google-calendar/events").json()["events"]
    google.fail_calendar = "team@example.test"
    result = client.post("/google-calendar/sync")
    assert result.status_code == 200
    assert "private-" not in result.text
    outcomes = {s["calendar_id"]: s for s in result.json()["calendars"]}
    assert outcomes["team@example.test"]["error_code"] == "google_access"
    assert outcomes["shared@example.test"]["error_code"] is None
    after = client.get("/google-calendar/events").json()["events"]
    assert {e["id"] for e in after} == {e["id"] for e in before}
    assert next(e for e in after if e["calendar_id"] == "team@example.test")["stale"] is True


def test_google_calendar_superseded_consent_cannot_connect_the_older_account(google_daemon):
    client, google = google_daemon
    begin = client.post("/google-calendar/connection").json()["authorization_url"]
    state = parse_qs(urlsplit(begin).query)["state"][0]
    latest = []
    google.on_exchange = lambda: latest.append(client.post("/google-calendar/connection").json()["authorization_url"])
    old = client.post("/google-calendar/connection/complete", json={"state": state, "code": "private-old-code"})
    assert old.status_code == 409 and old.json()["code"] == "google_consent_stale"
    assert client.get("/google-calendar/status").json()["connected"] is False
    google.on_exchange = None
    new_state = parse_qs(urlsplit(latest[0]).query)["state"][0]
    new = client.post("/google-calendar/connection/complete", json={"state": new_state, "code": "private-new-code"})
    assert new.status_code == 200


def test_google_calendar_date_only_ranges_keep_exclusive_dates_in_viewer_zones_without_native_blocks(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    assert client.put("/google-calendar/selection", json={"source_ids": [source["id"]]}).status_code == 200
    google.events["team@example.test"] = [
        {"id": "single-day", "start": {"date": "2026-03-08"}, "end": {"date": "2026-03-09"}},
        {
            "id": "three-days",
            "summary": "Monday–Wednesday",
            "start": {"date": "2026-03-09"},
            "end": {"date": "2026-03-12"},
        },
    ]
    assert client.post("/google-calendar/sync").status_code == 200
    imported = client.get("/google-calendar/events").json()["events"]
    assert len(imported) == 2
    by_id = {event["event_id"]: event for event in imported}
    assert by_id["single-day"]["start_date"] == "2026-03-08"
    assert by_id["single-day"]["end_date"] == "2026-03-09"
    assert by_id["three-days"]["start_date"] == "2026-03-09"
    assert by_id["three-days"]["end_date"] == "2026-03-12"
    assert all(event["kind"] == "google_all_day_event" for event in imported)
    assert all(event["start_time"] is None and event["end_time"] is None for event in imported)
    traffic = list(google.traffic)
    local = client.post(
        "/all-day-events",
        json={"title": "Monday–Wednesday", "start_date": "2026-03-09", "end_date": "2026-03-12"},
    )
    assert local.status_code == 201
    assert client.get("/all-day-events?start=2026-03-10&end=2026-03-11").json() == [local.json()]
    provider_id = by_id["three-days"]["id"]
    assert client.post(f"/all-day-events/{provider_id}/change", json={"revision": 1, "action": "delete"}).status_code == 404
    assert client.get("/google-calendar/events").json()["events"] == imported
    assert google.traffic == traffic
    for zone in ["-12:00", "+14:00", "Z"]:
        for day, expected in [(8, {"single-day"}), (9, {"three-days"}), (11, {"three-days"}), (12, set())]:
            result = client.get(
                "/google-calendar/events",
                params={
                    "start": f"2026-03-{day:02}T00:00:00{zone}",
                    "end": f"2026-03-{day + 1:02}T00:00:00{zone}",
                },
            )
            assert result.status_code == 200, result.text
            assert {e["event_id"] for e in result.json()["events"]} == expected
    assert client.get("/sessions").json() == []
    assert client.get("/api/tasks?status=all").json() == []
    assert (
        client.get(
            "/agenda",
            params={
                "start": "2026-03-01T00:00:00Z",
                "end": "2026-03-15T00:00:00Z",
            },
        ).json()["items"]
        == []
    )
    assert client.get("/google-calendar/status").json()["roles"] == {"plans": False, "recorded_work": False}
    assert all(r.method == "GET" or r.url.path == "/token" for r in google.traffic)


def test_google_calendar_recurring_moves_and_cancellations_keep_occurrence_identity_and_dst_instants(google_daemon):
    client, google = google_daemon
    connect(client)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    assert client.put("/google-calendar/selection", json={"source_ids": [s["id"] for s in sources]}).status_code == 200
    occurrences = [
        {
            "id": "series-before",
            "recurringEventId": "weekly",
            "originalStartTime": {"dateTime": "2026-03-01T09:00:00-05:00", "timeZone": "America/New_York"},
            "start": {"dateTime": "2026-03-01T09:00:00-05:00"},
            "end": {"dateTime": "2026-03-01T10:00:00-05:00"},
        },
        {
            "id": "series-after",
            "recurringEventId": "weekly",
            "originalStartTime": {"dateTime": "2026-03-08T09:00:00-04:00", "timeZone": "America/New_York"},
            "start": {"dateTime": "2026-03-08T09:00:00-04:00"},
            "end": {"dateTime": "2026-03-08T10:00:00-04:00"},
        },
        {
            "id": "date-occurrence",
            "recurringEventId": "date-series",
            "originalStartTime": {"date": "2026-03-10"},
            "start": {"date": "2026-03-10"},
            "end": {"date": "2026-03-11"},
        },
    ]
    for calendar in google.events:
        google.events[calendar] = occurrences
    assert client.post("/google-calendar/sync").status_code == 200
    before = client.get("/google-calendar/events").json()["events"]
    assert len(before) == 6
    lookup = {(e["calendar_id"], e["event_id"]): e for e in before}
    for calendar in google.events:
        assert lookup[calendar, "series-before"]["start_time"] == "2026-03-01T14:00:00Z"
        assert lookup[calendar, "series-after"]["start_time"] == "2026-03-08T13:00:00Z"
        assert lookup[calendar, "series-after"]["recurring_event_id"] == "weekly"
        assert lookup[calendar, "series-after"]["original_start_time"] == "2026-03-08T13:00:00Z"
        assert lookup[calendar, "date-occurrence"]["original_start_date"] == "2026-03-10"
    google.events["team@example.test"] = [
        {**occurrences[0], "status": "cancelled"},
        {
            **occurrences[1],
            "summary": "Moved",
            "start": {"dateTime": "2026-03-09T11:00:00-04:00"},
            "end": {"dateTime": "2026-03-09T12:00:00-04:00"},
        },
        {**occurrences[2], "start": {"date": "2026-03-12"}, "end": {"date": "2026-03-13"}},
    ]
    assert client.post("/google-calendar/sync").status_code == 200
    moved = client.get("/google-calendar/events").json()["events"]
    assert len(moved) == 5
    after = {(e["calendar_id"], e["event_id"]): e for e in moved}
    assert ("team@example.test", "series-before") not in after
    assert after["shared@example.test", "series-before"] == lookup["shared@example.test", "series-before"]
    event = after["team@example.test", "series-after"]
    assert event["id"] == lookup["team@example.test", "series-after"]["id"]
    assert event["original_start_time"] == "2026-03-08T13:00:00Z"
    assert event["start_time"] == "2026-03-09T15:00:00Z"
    date_event = after["team@example.test", "date-occurrence"]
    assert date_event["id"] == lookup["team@example.test", "date-occurrence"]["id"]
    assert date_event["original_start_date"] == "2026-03-10"
    assert date_event["start_date"] == "2026-03-12"
    # Cancellation tombstones need no current endpoints or visible details.
    google.events["team@example.test"] = [
        {
            "id": "series-after",
            "status": "cancelled",
            "recurringEventId": "weekly",
            "originalStartTime": occurrences[1]["originalStartTime"],
        },
        {
            "id": "date-occurrence",
            "status": "cancelled",
            "recurringEventId": "date-series",
            "originalStartTime": occurrences[2]["originalStartTime"],
        },
    ]
    assert client.post("/google-calendar/sync").status_code == 200
    remaining = client.get("/google-calendar/events").json()["events"]
    assert {e["calendar_id"] for e in remaining} == {"shared@example.test"}
    assert len(remaining) == 3
    assert client.post("/google-calendar/sync").status_code == 200
    assert client.get("/google-calendar/events").json()["events"] == remaining
    assert all(r.url.params["singleEvents"] == "true" for r in google.traffic if r.url.path.endswith("/events"))


def test_google_calendar_import_refresh_preserves_native_recurrence_associations_history_and_stop_review(google_daemon):
    from test_calendar_recording_67 import recording
    from test_stop_review_67 import linked_start, prepare, task_plan

    client, google = google_daemon
    task, plan = task_plan(client)
    request = recording(plan)
    approval = client.post("/recorded-work/preview", json=request)
    assert approval.status_code == 200, approval.text
    work = client.post(
        "/recorded-work",
        json={
            **request,
            "operation_id": "synthetic-google-history",
            "consent_token": approval.json()["consent_token"],
        },
    )
    assert work.status_code == 201, work.text
    plan = client.get(f"/scheduled-sessions/{plan['id']}").json()
    timer = prepare(client, linked_start(client, task, plan))["timer"]
    series = client.post(
        "/api/tasks",
        json={
            "title": "Native recurrence",
            "is_recurring": True,
            "recurrence_rrule": "FREQ=DAILY;COUNT=3",
            "recurrence_dtstart": "2099-03-01T09:00:00Z",
            "recurrence_timezone": "America/New_York",
            "recurrence_duration_minutes": 30,
        },
    )
    assert series.status_code == 201, series.text
    bounds = {"start": "2099-03-01T00:00:00Z", "end": "2099-03-05T00:00:00Z"}
    before = {
        "tasks": client.get("/api/tasks?status=all").json(),
        "sessions": client.get("/sessions").json(),
        "agenda": client.get("/agenda", params=bounds).json(),
        "plan": client.get(f"/scheduled-sessions/{plan['id']}").json(),
        "work": client.get(f"/recorded-work/{work.json()['id']}").json(),
        "timer": client.get(f"/timers/{timer['id']}").json(),
        "receipt": client.get("/operations/recorded-work:synthetic-google-history").json(),
    }
    assert len(before["agenda"]["items"]) == 3
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    assert client.put("/google-calendar/selection", json={"source_ids": [source["id"]]}).status_code == 200
    google.events["team@example.test"] = [
        {
            "id": "ordinary-occurrence",
            "recurringEventId": "native-looking-title",
            "summary": task["title"],
            "originalStartTime": {"dateTime": "2026-03-08T09:00:00Z"},
            "start": {"dateTime": "2026-03-08T10:00:00Z"},
            "end": {"dateTime": "2026-03-08T11:00:00Z"},
        },
        {"id": "date-block", "start": {"date": "2026-03-08"}, "end": {"date": "2026-03-09"}},
    ]
    for items in [google.events["team@example.test"], [{"id": "ordinary-occurrence", "status": "cancelled"}]]:
        google.events["team@example.test"] = items
        assert client.post("/google-calendar/sync").status_code == 200
        assert client.get("/api/tasks?status=all").json() == before["tasks"]
        assert client.get("/sessions").json() == before["sessions"]
        assert client.get("/agenda", params=bounds).json()["items"] == before["agenda"]["items"]
        assert client.get(f"/scheduled-sessions/{plan['id']}").json() == before["plan"]
        assert client.get(f"/recorded-work/{work.json()['id']}").json() == before["work"]
        assert client.get(f"/timers/{timer['id']}").json() == before["timer"]
        assert client.get("/operations/recorded-work:synthetic-google-history").json() == before["receipt"]
    assert all(r.method == "GET" or r.url.path == "/token" for r in google.traffic)


@pytest.mark.parametrize(
    "invalid",
    [
        {"start": {"date": "2026-03-09"}, "end": {"date": "2026-03-08"}},
        {"start": {"dateTime": "not-an-instant"}, "end": {"dateTime": "2026-03-09T10:00:00Z"}},
        {"start": {"dateTime": "2026-03-09T09:00:00"}, "end": {"dateTime": "2026-03-09T10:00:00"}},
        {"start": {"date": "2026-03-08"}, "end": {"date": "2026-03-09"}, "recurringEventId": "missing-anchor"},
    ],
)
def test_google_calendar_invalid_shape_keeps_complete_last_known_context_stale(google_daemon, invalid):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    client.post("/google-calendar/sync")
    before = client.get("/google-calendar/events").json()["events"]
    google.events["team@example.test"] = [{"id": "invalid", **invalid}]
    result = client.post("/google-calendar/sync")
    assert result.status_code == 200, result.text
    assert result.json()["calendars"][0]["error_code"] == "google_response"
    assert client.get("/google-calendar/events").json()["events"] == [{**e, "stale": True} for e in before]


def test_google_calendar_named_zone_fall_dst_occurrence_keeps_offset_and_anchor(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    google.events["team@example.test"] = [
        {
            "id": "fall",
            "recurringEventId": "weekly",
            "originalStartTime": {"dateTime": "2026-11-01T01:30:00-04:00"},
            "start": {"dateTime": "2026-11-01T01:30:00-05:00"},
            "end": {"dateTime": "2026-11-01T02:30:00", "timeZone": "America/New_York"},
        },
    ]
    google.now = datetime(2026, 11, 1, 12, tzinfo=UTC)
    google.window = ("2026-10-02T12:00:00Z", "2027-01-30T12:00:00Z")
    client.post("/google-calendar/sync")
    events = client.get(
        "/google-calendar/events",
        params={
            "start": "2026-11-01T00:00:00-04:00",
            "end": "2026-11-02T00:00:00-05:00",
        },
    ).json()["events"]
    assert len(events) == 1
    assert events[0]["start_time"] == "2026-11-01T06:30:00Z"
    assert events[0]["end_time"] == "2026-11-01T07:30:00Z"
    assert events[0]["original_start_time"] == "2026-11-01T05:30:00Z"


def test_google_calendar_pause_blocks_all_transport_and_resume_catches_up(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    client.post("/google-calendar/sync")
    before = client.get("/google-calendar/events").json()
    paused = client.post("/google-calendar/pause")
    assert paused.status_code == 200
    assert paused.json()["paused"] is True
    traffic = len(google.traffic)
    assert client.post("/google-calendar/sync").json()["paused"] is True
    assert client.get("/google-calendar/calendars").status_code == 200
    assert len(google.traffic) == traffic
    google.events["team@example.test"] = []
    assert client.get("/google-calendar/events").json() == before
    assert client.post("/google-calendar/resume").status_code == 200
    assert len(google.traffic) > traffic
    assert client.get("/google-calendar/events").json() == {"events": []}


def test_google_calendar_incremental_pages_expired_cursor_and_coverage_are_atomic(google_daemon):
    from datetime import timedelta

    client, google = google_daemon
    connect(client)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    client.put("/google-calendar/selection", json={"source_ids": [s["id"] for s in sources]})
    original = google.handle
    mode = "initial"
    traffic = []

    def handle(request):
        if not request.url.path.endswith("/events"):
            return original(request)
        traffic.append(request)
        params = request.url.params
        team = "team" in request.url.path
        if params.get("syncToken"):
            assert "timeMin" not in params and "timeMax" not in params
            if mode in ("expired", "reset-failed") and team:
                assert params["syncToken"] == "cursor-2"
                return httpx.Response(410)
            if mode == "delta" and team:
                assert params["syncToken"] == "cursor-1"
                if params.get("pageToken"):
                    assert params["pageToken"] == "delta-page"
                    return httpx.Response(
                        200,
                        json={"items": [{"id": "same-meeting", "status": "cancelled"}], "nextSyncToken": "cursor-2"},
                    )
                return httpx.Response(
                    200,
                    json={
                        "items": [{"id": "new-date", "start": {"date": "2026-03-10"}, "end": {"date": "2026-03-12"}}],
                        "nextPageToken": "delta-page",
                    },
                )
            return httpx.Response(200, json={"items": [], "nextSyncToken": "cursor-2"})
        if mode == "reset-failed" and team:
            if params.get("pageToken"):
                return httpx.Response(503)
            return httpx.Response(200, json={"items": [], "nextPageToken": "failed-page"})
        if mode == "advanced":
            assert params["timeMin"] == "2026-02-08T12:00:00Z"
            assert params["timeMax"] == "2026-06-08T12:00:00Z"
        return httpx.Response(200, json={"items": google.events["team@example.test"], "nextSyncToken": "cursor-1"})

    # Replace only the external HTTP boundary, keeping the real adapter and persistence.
    google.handle = handle
    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
    assert client.post("/google-calendar/sync").status_code == 200
    initial = client.get("/google-calendar/events").json()["events"]
    assert len(initial) == 2
    mode = "delta"
    assert client.post("/google-calendar/sync").status_code == 200
    events = client.get("/google-calendar/events").json()["events"]
    assert {(e["calendar_id"], e["event_id"]) for e in events} == {
        ("team@example.test", "new-date"),
        ("shared@example.test", "same-meeting"),
    }
    before = client.get("/google-calendar/status").json()["calendars"]
    mode = "reset-failed"
    result = client.post("/google-calendar/sync").json()["calendars"]
    team = next(s for s in result if s["calendar_id"] == "team@example.test")
    assert team["stale"] and team["error_code"] == "google_unavailable"
    assert team["last_success"] == next(s for s in before if s["id"] == team["id"])["last_success"]
    assert len(client.get("/google-calendar/events").json()["events"]) == 2
    count = len(traffic)
    client.post("/google-calendar/sync")
    # Failed source backs off; independent shared source continues.
    assert len(traffic) == count + 1
    google.now += timedelta(minutes=2)
    mode = "expired"
    client.post("/google-calendar/sync")
    restored = client.get("/google-calendar/events").json()["events"]
    assert {e["id"] for e in restored if e["calendar_id"] == "shared@example.test"} == {
        e["id"] for e in initial if e["calendar_id"] == "shared@example.test"
    }
    assert {e["event_id"] for e in restored} == {"same-meeting"}
    google.now = datetime(2026, 3, 10, 12, tzinfo=UTC)
    mode = "advanced"
    client.post("/google-calendar/sync")
    outcomes = client.get("/google-calendar/status").json()["calendars"]
    assert all(s["coverage_end"] == "2026-06-08T12:00:00Z" and not s["stale"] for s in outcomes)
    assert client.get("/sessions").json() == []
    assert client.get("/api/tasks?status=all").json() == []


def test_google_calendar_explicit_retry_recovers_one_source_during_backoff(google_daemon):
    client, google = google_daemon
    connect(client)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    client.put("/google-calendar/selection", json={"source_ids": [s["id"] for s in sources]})
    client.post("/google-calendar/sync")
    google.fail_calendar = sources[0]["calendar_id"]
    client.post("/google-calendar/sync")
    google.fail_calendar = None
    before = len(google.traffic)
    retry = client.post(f"/google-calendar/sources/{sources[0]['id']}/retry")
    assert retry.status_code == 200, retry.text
    assert len(google.traffic) == before + 1
    assert retry.json()["calendars"][0]["stale"] is False
    assert client.post("/google-calendar/sources/foreign-source/retry").status_code == 400


def test_google_calendar_incomplete_final_page_does_not_replace_last_known_data(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    client.post("/google-calendar/sync")
    before = client.get("/google-calendar/events").json()["events"]
    original = google.handle

    def handle(request):
        if request.url.path.endswith("/events"):
            return httpx.Response(200, json={"items": [{"id": "same-meeting", "status": "cancelled"}]})
        return original(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
    result = client.post("/google-calendar/sync")
    assert result.json()["calendars"][0]["error_code"] == "google_response"
    assert client.get("/google-calendar/events").json()["events"] == [{**e, "stale": True} for e in before]


def test_google_calendar_manual_refresh_reuses_inflight_run(google_daemon):
    import threading
    from concurrent.futures import ThreadPoolExecutor

    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    entered, release = threading.Event(), threading.Event()
    original = google.handle

    def handle(request):
        if request.url.path.endswith("/events"):
            entered.set()
            assert release.wait(timeout=10)
        return original(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
    with ThreadPoolExecutor(max_workers=1) as pool:
        first = pool.submit(client.post, "/google-calendar/sync")
        try:
            assert entered.wait(timeout=10)
            reused = client.post("/google-calendar/sync")
            assert reused.status_code == 200
            assert reused.json()["in_flight"] is True
            assert reused.json()["run_id"]
        finally:
            release.set()
        completed = first.result(timeout=10)
    assert completed.json()["run_id"] == reused.json()["run_id"]
    assert len([r for r in google.traffic if r.url.path.endswith("/events")]) == 1


def test_google_calendar_disconnect_and_other_account_never_mix_sources_or_native_records(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    client.post("/google-calendar/sync")
    before = client.get("/google-calendar/events").json()
    assert client.post("/google-calendar/disconnect").json()["connected"] is False
    calls = len(google.traffic)
    assert client.post("/google-calendar/sync").status_code == 409
    assert client.get("/google-calendar/events").json() == before
    assert len(google.traffic) == calls
    original = google.handle

    def handle(request):
        if request.url.path == "/v1/userinfo":
            return httpx.Response(200, json={"sub": "account-two", "email": "two@example.test"})
        return original(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
    assert connect(client)["account"]["id"] == "account-two"
    assert client.get("/google-calendar/events").json() == {"events": []}
    assert client.put("/google-calendar/selection", json={"source_ids": [source["id"]]}).status_code == 400
    discovered = client.get("/google-calendar/calendars").json()["calendars"]
    assert all(not s["selected"] and s["account_id"] == "account-two" for s in discovered)
    assert client.get("/sessions").json() == []
    assert client.get("/api/tasks?status=all").json() == []
    assert all(r.method == "GET" or r.url.path == "/token" for r in google.traffic)


def test_google_calendar_configured_window_is_bounded_and_replaces_coverage_not_query_identity(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    client.post("/google-calendar/sync")
    assert client.put("/google-calendar/window", json={"days_back": 400, "days_ahead": 1}).status_code == 422
    assert client.put("/google-calendar/window", json={"days_back": 399, "days_ahead": 2}).status_code == 400
    changed = client.put("/google-calendar/window", json={"days_back": 7, "days_ahead": 14})
    assert changed.status_code == 200
    assert changed.json()["window"] == {"days_back": 7, "days_ahead": 14}
    google.window = ("2026-03-01T12:00:00Z", "2026-03-22T12:00:00Z")
    client.post("/google-calendar/sync")
    progress = client.get("/google-calendar/status").json()["calendars"][0]
    assert progress["coverage_start"] == google.window[0]
    assert progress["coverage_end"] == google.window[1]
    assert progress["query_start"] == "2026-02-06T12:00:00Z"
    assert progress["query_end"] == "2026-06-06T12:00:00Z"


def test_google_calendar_revoked_renewal_marks_sources_stale_and_backs_off(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    client.post("/google-calendar/sync")
    original = google.handle

    def handle(request):
        if request.url.path == "/token":
            google.traffic.append(request)
            return httpx.Response(401)
        return original(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
    google.now = datetime(2026, 3, 8, 14, tzinfo=UTC)
    failed = client.post("/google-calendar/sync")
    assert failed.status_code == 200, failed.text
    outcome = failed.json()["calendars"][0]
    assert outcome["stale"] and outcome["recovery"] == "reconnect"
    assert outcome["last_success"] == "2026-03-08T12:00:00Z"
    count = len(google.traffic)
    client.post("/google-calendar/sync")
    assert len(google.traffic) == count
    assert client.get("/google-calendar/events").json()["events"][0]["stale"]
    assert client.post("/google-calendar/pause").json()["paused"]
    client.get("/google-calendar/calendars")
    client.post(f"/google-calendar/sources/{source['id']}/retry")
    assert len(google.traffic) == count


@pytest.mark.parametrize("extra", [{"attendees": [None]}, {"summary": {"not": "text"}}, {"recurringEventId": []}])
def test_google_calendar_malformed_provider_details_preserve_last_known_context(google_daemon, extra):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    client.post("/google-calendar/sync")
    before = client.get("/google-calendar/events").json()["events"]
    google.events["team@example.test"] = [{**google.events["team@example.test"][0], **extra}]
    failed = client.post("/google-calendar/sync")
    assert failed.status_code == 200
    assert failed.json()["calendars"][0]["error_code"] == "google_response"
    assert client.get("/google-calendar/events").json()["events"] == [{**e, "stale": True} for e in before]
