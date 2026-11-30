"""Assembled #107 seam: production daemon HTTP, migrated SQLite, synthetic Google only."""

from test_google_calendar_api import google_daemon as google_daemon
from test_google_work_review import decide, entries, preview, setup_work, total, work_event


def actions(client):
    response = client.get("/google-calendar/actions")
    assert response.status_code == 200, response.text
    return response.json()


def action_items(client):
    return [item for group in actions(client)["groups"] for item in group["items"]]


def test_calendar_actions_dismissal_is_not_decline_and_previews_have_no_activity_text(google_daemon):
    client, google = google_daemon
    source = setup_work(client, google)
    google.events[source["calendar_id"]] = [work_event(summary="PRIVATE activity", description="PRIVATE note")]
    assert client.post("/google-calendar/sync").status_code == 200
    proposal = entries(client)[0]
    before = preview(client, proposal)
    item = next(item for item in action_items(client) if item["kind"] == "work_batch")
    assert item["state"] == "review" and item["resolved_at"] is None
    assert not item["dismissed"]
    assert "PRIVATE" not in str(actions(client))
    traffic = len(google.traffic)
    dismissed = client.post(
        f"/google-calendar/actions/{item['id']}/dismiss", json={"expected_revision": item["revision"]}
    )
    assert dismissed.status_code == 200, dismissed.text
    assert len(google.traffic) == traffic
    assert next(i for i in action_items(client) if i["id"] == item["id"])["dismissed"]
    assert entries(client)[0]["state"] == "pending" and total(client) == 0
    accepted = decide(client, proposal, before)
    assert accepted.status_code == 200, accepted.text
    assert total(client) == 0.5
    resolved = next(i for i in action_items(client) if i["id"] == item["id"])
    assert resolved["state"] == "resolved" and resolved["resolved_at"] is not None
    assert len(client.get("/sessions").json()) == 1
    assert decide(client, proposal, before).json() == accepted.json()


def test_calendar_actions_changed_review_reopens_and_resolved_display_expires_not_unresolved(google_daemon):
    from datetime import timedelta

    client, google = google_daemon
    source = setup_work(client, google)
    event = work_event()
    google.events[source["calendar_id"]] = [event]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    item = action_items(client)[0]
    assert decide(client, proposal, preview(client, proposal), "decline").status_code == 200
    assert action_items(client)[0]["state"] == "resolved"
    event.update(description="Changed material", etag="v2")
    client.post("/google-calendar/sync")
    changed = next(i for i in action_items(client) if i["state"] == "review")
    assert changed["id"] != item["id"]  # A material change belongs to a new proposal batch.
    assert not changed["dismissed"]
    stale = client.post(f"/google-calendar/actions/{item['id']}/dismiss", json={"expected_revision": item["revision"]})
    assert stale.status_code == 409 and stale.json()["code"] == "google_action_stale"
    assert total(client) == 0
    assert client.post("/google-calendar/pause").status_code == 200
    traffic = len(google.traffic)
    google.now += timedelta(days=31)
    assert action_items(client)[0]["id"] == changed["id"]
    assert len(google.traffic) == traffic  # Cached reads never refresh even expired credentials.
    # Resolve explicitly, then measure the 30-day display boundary with controlled time.
    assert client.post("/google-calendar/resume").status_code == 200
    assert decide(client, proposal, preview(client, proposal), "decline").status_code == 200
    resolved = action_items(client)[0]
    assert resolved["state"] == "resolved"
    client.post("/google-calendar/pause")
    google.now += timedelta(days=30)
    assert action_items(client)[0]["id"] == changed["id"]
    google.now += timedelta(microseconds=1)
    assert action_items(client) == []
    assert entries(client)[0]["state"] == "declined" and total(client) == 0


def test_calendar_actions_pending_dismissal_is_not_cancel_and_disabled_destination_stays_visible(google_daemon):
    from test_google_calendar_work_publication import preview as upload_preview
    from test_google_calendar_work_publication import publish, record

    client, google = google_daemon
    setup_work(client, google)
    work = record(client)
    native = client.get(f"/recorded-work/{work['id']}").json()
    link = publish(client, work, upload_preview(client, work)).json()
    item = next(i for i in action_items(client) if i["target_id"] == link["id"])
    assert item["state"] == "pending"
    client.post(f"/google-calendar/actions/{item['id']}/dismiss", json={"expected_revision": item["revision"]})
    assert client.get("/google-calendar/publications").json()["publications"][0]["state"] == "pending"
    assert client.delete("/google-calendar/roles/recorded_work").status_code == 200
    changed = next(i for i in action_items(client) if i["id"] == item["id"])
    assert changed["state"] == "stale" and not changed["dismissed"]
    traffic = len(google.traffic)
    assert client.post(f"/google-calendar/publications/{link['id']}/cancel").status_code == 200
    resolved = next(i for i in action_items(client) if i["id"] == item["id"])
    assert resolved["state"] == "resolved"
    assert client.get(f"/recorded-work/{work['id']}").json() == native
    assert len(google.traffic) == traffic


