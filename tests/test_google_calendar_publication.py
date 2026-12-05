"""#100 approved seam: production HTTP, migrated SQLite, synthetic Google traffic."""

from test_google_calendar_api import connect
from test_google_calendar_api import google_daemon as google_daemon


def test_google_publication_requires_owned_destination_and_separate_write_consent(google_daemon):
    client, google = google_daemon
    connect(client)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    reader, owner = sources
    refused = client.post("/google-calendar/roles/plans/preview", json={"source_id": reader["id"]})
    assert refused.status_code == 400, refused.text
    preview = client.post("/google-calendar/roles/plans/preview", json={"source_id": owner["id"]})
    assert preview.status_code == 200, preview.text
    data = preview.json()
    assert data["account"] == {"id": "account-one", "email": "one@example.test"}
    assert data["destination"]["calendar_id"] == "shared@example.test"
    assert data["write_consent_required"] is True
    assert "sharing" in data["disclosure"].lower()
    confirm = client.put(
        "/google-calendar/roles/plans",
        json={
            "preview_token": data["preview_token"],
            "publish_plan_ids": [],
            "consent": True,
        },
    )
    assert confirm.status_code == 409, confirm.text
    assert client.get("/google-calendar/status").json()["roles"] == {"plans": False, "recorded_work": False}
    assert not [r for r in google.traffic if r.method not in ("GET",) and "/calendar/v3/" in r.url.path]


def write_consent(client, google, source, role="plans"):
    from urllib.parse import parse_qs, urlsplit

    begun = client.post(f"/google-calendar/roles/{role}/consent", json={"source_id": source["id"]})
    assert begun.status_code == 200, begun.text
    query = parse_qs(urlsplit(begun.json()["authorization_url"]).query)
    assert "https://www.googleapis.com/auth/calendar.events.owned" in query["scope"][0].split()
    google.token_overrides["scope"] = (
        "https://www.googleapis.com/auth/calendar.readonly "
        "https://www.googleapis.com/auth/calendar.events.owned openid email"
    )
    result = client.post(
        "/google-calendar/connection/complete", json={"state": query["state"][0], "code": "private-write-code"}
    )
    assert result.status_code == 200, result.text


def enable(client, source, ids=(), role="plans"):
    preview = client.post(f"/google-calendar/roles/{role}/preview", json={"source_id": source["id"]})
    assert preview.status_code == 200, preview.text
    result = client.put(
        f"/google-calendar/roles/{role}",
        json={
            "preview_token": preview.json()["preview_token"],
            "publish_plan_ids": list(ids),
            "consent": True,
        },
    )
    assert result.status_code == 200, result.text
    return preview.json()


def create_plan(client, **extra):
    result = client.post(
        "/scheduled-sessions",
        json={
            "start_time": "2099-03-08T13:00:00Z",
            "end_time": "2099-03-08T14:00:00Z",
            **extra,
        },
    )
    assert result.status_code == 201, result.text
    return result.json()


def writable_google(client, google):
    """Observe provider effects only, never internal storage/collaborators."""
    import json
    from urllib.parse import unquote

    saved = {}
    original = google.handle

    def handle(request):
        path = unquote(request.url.path)
        if "/events/" in path or request.method == "POST" and path.endswith("/events"):
            import httpx

            google.traffic.append(request)
            calendar, _, event_id = path.split("/calendars/")[1].partition("/events")
            event_id = event_id.lstrip("/")
            if request.method == "POST":
                event = json.loads(request.content)
                key = (calendar, event["id"])
                if key in saved:
                    return httpx.Response(409, json={"error": "exists"})
                event = {**event, "etag": "saved-v1"}
                saved[key] = event
                google.events.setdefault(calendar, []).append(event)
                return httpx.Response(200, json=event)
            assert request.method == "GET"
            event = saved.get((calendar, event_id))
            return httpx.Response(200 if event else 404, json=event or {})
        return original(request)

    client.app.state.google_calendar_provider.http = __import__("httpx").Client(
        transport=__import__("httpx").MockTransport(handle)
    )
    return saved