def test_calendar_actions_readonly_failure_and_recovery_keep_last_success_and_zero_credit(google_daemon):
    from test_google_calendar_api import connect

    client, google = google_daemon
    connect(client)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    client.put("/google-calendar/selection", json={"source_ids": [s["id"] for s in sources]})
    assert client.post("/google-calendar/sync").status_code == 200
    assert action_items(client) == []
    before = client.get("/google-calendar/status").json()
    google.fail_calendar = sources[0]["calendar_id"]
    assert client.post("/google-calendar/sync").status_code == 200
    failed = client.get("/google-calendar/status").json()
    source = next(s for s in failed["calendars"] if s["id"] == sources[0]["id"])
    assert source["last_success"] == before["calendars"][0]["last_success"]
    assert source["stale"] and source["recovery"] == "reconnect"
    item = next(i for i in action_items(client) if i["target_id"] == source["id"])
    assert item["state"] == "stale"
    assert "private-" not in str(actions(client))
    google.fail_calendar = None
    assert client.post(f"/google-calendar/sources/{source['id']}/retry").status_code == 200
    assert next(i for i in action_items(client) if i["id"] == item["id"])["state"] == "resolved"
    assert failed["roles"] == {"plans": False, "recorded_work": False}
    assert all("owned" not in scope for scope in failed["granted_scopes"])
    assert all(r.method == "GET" or r.url.path == "/token" for r in google.traffic)
    assert client.get("/sessions").json() == [] and total(client) == 0


def test_calendar_actions_other_connected_account_cannot_read_or_dismiss_previous_items(google_daemon):
    import httpx
    from test_google_calendar_api import connect

    client, google = google_daemon
    source = setup_work(client, google)
    google.events[source["calendar_id"]] = [work_event()]
    client.post("/google-calendar/sync")
    item = action_items(client)[0]
    assert client.post("/google-calendar/disconnect").status_code == 200
    transport = client.app.state.google_calendar_provider.http

    def other_account(request):
        if request.url.path == "/v1/userinfo":
            return httpx.Response(200, json={"sub": "account-two", "email": "two@example.test"})
        return transport.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(other_account))
    connect(client)
    assert actions(client) == {"groups": [], "unresolved_count": 0}
    assert (
        client.post(
            f"/google-calendar/actions/{item['id']}/dismiss", json={"expected_revision": item["revision"]}
        ).status_code
        == 404
    )


def test_calendar_actions_and_one_work_copy_survive_real_interpreter_restarts_after_lost_ack(tmp_path):
    import os

    from process_test_support import run

    env = {
        **os.environ,
        "TIMETRACE_DB_FILE": str(tmp_path / "acceptance.db"),
        "TIMETRACE_TIMER_STATE_FILE": str(tmp_path / "timer.json"),
        "TMPDIR": str(tmp_path),
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
        "TIMETRACE_PORT": "18797",
    }
    setup = """
import sys
sys.path.insert(0, 'tests')
import json
import httpx
from datetime import timedelta
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime
from test_google_calendar_acceptance import action_items
from test_google_calendar_work_publication import setup_work, record, preview, publish
from timetrace.config import settings
from timetrace.main import create_daemon_app
from timetrace.services.google_calendar_provider import GoogleCalendarProvider
fake = FakeGoogle()
app = create_daemon_app(focus_runtime_factory=QuietRuntime)
app.state.google_calendar_provider = GoogleCalendarProvider(
    client_id='synthetic-client', client_secret='synthetic-secret',
    redirect_uri='http://127.0.0.1:18797/google-calendar/oauth/callback',
    http=httpx.Client(transport=httpx.MockTransport(fake.handle)))
app.state.google_calendar_clock = lambda: fake.now
receipt = settings.db_file.parent / 'provider-receipt.json'
"""
    run(
        setup
        + """
with TestClient(app) as client:
    source, saved = setup_work(client, fake)
    work = record(client, notes='Public entry note')
    link = publish(client, work, preview(client, work)).json()
    transport = app.state.google_calendar_provider.http
    def lost_ack(request):
        result = transport.send(request)
        if request.method == 'POST' and request.url.path.endswith('/events'):
            raise httpx.ReadTimeout('Synthetic accepted insert', request=request)
        return result
    app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(lost_ack))
    assert client.post('/google-calendar/sync').status_code == 200
    links = client.get('/google-calendar/publications').json()['publications']
    assert len(links) == len(saved) == 1 and links[0]['state'] == 'uncertain'
    item = next(i for i in action_items(client) if i['target_id'] == link['id'])
    assert item['state'] == 'failure'
    assert client.post('/google-calendar/actions/' + item['id'] + '/dismiss',
        json={'expected_revision':item['revision']}).status_code == 200
    refused = client.post('/google-calendar/publications/' + link['id'] + '/cancel')
    assert refused.status_code == 409 and refused.json()['code'] == 'google_outcome_reconciliation_required'
    assert len(client.get('/sessions').json()) == 1
    native = client.get('/recorded-work/' + work['id']).json()
    assert native['duration_seconds'] == 3600
    assert client.post('/google-calendar/pause').status_code == 200
    receipt.write_text(json.dumps({'link':link, 'item':item, 'work':native, 'events':list(saved.values())}))
""",
        env,
        timeout=180,
    )
    run(
        setup
        + """
previous = json.loads(receipt.read_text())
fake.events['shared@example.test'] = previous['events']
fake.now += timedelta(minutes=2)
fake.window = ('2026-02-06T12:02:00Z', '2026-06-06T12:02:00Z')
original = fake.handle
observed = []
def reconcile(request):
    if '/calendar/v3/' in request.url.path:
        observed.append(request.method)
        assert request.method == 'GET'  # An accepted insert must never be repeated.
    if '/events/' in request.url.path:
        assert request.url.path.endswith(previous['link']['event_id'])
        return httpx.Response(200, json=previous['events'][0])
    return original(request)
app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(reconcile))
with TestClient(app) as client:
    item = next(i for i in action_items(client) if i['id'] == previous['item']['id'])
    assert item['dismissed'] and item['state'] == 'failure' and observed == []
    assert client.post('/google-calendar/resume').status_code == 200
    assert client.post('/google-calendar/sync').status_code == 200
    links = client.get('/google-calendar/publications').json()['publications']
    assert len(links) == 1 and links[0]['id'] == previous['link']['id'] and links[0]['state'] == 'saved'
    assert links[0]['event_id'] == previous['events'][0]['id']
    assert client.get('/recorded-work/' + previous['work']['id']).json() == previous['work']
    assert len(client.get('/sessions').json()) == len(previous['events']) == 1
    totals = client.get('/recorded-work-progress', params={'start_date':'2000-01-04','end_date':'2000-01-04'}).json()
    assert totals['elapsed_recorded_time']['total'] == totals['unassigned_recorded_time']['total'] == 1
    resolved = next(i for i in action_items(client) if i['id'] == item['id'])
    assert resolved['state'] == 'resolved' and resolved['resolved_at']
    receipt.write_text(json.dumps({**previous, 'resolved':resolved}))
    assert observed and client.post('/google-calendar/pause').status_code == 200
""",
        env,
        timeout=180,
    )
    run(
        setup
        + """
previous = json.loads(receipt.read_text())
app.state.google_calendar_provider = object()  # All reads while paused are transport-free.
with TestClient(app) as client:
    assert next(i for i in action_items(client) if i['id'] == previous['item']['id']) == previous['resolved']
    assert len(client.get('/sessions').json()) == len(previous['events']) == 1
    assert client.get('/recorded-work/' + previous['work']['id']).json() == previous['work']
""",
        env,
        timeout=180,
    )


def test_calendar_actions_one_review_batch_counts_once_and_partial_approval_keeps_group(google_daemon):
    client, google = google_daemon
    source = setup_work(client, google)
    google.events[source["calendar_id"]] = [
        work_event("first"),
        work_event("second", start={"dateTime": "2026-01-01T10:00:00Z"}, end={"dateTime": "2026-01-01T10:30:00Z"}),
    ]
    client.post("/google-calendar/sync")
    pending = entries(client)
    grouped = action_items(client)
    assert len(grouped) == 1 and grouped[0]["kind"] == "work_batch"
    assert grouped[0]["item_count"] == 2 and actions(client)["unresolved_count"] == 1
    identity = grouped[0]["id"]
    assert decide(client, pending[0], preview(client, pending[0])).status_code == 200
    remaining = action_items(client)
    assert len(remaining) == 1 and remaining[0]["id"] == identity
    assert remaining[0]["state"] == "review" and remaining[0]["item_count"] == 1
    assert total(client) == 0.5
    assert decide(client, pending[1], preview(client, pending[1]), "decline").status_code == 200
    assert action_items(client)[0]["state"] == "resolved" and actions(client)["unresolved_count"] == 0
    assert total(client) == 0.5


def test_calendar_actions_resolution_retention_starts_at_decision_not_next_inbox_read(google_daemon):
    from datetime import timedelta

    client, google = google_daemon
    source = setup_work(client, google)
    google.events[source["calendar_id"]] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    assert action_items(client)[0]["state"] == "review"
    assert decide(client, proposal, preview(client, proposal), "decline").status_code == 200
    google.now += timedelta(days=31)
    assert action_items(client) == []