def test_google_publication_previews_existing_plans_and_sends_only_explicit_selection(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    task = client.post("/api/tasks", json={"title": "Readable title", "description": "PRIVATE description"}).json()
    selected = create_plan(client, task_id=task["id"], notes="Existing plan note", tags="#private")
    omitted = create_plan(client)
    create_plan(client, start_time="2000-01-01T10:00:00Z", end_time="2000-01-01T11:00:00Z")
    saved = writable_google(client, google)
    write_consent(client, google, source)
    preview = enable(client, source, [selected["id"]])
    assert {p["id"] for p in preview["plans"]} == {selected["id"], omitted["id"]}
    assert saved == {}  # Confirmation durably queues; sending is separate.
    state = client.get("/google-calendar/publications").json()["publications"]
    assert len(state) == 1 and state[0]["state"] == "pending"
    assert client.post("/google-calendar/sync").status_code == 200
    assert len(saved) == 1
    (calendar, event_id), event = next(iter(saved.items()))
    assert calendar == "shared@example.test"
    assert event["summary"] == "Readable title"
    assert event["description"] == "Existing plan note"
    assert event["start"] == {"dateTime": "2099-03-08T13:00:00Z"}
    assert event["end"] == {"dateTime": "2099-03-08T14:00:00Z"}
    assert "PRIVATE" not in str(event) and "#private" not in str(event)
    linked = client.get("/google-calendar/publications").json()["publications"][0]
    assert linked["plan_id"] == selected["id"] and linked["event_id"] == event_id and linked["state"] == "saved"
    assert client.get("/sessions").json() == []


def test_google_publication_new_plans_opt_in_once_and_linked_reimports_are_not_second_plans(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source)
    enable(client, source)
    saved = writable_google(client, google)
    plan = create_plan(client, notes="Public plan note")
    create_plan(client, start_time="2000-01-01T10:00:00Z", end_time="2000-01-01T11:00:00Z")
    state = client.get("/google-calendar/publications").json()["publications"]
    assert len(state) == 1 and state[0]["plan_id"] == plan["id"]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    assert client.post("/google-calendar/sync").status_code == 200
    assert client.post("/google-calendar/sync").status_code == 200
    assert len(saved) == 1
    assert len([r for r in google.traffic if r.method == "POST" and r.url.path.endswith("/events")]) == 1
    imported = client.get(
        "/google-calendar/events", params={"start": "2099-03-08T00:00:00Z", "end": "2099-03-09T00:00:00Z"}
    ).json()
    assert imported == {"events": []}
    assert client.get(f"/scheduled-sessions/{plan['id']}").json() == plan
    assert client.get("/sessions").json() == []


def test_google_publication_role_replacement_disconnect_and_pause_do_not_retarget_intents(google_daemon):
    client, google = google_daemon
    google.calendars.append({"id": "other@example.test", "summary": "Other owned", "accessRole": "owner"})
    google.events["other@example.test"] = []
    connect(client)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    old, other = sources[1:]
    write_consent(client, google, old)
    enable(client, old)
    saved = writable_google(client, google)
    queued = create_plan(client)
    assert client.post("/google-calendar/pause").json()["paused"]
    count = len(google.traffic)
    assert client.post("/google-calendar/sync").json()["paused"]
    assert len(google.traffic) == count
    enable(client, other)  # Replacement does not redirect the old write.
    enable(client, old, role="recorded_work")
    assert client.get("/google-calendar/status").json()["roles"] == {"plans": True, "recorded_work": True}
    collision = client.post("/google-calendar/roles/recorded_work/preview", json={"source_id": other["id"]})
    assert collision.status_code == 409
    assert client.post("/google-calendar/resume").status_code == 200
    assert saved == {}
    fresh = create_plan(client)
    assert client.post("/google-calendar/sync").status_code == 200
    assert {calendar for calendar, _ in saved} == {"other@example.test"}
    links = client.get("/google-calendar/publications").json()["publications"]
    assert next(p for p in links if p["plan_id"] == queued["id"])["destination_enabled"] is False
    assert next(p for p in links if p["plan_id"] == fresh["id"])["state"] == "saved"
    create_plan(client)
    disconnected = client.post("/google-calendar/disconnect").json()
    assert disconnected["roles"] == {"plans": False, "recorded_work": False}
    connect(client)
    count = len(saved)
    assert client.post("/google-calendar/sync").status_code == 200
    assert len(saved) == count


def test_google_publication_pending_linked_schedule_mutations_refuse_without_touching_work(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source)
    enable(client, source)
    plan = create_plan(client)
    edited = client.put(
        f"/scheduled-sessions/{plan['id']}",
        json={
            "start_time": "2099-03-08T14:00:00Z",
            "end_time": "2099-03-08T15:00:00Z",
            "expected_revision": plan["revision"],
        },
    )
    assert edited.status_code == 409, edited.text
    assert edited.json()["code"] == "google_plan_review_required"
    preview = client.get(f"/scheduled-sessions/{plan['id']}/removal-preview").json()
    assert all(preview["blocked"][action] for action in ("remove_schedule", "delete_everything", "squeeze"))
    refused = client.post(
        f"/scheduled-sessions/{plan['id']}/removal",
        json={
            "operation_id": "google-remove-refused",
            "consent_token": preview["consent_token"],
            "action": "remove_schedule",
        },
    )
    assert refused.status_code == 409, refused.text
    assert client.get(f"/scheduled-sessions/{plan['id']}").json() == plan
    assert client.get("/sessions").json() == []


def test_google_publication_write_consent_completion_makes_no_calls_after_pause(google_daemon):
    from urllib.parse import parse_qs, urlsplit

    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    begun = client.post("/google-calendar/roles/plans/consent", json={"source_id": source["id"]}).json()
    state = parse_qs(urlsplit(begun["authorization_url"]).query)["state"][0]
    client.post("/google-calendar/pause")
    count = len(google.traffic)
    result = client.post("/google-calendar/connection/complete", json={"state": state, "code": "private-write-code"})
    assert result.status_code == 409, result.text
    assert len(google.traffic) == count


def test_google_publication_lost_acknowledgment_reconciles_across_daemon_restart(tmp_path):
    from test_agenda_migration import run_on

    database = tmp_path / "publication-restart.db"
    setup = """
import sys
sys.path.insert(0, 'tests')
import json
import httpx
from datetime import timedelta
from threading import Event
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime, connect
from test_google_calendar_publication import create_plan, enable, write_consent, writable_google
from timetrace.config import settings
from timetrace.main import create_daemon_app
from timetrace.services.google_calendar_provider import GoogleCalendarProvider
settings.port = 18797
fake = FakeGoogle()
app = create_daemon_app(focus_runtime_factory=QuietRuntime)
app.state.google_calendar_provider = GoogleCalendarProvider(
    client_id='synthetic-client', client_secret='synthetic-secret',
    redirect_uri='http://127.0.0.1:18797/google-calendar/oauth/callback',
    http=httpx.Client(transport=httpx.MockTransport(fake.handle)))
app.state.google_calendar_clock = lambda: fake.now
# Keep the real startup sync; periodic polls are not part of this restart scenario.
app.state.google_calendar_poll_interval = 60
startup_finished = Event()
startup_result = {}
runtime = app.state.google_calendar_runtime
sync = runtime.sync
def observe_sync(google, **options):
    startup = options.get('automatic') and options.get('startup')
    try:
        result = sync(google, **options)
        if startup:
            startup_result.update(result)
        return result
    finally:
        if startup:
            startup_finished.set()
runtime.sync = observe_sync
"""
    run_on(
        database,
        "-c",
        setup
        + """
with TestClient(app) as client:
    assert startup_finished.wait(10), 'Initial unconnected sync did not finish'
    connect(client)
    source = client.get('/google-calendar/calendars').json()['calendars'][1]
    fake.events[source['calendar_id']] = []
    write_consent(client, fake, source)
    enable(client, source)
    saved = writable_google(client, fake)
    transport = app.state.google_calendar_provider.http
    def lost_ack(request):
        response = transport.send(request)
        if request.method == 'POST' and request.url.path.endswith('/events'):
            raise httpx.ReadTimeout('synthetic lost acknowledgment', request=request)
        return response
    app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(lost_ack))
    plan = create_plan(client)
    sent = client.post('/google-calendar/sync')
    assert sent.status_code == 200 and sent.json()['in_flight'] is False
    links = client.get('/google-calendar/publications').json()['publications']
    assert len(saved) == len(links) == 1 and links[0]['state'] == 'uncertain'
    assert client.get('/sessions').json() == []
    (settings.db_file.parent / 'provider.json').write_text(json.dumps(list(saved.values())))
    (settings.db_file.parent / 'link.json').write_text(json.dumps(links[0]))
    (settings.db_file.parent / 'plan.json').write_text(json.dumps(plan))
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
fake.now += timedelta(minutes=2)
fake.window = ("2026-02-06T12:02:00Z", "2026-06-06T12:02:00Z")
events = json.loads((settings.db_file.parent / 'provider.json').read_text())
fake.events['shared@example.test'] = events
original = fake.handle
lookup_started, release_lookup = Event(), Event()
def restarted_provider(request):
    if '/events/' in request.url.path:
        lookup_started.set()
        assert release_lookup.wait(10), 'Restarted provider lookup was not released'
        fake.traffic.append(request)
        assert request.method == 'GET'
        assert request.url.path.endswith(events[0]['id'])
        return httpx.Response(200, json=events[0])
    assert request.method != 'POST' or request.url.path == '/token'
    return original(request)
app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(restarted_provider))
with TestClient(app) as client:
    try:
        assert lookup_started.wait(10), 'Startup did not look up the uncertain insert'
        coalesced = client.post('/google-calendar/sync')
        assert coalesced.status_code == 200 and coalesced.json()['in_flight'] is True
        pending = client.get('/google-calendar/publications').json()['publications']
        assert len(pending) == 1 and pending[0]['state'] == 'uncertain'
    finally:
        release_lookup.set()
    assert startup_finished.wait(10), 'Startup sync did not finish after the lookup was released'
    assert startup_result['in_flight'] is False and startup_result['run_id'] == coalesced.json()['run_id']
    links = client.get('/google-calendar/publications').json()['publications']
    previous = json.loads((settings.db_file.parent / 'link.json').read_text())
    assert len(links) == 1 and links[0]['state'] == 'saved'
    assert links[0]['id'] == previous['id'] and links[0]['event_id'] == previous['event_id']
    assert links[0]['etag'] == 'saved-v1'
    plan = json.loads((settings.db_file.parent / 'plan.json').read_text())
    assert client.get('/scheduled-sessions/' + plan['id']).json() == plan
    assert client.get('/sessions').json() == []
    assert any('/events/' in r.url.path for r in fake.traffic)
""",
    )


def test_google_publication_does_not_first_send_an_elapsed_plan_after_outage(google_daemon):
    from datetime import UTC, datetime

    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source)
    enable(client, source)
    saved = writable_google(client, google)
    plan = create_plan(client)
    google.now = datetime(2099, 3, 9, tzinfo=UTC)
    google.window = ("2099-02-07T00:00:00Z", "2099-06-07T00:00:00Z")
    assert client.post("/google-calendar/sync").status_code == 200
    assert saved == {}
    publication = client.get("/google-calendar/publications").json()["publications"][0]
    assert publication["state"] == "failure" and publication["error_code"] == "google_plan_elapsed"
    assert client.get(f"/scheduled-sessions/{plan['id']}").json() == plan