def test_calendar_assembled_roles_selection_replacement_and_review_preserve_independent_credit(google_daemon):
    from urllib.parse import unquote

    from test_google_calendar_plan_sync import fake_writes
    from test_google_calendar_publication import create_plan, enable
    from test_google_calendar_work_publication import preview as upload_preview
    from test_google_calendar_work_publication import publish, record

    client, google = google_daemon
    google.calendars.extend(
        [
            {"id": "plans@example.test", "summary": "Owned Plans", "accessRole": "owner"},
            {"id": "replacement@example.test", "summary": "Replacement", "accessRole": "owner"},
        ]
    )
    google.events.update({"shared@example.test": [], "plans@example.test": [], "replacement@example.test": []})
    work_source = setup_work(client, google)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    reader, _, plans_source, replacement = sources
    assert client.post("/google-calendar/roles/plans/preview", json={"source_id": reader["id"]}).status_code == 400
    assert client.post("/google-calendar/roles/plans/preview", json={"source_id": work_source["id"]}).status_code == 409
    enable(client, plans_source)
    assert not plans_source["selected"]  # Visibility is not write authority.
    client.put("/google-calendar/selection", json={"source_ids": [reader["id"]]})
    fake_writes(client, google)
    plan = create_plan(client, notes="Public plan note")
    work = record(client, start_time="2026-01-01T09:00:00Z", end_time="2026-01-01T09:30:00Z")
    link = publish(client, work, upload_preview(client, work)).json()
    assert total(client) == 0.5  # Native credit precedes provider success.
    assert client.post("/google-calendar/sync").status_code == 200
    assert len(google.events["plans@example.test"]) == len(google.events["shared@example.test"]) == 1
    assert {e["calendar_id"] for e in client.get("/google-calendar/events").json()["events"]} == {reader["calendar_id"]}
    assert client.post("/google-calendar/pause").status_code == 200
    queued = create_plan(client)
    traffic = len(google.traffic)
    enable(client, replacement)
    assert client.post("/google-calendar/sync").json()["paused"]
    assert len(google.traffic) == traffic
    google.events["shared@example.test"].append(
        work_event("review", start={"dateTime": "2026-01-01T10:00:00Z"}, end={"dateTime": "2026-01-01T10:30:00Z"})
    )
    assert client.post("/google-calendar/resume").status_code == 200
    links = client.get("/google-calendar/publications").json()["publications"]
    assert next(p for p in links if p.get("plan_id") == queued["id"])["destination_enabled"] is False
    assert next(p for p in links if p["id"] == link["id"])["state"] == "saved"
    assert len(google.events["plans@example.test"]) == 1 and google.events["replacement@example.test"] == []
    proposed = entries(client)[0]
    assert total(client) == 0.5
    assert decide(client, proposed, preview(client, proposed)).status_code == 200
    assert total(client) == 1 and len(client.get("/sessions").json()) == 2
    assert client.get(f"/scheduled-sessions/{plan['id']}").json() == plan
    assert client.get("/google-calendar/status").json()["roles"] == {"plans": True, "recorded_work": True}
    outgoing = [r for r in google.traffic if r.method != "GET" and "/calendar/v3/" in r.url.path]
    assert len(outgoing) == 2
    assert {unquote(r.url.path).split("/calendars/")[1].split("/events")[0] for r in outgoing} == {
        "plans@example.test",
        "shared@example.test",
    }


def test_calendar_manual_sync_waits_for_discovery_instead_of_claiming_unstarted_sync(google_daemon):
    from concurrent.futures import ThreadPoolExecutor, TimeoutError
    from threading import Event

    import httpx
    import pytest
    from test_google_calendar_api import connect

    client, google = google_daemon
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][0]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    entered, release = Event(), Event()
    original = google.handle

    def held_discovery(request):
        if request.url.path.endswith("/calendarList"):
            entered.set()
            assert release.wait(10)
        return original(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(held_discovery))
    with ThreadPoolExecutor(max_workers=2) as pool:
        discovery = pool.submit(client.get, "/google-calendar/calendars")
        try:
            assert entered.wait(10)
            sync = pool.submit(client.post, "/google-calendar/sync")
            # Bounded thread coordination, not a domain-clock sleep. Discovery isn't a sync run.
            with pytest.raises(TimeoutError):
                sync.result(timeout=0.2)
        finally:
            release.set()
        assert discovery.result(timeout=10).status_code == 200
        result = sync.result(timeout=10)
    assert result.status_code == 200 and result.json()["in_flight"] is False
    assert len(client.get("/google-calendar/events").json()["events"]) == 1
    assert any(r.url.path.endswith("/events") for r in google.traffic)