def test_google_publication_accepts_equivalent_provider_instants_not_false_conflicts(google_daemon):
    import httpx

    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source)
    enable(client, source)
    writable_google(client, google)
    transport = client.app.state.google_calendar_provider.http

    def normalized_response(request):
        response = transport.send(request)
        if request.method == "POST" and request.url.path.endswith("/events"):
            event = response.json()
            event["start"] = {"dateTime": "2099-03-08T08:00:00-05:00", "timeZone": "America/New_York"}
            event["end"] = {"dateTime": "2099-03-08T09:00:00-05:00", "timeZone": "America/New_York"}
            event.pop("description")
            return httpx.Response(200, json=event)
        return response

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(normalized_response))
    create_plan(client)
    assert client.post("/google-calendar/sync").status_code == 200
    link = client.get("/google-calendar/publications").json()["publications"][0]
    assert link["state"] == "saved", link


def test_google_publication_role_reads_and_disable_are_independent(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source, role="recorded_work")
    enable(client, source, role="recorded_work")
    roles = client.get("/google-calendar/roles")
    assert roles.status_code == 200, roles.text
    assert roles.json()["destinations"][0]["role"] == "recorded_work"
    assert roles.json()["destinations"][0]["destination"]["name"] == "Shared"
    saved = writable_google(client, google)
    create_plan(client)
    client.post("/google-calendar/sync")
    assert saved == {}  # Enabling work alone must not authorize Plans writes.
    disabled = client.delete("/google-calendar/roles/recorded_work")
    assert disabled.status_code == 200, disabled.text
    assert disabled.json()["roles"] == {"plans": False, "recorded_work": False}


def test_google_publication_revoked_ownership_or_renewed_readonly_grant_never_writes(google_daemon):
    from datetime import timedelta

    import httpx

    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source)
    enable(client, source)
    saved = writable_google(client, google)
    create_plan(client)
    google.calendars[1]["accessRole"] = "writer"  # Owned-only role, not just generic write access.
    client.post("/google-calendar/sync")
    assert saved == {}
    assert client.get("/google-calendar/publications").json()["publications"][0]["error_code"] == "google_access"
    google.calendars[1]["accessRole"] = "owner"
    google.now += timedelta(hours=2)
    transport = client.app.state.google_calendar_provider.http

    def downgraded_grant(request):
        if request.url.path == "/token":
            return httpx.Response(
                200,
                json={
                    "access_token": "renewed-readonly",
                    "expires_in": 3600,
                    "scope": "https://www.googleapis.com/auth/calendar.readonly openid email",
                },
            )
        return transport.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(downgraded_grant))
    client.post("/google-calendar/sync")
    assert saved == {}
    assert client.get("/google-calendar/publications").json()["publications"][0]["error_code"] == "google_write_consent"


def test_google_publication_wrong_account_write_consent_cannot_replace_read_connection(google_daemon):
    from urllib.parse import parse_qs, urlsplit

    import httpx

    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    begun = client.post("/google-calendar/roles/plans/consent", json={"source_id": source["id"]}).json()
    state = parse_qs(urlsplit(begun["authorization_url"]).query)["state"][0]
    google.token_overrides["scope"] = (
        "https://www.googleapis.com/auth/calendar.readonly "
        "https://www.googleapis.com/auth/calendar.events.owned openid email"
    )
    transport = client.app.state.google_calendar_provider.http

    def other_account(request):
        if request.url.path == "/v1/userinfo":
            return httpx.Response(200, json={"sub": "account-two", "email": "two@example.test"})
        return transport.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(other_account))
    refused = client.post("/google-calendar/connection/complete", json={"state": state, "code": "private-other-code"})
    assert refused.status_code == 409, refused.text
    status = client.get("/google-calendar/status").json()
    assert status["account"]["id"] == "account-one"
    assert "https://www.googleapis.com/auth/calendar.events.owned" not in status["granted_scopes"]
    assert status["roles"] == {"plans": False, "recorded_work": False}


def test_google_publication_changed_preview_needs_fresh_explicit_confirmation(google_daemon):
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source)
    plan = create_plan(client)
    preview = client.post("/google-calendar/roles/plans/preview", json={"source_id": source["id"]}).json()
    create_plan(client)
    refused = client.put(
        "/google-calendar/roles/plans",
        json={
            "preview_token": preview["preview_token"],
            "publish_plan_ids": [plan["id"]],
            "consent": True,
        },
    )
    assert refused.status_code == 409, refused.text
    assert refused.json()["code"] == "google_preview_stale"
    assert client.get("/google-calendar/publications").json()["publications"] == []
    assert client.get("/google-calendar/status").json()["roles"]["plans"] is False


def test_google_publication_keeps_reviewed_stop_actual_work_available_but_blocks_schedule_fit(
    google_daemon, monkeypatch
):
    from datetime import UTC, datetime

    from test_stop_review_67 import commit, linked_start, prepare, preview, select_plan

    import timetrace.services.multiple_timer_service as timers
    import timetrace.services.session_service as sessions

    class Clock(datetime):
        instant = datetime(2099, 3, 8, 13, 15, tzinfo=UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.instant

    monkeypatch.setattr(timers, "datetime", Clock)
    monkeypatch.setattr(sessions, "datetime", Clock)
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source)
    enable(client, source)
    task = client.post("/api/tasks", json={"title": "Explicit plan context"}).json()
    plan = create_plan(client, task_id=task["id"])
    saved = writable_google(client, google)
    client.post("/google-calendar/sync")
    timer = linked_start(client, task, plan)
    Clock.instant = datetime(2099, 3, 8, 13, 30, tzinfo=UTC)
    reviewed = prepare(client, timer)["timer"]
    selection = select_plan(client, plan)
    approval = preview(client, reviewed, **selection)
    assert any("Google" in reason for reason in approval["blocked"]["fit"])
    assert approval["blocked"]["actual"] == []
    result = commit(client, reviewed, approval, **selection)
    work = [client.get(f"/recorded-work/{identity}").json() for identity in result["recorded_work_ids"]]
    assert len(work) == 1 and work[0]["duration_seconds"] == 900
    assert work[0]["scheduled_session_id"] == plan["id"]
    current = client.get(f"/scheduled-sessions/{plan['id']}").json()
    assert current["start_time"] == plan["start_time"] and current["original_start"] == plan["original_start"]
    client.post("/google-calendar/sync")
    assert len(saved) == 1  # Native recording never publishes to Recorded Work in this slice.


def test_google_publication_existing_link_cannot_be_reauthorized_to_another_destination(google_daemon):
    client, google = google_daemon
    google.calendars.append({"id": "replacement@example.test", "summary": "Replacement", "accessRole": "owner"})
    connect(client)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    write_consent(client, google, sources[1])
    enable(client, sources[1])
    plan = create_plan(client)
    preview = client.post("/google-calendar/roles/plans/preview", json={"source_id": sources[2]["id"]}).json()
    assert plan["id"] not in {p["id"] for p in preview["plans"]}
    assert preview["existing_links"][0]["plan_id"] == plan["id"]
    refused = client.put(
        "/google-calendar/roles/plans",
        json={
            "preview_token": preview["preview_token"],
            "publish_plan_ids": [plan["id"]],
            "consent": True,
        },
    )
    assert refused.status_code == 409, refused.text
    assert client.get("/google-calendar/publications").json()["publications"][0]["calendar_id"] == "shared@example.test"


def test_google_publication_cannot_link_over_an_accepted_uncommitted_stop_edit(google_daemon, monkeypatch):
    from datetime import UTC, datetime

    from sqlalchemy import event
    from sqlalchemy.exc import OperationalError
    from test_stop_review_67 import linked_start, prepare, preview, select_plan

    import timetrace.db.session as storage
    import timetrace.services.multiple_timer_service as timers
    import timetrace.services.session_service as sessions

    class Clock(datetime):
        instant = datetime(2099, 3, 8, 13, 15, tzinfo=UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.instant

    monkeypatch.setattr(timers, "datetime", Clock)
    monkeypatch.setattr(sessions, "datetime", Clock)
    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source)
    task = client.post("/api/tasks", json={"title": "Accepted Stop context"}).json()
    plan = create_plan(client, task_id=task["id"])
    timer = linked_start(client, task, plan)
    Clock.instant = datetime(2099, 3, 8, 13, 30, tzinfo=UTC)
    reviewed = prepare(client, timer)["timer"]
    selection = select_plan(client, plan)
    stop_preview = preview(client, reviewed, **selection)
    publication = client.post("/google-calendar/roles/plans/preview", json={"source_id": source["id"]}).json()

    def disk_failure(connection):
        raise OperationalError("synthetic SQLite commit failure", {}, Exception("disk unavailable"))

    # Fault at SQLite's commit boundary; the real timer intent file remains durable.
    event.listen(storage.engine, "commit", disk_failure)
    try:
        failed = client.post(
            f"/timers/{timer['id']}/stop-commit",
            json={
                "operation_id": "stop-before-publication",
                "review_id": reviewed["stop_review"]["id"],
                "expected_revision": reviewed["revision"],
                "consent_token": stop_preview["consent_token"],
                "policy": "fit",
                **selection,
            },
        )
        assert failed.status_code == 409, failed.text
    finally:
        event.remove(storage.engine, "commit", disk_failure)
    assert client.get("/operations/stop-before-publication").json()["status"] == "pending_reconciliation"
    refused = client.put(
        "/google-calendar/roles/plans",
        json={
            "preview_token": publication["preview_token"],
            "publish_plan_ids": [plan["id"]],
            "consent": True,
        },
    )
    assert refused.status_code == 409, refused.text
    assert refused.json()["code"] == "correction_pending"
    assert client.get("/google-calendar/publications").json()["publications"] == []


def test_google_publication_link_suppression_does_not_hide_another_source_copy(google_daemon):
    client, google = google_daemon
    connect(client)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    write_consent(client, google, sources[1])
    enable(client, sources[1])
    saved = writable_google(client, google)
    create_plan(client)
    client.post("/google-calendar/sync")
    event = next(iter(saved.values()))
    google.events["team@example.test"] = [dict(event)]
    client.put("/google-calendar/selection", json={"source_ids": [s["id"] for s in sources]})
    client.post("/google-calendar/sync")
    imported = client.get(
        "/google-calendar/events", params={"start": "2099-03-08T00:00:00Z", "end": "2099-03-09T00:00:00Z"}
    ).json()["events"]
    assert len(imported) == 1 and imported[0]["calendar_id"] == "team@example.test"
    assert imported[0]["event_id"] == event["id"]
