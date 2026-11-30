"""#101: ordinary Plans sync through production HTTP, SQLite and fake Google."""

import pytest
from test_google_calendar_api import connect
from test_google_calendar_api import google_daemon as google_daemon
from test_google_calendar_publication import enable, write_consent


def setup_plans(client, google):
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source)
    enable(client, source)
    from datetime import UTC, datetime

    google.now = datetime(2099, 3, 8, 12, tzinfo=UTC)
    google.window = ("2099-02-06T12:00:00Z", "2099-06-06T12:00:00Z")
    fake_writes(client, google)
    return source


def fake_writes(client, google):
    import json
    from urllib.parse import unquote

    import httpx

    original = google.handle

    def handle(request):
        path = unquote(request.url.path)
        if "/events/" not in path and not (request.method == "POST" and path.endswith("/events")):
            return original(request)
        google.traffic.append(request)
        calendar, _, identity = path.split("/calendars/")[1].partition("/events")
        identity = identity.lstrip("/")
        events = google.events.setdefault(calendar, [])
        found = next((e for e in events if e["id"] == identity), None)
        if request.method == "POST":
            created = {**json.loads(request.content), "etag": "v1"}
            if any(e["id"] == created["id"] for e in events):
                return httpx.Response(409, json={})
            events.append(created)
            return httpx.Response(200, json=created)
        if request.method == "GET":
            return httpx.Response(200 if found else 404, json=found or {})
        if not found:
            return httpx.Response(404, json={})
        if request.headers.get("if-match") != found["etag"]:
            return httpx.Response(412, json={})
        if request.method == "PATCH":
            found.update(json.loads(request.content))
            found["etag"] += "-next"
            return httpx.Response(200, json=found)
        assert request.method == "DELETE"
        events.remove(found)
        return httpx.Response(204)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))


def event(identity="google-plan", **extra):
    return {
        "id": identity,
        "etag": "v1",
        "summary": "Google plan",
        "description": "Plan note",
        "start": {"dateTime": "2099-03-08T13:00:00Z"},
        "end": {"dateTime": "2099-03-08T14:00:00Z"},
        **extra,
    }


def plans(client):
    return client.get("/agenda", params={"start": "2099-03-08T00:00:00Z", "end": "2099-03-10T00:00:00Z"}).json()[
        "items"
    ]


def test_google_created_plan_is_taskless_and_moves_without_earlier_original(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = [event()]
    assert client.post("/google-calendar/sync").status_code == 200
    found = plans(client)
    assert len(found) == 1, found
    plan = found[0]
    assert plan["task_id"] is None and plan["notes"] == "Plan note" and plan["title"] == "Google plan"
    google.events[source["calendar_id"]][0] = event(
        etag="v2", start={"dateTime": "2099-03-08T15:00:00Z"}, end={"dateTime": "2099-03-08T16:00:00Z"}
    )
    assert client.post("/google-calendar/sync").status_code == 200
    moved = client.get("/scheduled-sessions/" + plan["id"]).json()
    assert moved["id"] == plan["id"] and moved["start_time"] == "2099-03-08T15:00:00Z"
    assert moved["original_start"] == moved["start_time"] and moved["original_end"] == moved["end_time"]
    assert client.get("/sessions").json() == []
    assert client.get("/api/tasks?status=all").json() == []


def test_linked_plan_merges_unrelated_edits_and_reviews_same_field(google_daemon):
    from test_google_calendar_publication import create_plan

    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = []
    task = client.post("/api/tasks", json={"title": "Do not rename task"}).json()
    plan = create_plan(client, task_id=task["id"], notes="Base note")
    client.post("/google-calendar/sync")
    remote = google.events[source["calendar_id"]][0]
    remote["description"], remote["etag"] = "Google note", "v2"
    edit = client.put(
        "/scheduled-sessions/" + plan["id"],
        json={
            "start_time": "2099-03-08T15:00:00Z",
            "end_time": "2099-03-08T16:00:00Z",
            "title": "Only this plan",
            "expected_revision": plan["revision"],
        },
    )
    assert edit.status_code == 200, edit.text
    assert client.post("/google-calendar/sync").status_code == 200
    merged = client.get("/scheduled-sessions/" + plan["id"]).json()
    assert merged["notes"] == "Google note" and merged["title"] == "Only this plan"
    assert merged["original_start"] == "2099-03-08T13:00:00Z"
    assert remote["summary"] == "Only this plan" and remote["description"] == "Google note"
    assert remote["start"]["dateTime"] == "2099-03-08T15:00:00+00:00"
    assert client.get("/api/tasks/" + task["id"]).json()["title"] == "Do not rename task"
    remote["summary"], remote["etag"] = "Google title", "v3"
    edit = client.put(
        "/scheduled-sessions/" + plan["id"],
        json={
            "start_time": merged["start_time"],
            "end_time": merged["end_time"],
            "title": "Local title",
            "expected_revision": merged["revision"],
        },
    )
    assert edit.status_code == 200, edit.text
    client.post("/google-calendar/sync")
    conflicts = client.get("/google-calendar/plan-reviews").json()["reviews"]
    assert len(conflicts) == 1 and conflicts[0]["fields"] == ["title"]
    assert conflicts[0]["local"]["title"] == "Local title"
    assert conflicts[0]["google"]["title"] == "Google title"
    assert remote["summary"] == "Google title"
    resolved = client.post(
        "/google-calendar/plan-reviews/" + conflicts[0]["id"],
        json={"consent_token": conflicts[0]["consent_token"], "choice": "google", "consent": True},
    )
    assert resolved.status_code == 200, resolved.text
    client.post("/google-calendar/sync")
    assert client.get("/scheduled-sessions/" + plan["id"]).json()["title"] == "Google title"
    assert client.get("/google-calendar/plan-reviews").json() == {"reviews": []}
    assert client.get("/sessions").json() == []


def test_google_safe_deletion_and_local_removal_disclose_only_plans_copy(google_daemon):
    from test_google_calendar_publication import create_plan

    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = [event()]
    client.post("/google-calendar/sync")
    plan = plans(client)[0]
    google.events[source["calendar_id"]] = []
    deleted = client.post("/google-calendar/sync")
    assert deleted.status_code == 200, deleted.text
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 404
    native = create_plan(client)
    client.post("/google-calendar/sync")
    preview = client.get("/scheduled-sessions/" + native["id"] + "/removal-preview").json()
    assert preview["blocked"]["remove_schedule"] == []
    disclosure = preview["google_effect"]
    assert disclosure["calendar_id"] == source["calendar_id"] and disclosure["action"] == "remove_linked_plans_copy"
    assert preview["blocked"]["delete_everything"] and preview["blocked"]["squeeze"]
    result = client.post(
        "/scheduled-sessions/" + native["id"] + "/removal",
        json={
            "operation_id": "remove-plans-copy",
            "consent_token": preview["consent_token"],
            "action": "remove_schedule",
        },
    )
    assert result.status_code == 200, result.text
    client.post("/google-calendar/sync")
    assert google.events[source["calendar_id"]] == []
    assert client.get("/sessions").json() == []
    assert client.get("/operations/plan-removal:remove-plans-copy").json()["status"] == "finalized"


def test_plan_deletion_conflict_requires_fresh_review_and_can_keep_local_plan(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = [event()]
    client.post("/google-calendar/sync")
    plan = plans(client)[0]
    changed = client.put(
        "/scheduled-sessions/" + plan["id"],
        json={
            "start_time": plan["start_time"],
            "end_time": plan["end_time"],
            "notes": "Keep local edit",
            "expected_revision": plan["revision"],
        },
    )
    assert changed.status_code == 200, changed.text
    google.events[source["calendar_id"]] = []
    client.post("/google-calendar/sync")
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert review["fields"] == ["deletion"] and review["google"] is None
    assert client.get("/scheduled-sessions/" + plan["id"]).json()["notes"] == "Keep local edit"
    result = client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={"consent_token": review["consent_token"], "choice": "local", "consent": True},
    )
    assert result.status_code == 200, result.text
    client.post("/google-calendar/sync")
    assert client.get("/google-calendar/plan-reviews").json() == {"reviews": []}
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 200
    assert google.events[source["calendar_id"]] == []


def test_google_plan_local_assignment_and_move_keep_current_originals(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = [event()]
    client.post("/google-calendar/sync")
    plan = plans(client)[0]
    task = client.post("/api/tasks", json={"title": "Explicit assignment"}).json()
    result = client.put(
        "/scheduled-sessions/" + plan["id"],
        json={
            "start_time": "2099-03-08T17:00:00Z",
            "end_time": "2099-03-08T18:00:00Z",
            "task_id": task["id"],
            "expected_revision": plan["revision"],
        },
    )
    assert result.status_code == 200, result.text
    moved = result.json()
    assert moved["task_id"] == task["id"]
    assert moved["original_start"] == moved["start_time"] == "2099-03-08T17:00:00Z"
    assert moved["original_end"] == moved["end_time"]
    client.post("/google-calendar/sync")
    assert google.events[source["calendar_id"]][0]["summary"] == "Google plan"


def test_local_deletion_vs_google_edit_is_reviewed_without_losing_google_edit(google_daemon):
    from test_google_calendar_publication import create_plan

    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = []
    plan = create_plan(client)
    client.post("/google-calendar/sync")
    preview = client.get("/scheduled-sessions/" + plan["id"] + "/removal-preview").json()
    client.post(
        "/scheduled-sessions/" + plan["id"] + "/removal",
        json={
            "operation_id": "delete-conflict",
            "consent_token": preview["consent_token"],
            "action": "remove_schedule",
        },
    )
    remote = google.events[source["calendar_id"]][0]
    remote["summary"], remote["etag"] = "Google edit after deletion", "v2"
    client.post("/google-calendar/sync")
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert review["fields"] == ["deletion"] and review["local"] is None
    assert remote["summary"] == "Google edit after deletion"
    resolved = client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={"consent_token": review["consent_token"], "choice": "local", "consent": True},
    )
    assert resolved.status_code == 200, resolved.text
    client.post("/google-calendar/sync")
    assert google.events[source["calendar_id"]] == []
    assert client.get("/sessions").json() == []


def test_past_plan_deletion_requires_review_and_pause_prevents_review_calls(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = [
        event(start={"dateTime": "2099-03-07T13:00:00Z"}, end={"dateTime": "2099-03-07T14:00:00Z"})
    ]
    client.post("/google-calendar/sync")
    link = client.get("/google-calendar/publications").json()["publications"][0]
    plan = client.get("/scheduled-sessions/" + link["plan_id"]).json()
    # Task assignment to past/linked history is not inferred or silently enabled by sync.
    google.events[source["calendar_id"]] = []
    client.post("/google-calendar/sync")
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 200
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert review["fields"] == ["deletion"]
    client.post("/google-calendar/pause")
    from datetime import timedelta

    google.now += timedelta(hours=2)
    count = len(google.traffic)
    refused = client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={"consent_token": review["consent_token"], "choice": "google", "consent": True},
    )
    assert refused.status_code == 409, refused.text
    assert len(google.traffic) == count


def test_linked_kind_and_role_changes_never_remove_plan_or_touch_work_destination(google_daemon):
    client, google = google_daemon
    google.calendars.append({"id": "work@example.test", "summary": "Work", "accessRole": "owner"})
    google.events["work@example.test"] = []
    source = setup_plans(client, google)
    work_source = client.get("/google-calendar/calendars").json()["calendars"][2]
    enable(client, work_source, role="recorded_work")
    google.events[source["calendar_id"]] = [event()]
    client.post("/google-calendar/sync")
    plan = plans(client)[0]
    remote = google.events[source["calendar_id"]][0]
    remote.update(start={"date": "2099-03-08"}, end={"date": "2099-03-09"}, etag="date-v2")
    assert client.post("/google-calendar/sync").status_code == 200
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert review["fields"] == ["event_kind"]
    # Returning to timed then moving across roles still cannot become native work or safe deletion.
    remote.update(event(etag="timed-v3"))
    client.post("/google-calendar/sync")
    google.events[source["calendar_id"]] = []
    google.events["work@example.test"] = [remote]
    client.post("/google-calendar/sync")
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert review["fields"] == ["role"]
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 200
    assert client.get("/sessions").json() == []
    assert not [r for r in google.traffic if "work%40example.test/events" in str(r.url) and r.method != "GET"]


def test_google_plan_history_review_preserves_explicit_work_and_rejects_stale_choice(google_daemon):
    from test_google_calendar_publication import create_plan

    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = []
    task = client.post("/api/tasks", json={"title": "Recorded activity"}).json()
    plan = create_plan(client, task_id=task["id"])
    client.post("/google-calendar/sync")
    payload = {
        "task_id": task["id"],
        "start_time": "2000-03-08T13:00:00Z",
        "end_time": "2000-03-08T14:00:00Z",
        "scheduled_session_id": plan["id"],
        "expected_plan_revision": plan["revision"],
        "notes": "Recorded entry note",
    }
    preview = client.post("/recorded-work/preview", json=payload).json()
    created = client.post(
        "/recorded-work", json={**payload, "operation_id": "record-once", "consent_token": preview["consent_token"]}
    )
    assert created.status_code == 201, created.text
    work = created.json()
    remote = google.events[source["calendar_id"]][0]
    remote["summary"], remote["etag"] = "Review linked history", "v2"
    client.post("/google-calendar/sync")
    assert client.get("/scheduled-sessions/" + plan["id"]).json().get("title") is None
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert review["fields"] == ["history"]
    remote["description"], remote["etag"] = "New note invalidates approval", "v3"
    rejected = client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={"consent_token": review["consent_token"], "choice": "google", "consent": True},
    )
    assert rejected.status_code == 409 and rejected.json()["code"] == "google_review_stale"
    client.post("/google-calendar/sync")
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    accepted = client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={"consent_token": review["consent_token"], "choice": "google", "consent": True},
    )
    assert accepted.status_code == 200, accepted.text
    assert client.get("/scheduled-sessions/" + plan["id"]).json()["title"] == "Review linked history"
    assert client.get("/recorded-work/" + work["id"]).json()["duration_seconds"] == 3600
    google.events[source["calendar_id"]] = []
    client.post("/google-calendar/sync")
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 200
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    accepted = client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={"consent_token": review["consent_token"], "choice": "google", "consent": True},
    )
    assert accepted.status_code == 200, accepted.text
    preserved = client.get("/recorded-work/" + work["id"]).json()
    assert preserved["scheduled_session_id"] is None
    assert preserved["start_time"] == "2000-03-08T13:00:00Z" and preserved["duration_seconds"] == 3600
    assert preserved["notes"] == "Recorded entry note" and preserved["task_id"] == task["id"]
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 404


def test_plan_update_and_delete_lost_acknowledgments_converge_across_daemon_restarts(tmp_path):
    from test_agenda_migration import run_on

    database = tmp_path / "plan-sync-restart.db"
    setup = """
import sys
sys.path.insert(0, 'tests')
import json
import httpx
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime, connect
from test_google_calendar_publication import create_plan, enable, write_consent
from test_google_calendar_plan_sync import fake_writes
from timetrace.config import settings
from timetrace.main import create_daemon_app
from timetrace.services.google_calendar_provider import GoogleCalendarProvider
settings.port = 18797
fake = FakeGoogle()
fake.events['shared@example.test'] = []
provider_file = settings.db_file.parent / 'provider-events.json'
if provider_file.exists():
    fake.events['shared@example.test'] = json.loads(provider_file.read_text())
app = create_daemon_app(focus_runtime_factory=QuietRuntime)
app.state.google_calendar_provider = GoogleCalendarProvider(
    client_id='synthetic-client', client_secret='synthetic-secret',
    redirect_uri='http://127.0.0.1:18797/google-calendar/oauth/callback',
    http=httpx.Client(transport=httpx.MockTransport(fake.handle)))
app.state.google_calendar_clock = lambda: fake.now
client = TestClient(app)
fake_writes(client, fake)
def sync_finished():
    import time
    deadline = time.monotonic() + 10
    while True:
        response = client.post('/google-calendar/sync')
        assert response.status_code == 200, response.text
        if not response.json().get('in_flight'):
            return
        assert time.monotonic() < deadline
"""
    run_on(
        database,
        "-c",
        setup
        + """
with client:
    connect(client)
    source = client.get('/google-calendar/calendars').json()['calendars'][1]
    write_consent(client, fake, source)
    enable(client, source)
    plan = create_plan(client)
    sync_finished()
    edit = client.put('/scheduled-sessions/' + plan['id'], json={
        'start_time': plan['start_time'], 'end_time': plan['end_time'],
        'notes': 'Durable edit', 'expected_revision': plan['revision']})
    assert edit.status_code == 200, edit.text
    transport = app.state.google_calendar_provider.http
    def lost_patch(request):
        result = transport.send(request)
        if request.method == 'PATCH':
            raise httpx.ReadTimeout('synthetic lost patch acknowledgment', request=request)
        return result
    app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(lost_patch))
    sync_finished()
    link = client.get('/google-calendar/publications').json()['publications'][0]
    assert link['state'] == 'update_uncertain', link
    assert fake.events['shared@example.test'][0]['description'] == 'Durable edit'
    (settings.db_file.parent / 'plan-id').write_text(plan['id'])
    provider_file.write_text(json.dumps(fake.events['shared@example.test']))
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
# Advance beyond the durable retry deadline without sleeping.
from datetime import timedelta
fake.now += timedelta(minutes=2)
fake.window = ('2026-02-06T12:02:00Z', '2026-06-06T12:02:00Z')
with client:
    sync_finished()
    link = client.get('/google-calendar/publications').json()['publications'][0]
    assert link['state'] == 'saved', link
    assert not [r for r in fake.traffic if r.method == 'PATCH']
    identity = (settings.db_file.parent / 'plan-id').read_text()
    assert client.get('/scheduled-sessions/' + identity).json()['notes'] == 'Durable edit'
    preview = client.get('/scheduled-sessions/' + identity + '/removal-preview').json()
    removed = client.post('/scheduled-sessions/' + identity + '/removal', json={
        'operation_id': 'delete-before-restart', 'action': 'remove_schedule',
        'consent_token': preview['consent_token']})
    assert removed.status_code == 200, removed.text
    transport = app.state.google_calendar_provider.http
    def lost_delete(request):
        result = transport.send(request)
        if request.method == 'DELETE':
            raise httpx.ReadTimeout('synthetic lost delete acknowledgment', request=request)
        return result
    app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(lost_delete))
    sync_finished()
    assert client.get('/google-calendar/publications').json()['publications'][0]['state'] == 'delete_uncertain'
    assert fake.events['shared@example.test'] == []
    provider_file.write_text('[]')
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
from datetime import timedelta
fake.now += timedelta(minutes=4)
fake.window = ('2026-02-06T12:04:00Z', '2026-06-06T12:04:00Z')
with client:
    sync_finished()
    link = client.get('/google-calendar/publications').json()['publications'][0]
    assert link['state'] == 'removed', link
    assert not [r for r in fake.traffic if r.method in ('PATCH', 'DELETE', 'POST') and '/calendar/v3/' in r.url.path]
    identity = (settings.db_file.parent / 'plan-id').read_text()
    assert client.get('/scheduled-sessions/' + identity).status_code == 404
    assert client.get('/sessions').json() == []
    assert client.get('/operations/plan-removal:delete-before-restart').json()['status'] == 'finalized'
""",
    )


def test_local_edit_of_plan_with_recorded_work_requires_bound_sync_consent(google_daemon):
    from test_google_calendar_publication import create_plan

    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = []
    task = client.post("/api/tasks", json={"title": "Native history"}).json()
    plan = create_plan(client, task_id=task["id"])
    client.post("/google-calendar/sync")
    payload = {
        "task_id": task["id"],
        "start_time": "2000-03-08T13:00:00Z",
        "end_time": "2000-03-08T14:00:00Z",
        "scheduled_session_id": plan["id"],
        "expected_plan_revision": plan["revision"],
    }
    recording = client.post("/recorded-work/preview", json=payload).json()
    work = client.post(
        "/recorded-work",
        json={**payload, "operation_id": "local-edit-history", "consent_token": recording["consent_token"]},
    ).json()
    current = client.get("/scheduled-sessions/" + plan["id"]).json()
    edit = {
        "start_time": current["start_time"],
        "end_time": current["end_time"],
        "title": "Reviewed native edit",
        "expected_revision": current["revision"],
    }
    assert client.put("/scheduled-sessions/" + plan["id"], json=edit).status_code == 409
    preview = client.post("/google-calendar/plans/" + plan["id"] + "/edit-preview", json=edit)
    assert preview.status_code == 200, preview.text
    review = preview.json()
    assert review["local"]["title"] == "Reviewed native edit"
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == current
    result = client.post(
        "/google-calendar/plans/" + plan["id"] + "/edit",
        json={"edit": edit, "consent_token": review["consent_token"], "consent": True},
    )
    assert result.status_code == 200, result.text
    assert client.get("/scheduled-sessions/" + plan["id"]).json()["title"] == "Reviewed native edit"
    assert google.events[source["calendar_id"]][0]["summary"] == "Reviewed native edit"
    assert client.get("/recorded-work/" + work["id"]).json()["duration_seconds"] == 3600


def test_plan_replacement_and_disable_do_not_retarget_pending_edits_or_stop_work_role(google_daemon):
    client, google = google_daemon
    google.calendars.append({"id": "new-plans@example.test", "summary": "New Plans", "accessRole": "owner"})
    google.events["new-plans@example.test"] = []
    old = setup_plans(client, google)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    google.events[old["calendar_id"]] = [event()]
    client.post("/google-calendar/sync")
    plan = plans(client)[0]
    edited = client.put(
        "/scheduled-sessions/" + plan["id"],
        json={
            "start_time": plan["start_time"],
            "end_time": plan["end_time"],
            "notes": "Unsent local edit",
            "expected_revision": plan["revision"],
        },
    )
    assert edited.status_code == 200, edited.text
    assert client.delete("/google-calendar/roles/plans").status_code == 200
    preview = client.post("/google-calendar/roles/plans/preview", json={"source_id": sources[2]["id"]}).json()
    assert preview["existing_links"][0]["destination_enabled"] is False
    assert client.get("/google-calendar/status").json()["roles"]["plans"] is False
    enable(client, sources[2])
    enable(client, old, role="recorded_work")
    count = len([r for r in google.traffic if r.method in ("PATCH", "DELETE")])
    client.post("/google-calendar/sync")
    assert google.events[old["calendar_id"]][0]["description"] == "Plan note"
    assert google.events["new-plans@example.test"] == []
    assert len([r for r in google.traffic if r.method in ("PATCH", "DELETE")]) == count
    status = client.delete("/google-calendar/roles/plans").json()
    assert status["roles"] == {"plans": False, "recorded_work": True}
    client.post("/google-calendar/sync")
    assert google.events[old["calendar_id"]][0]["description"] == "Plan note"


def test_google_edit_of_linked_unfinished_timer_never_changes_timer_or_schedule(google_daemon, monkeypatch):
    from datetime import UTC, datetime

    from test_google_calendar_publication import create_plan
    from test_stop_review_67 import linked_start

    import timetrace.services.multiple_timer_service as timers
    import timetrace.services.session_service as sessions

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2099, 3, 8, 13, 15, tzinfo=UTC)

    monkeypatch.setattr(timers, "datetime", Clock)
    monkeypatch.setattr(sessions, "datetime", Clock)
    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = []
    task = client.post("/api/tasks", json={"title": "Running linked activity"}).json()
    plan = create_plan(client, task_id=task["id"])
    client.post("/google-calendar/sync")
    timer = linked_start(client, task, plan)
    before = client.get("/timers/" + timer["id"]).json()
    plan = client.get("/scheduled-sessions/" + plan["id"]).json()
    remote = google.events[source["calendar_id"]][0]
    remote["summary"], remote["etag"] = "Requires timer review", "v2"
    client.post("/google-calendar/sync")
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    refused = client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={"consent_token": review["consent_token"], "choice": "google", "consent": True},
    )
    assert refused.status_code == 409, refused.text
    assert client.get("/timers/" + timer["id"]).json() == before
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    assert client.get("/sessions").json() == []


def test_google_gone_event_is_not_an_expired_collection_cursor(google_daemon):
    import httpx

    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = [event()]
    client.post("/google-calendar/sync")
    plan = plans(client)[0]
    google.events[source["calendar_id"]] = []
    transport = client.app.state.google_calendar_provider.http

    def gone(request):
        if request.url.path.endswith("/events/google-plan"):
            google.traffic.append(request)
            return httpx.Response(410, json={"error": {"reason": "deleted"}})
        return transport.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(gone))
    assert client.post("/google-calendar/sync").status_code == 200
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 404


def test_past_google_plan_task_assignment_is_explicit_and_not_a_google_event_edit(google_daemon, monkeypatch):
    from datetime import UTC, datetime

    import timetrace.services.google_plan_sync_service as sync

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2099, 3, 8, 12, tzinfo=UTC)

    monkeypatch.setattr(sync, "datetime", Clock)
    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = [
        event(start={"dateTime": "2099-03-07T13:00:00Z"}, end={"dateTime": "2099-03-07T14:00:00Z"})
    ]
    client.post("/google-calendar/sync")
    link = client.get("/google-calendar/publications").json()["publications"][0]
    plan = client.get("/scheduled-sessions/" + link["plan_id"]).json()
    task = client.post("/api/tasks", json={"title": "Deliberately assigned task"}).json()
    assigned = client.put(
        "/scheduled-sessions/" + plan["id"],
        json={
            "start_time": plan["start_time"],
            "end_time": plan["end_time"],
            "task_id": task["id"],
            "expected_revision": plan["revision"],
        },
    )
    assert assigned.status_code == 200, assigned.text
    assert assigned.json()["task_id"] == task["id"]
    client.post("/google-calendar/sync")
    assert not [r for r in google.traffic if r.method in ("PATCH", "DELETE")]
    assert client.get("/sessions").json() == []


def test_invalid_dedicated_page_set_does_not_partially_create_native_plans(google_daemon):
    client, google = google_daemon
    setup_plans(client, google)
    invalid = event()
    invalid.pop("id")
    # FakeGoogle's ordinary list bookkeeping expects IDs; inject at the transport boundary instead.
    import httpx

    original = client.app.state.google_calendar_provider.http

    def invalid_page(request):
        if request.url.path.endswith("/events"):
            google.traffic.append(request)
            return httpx.Response(200, json={"items": [event("valid-first"), invalid], "nextSyncToken": "complete"})
        return original.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(invalid_page))
    response = client.post("/google-calendar/sync")
    assert response.status_code == 200, response.text
    assert plans(client) == []
    roles = client.get("/google-calendar/roles").json()["destinations"]
    assert roles[0]["error_code"] == "google_response"
    assert client.get("/sessions").json() == []
    assert client.get("/google-calendar/publications").json() == {"publications": []}


def test_explicitly_detached_google_copy_can_be_read_as_ordinary_context(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = [event()]
    client.post("/google-calendar/sync")
    google.events[source["calendar_id"]][0].update(
        start={"date": "2099-03-08"}, end={"date": "2099-03-09"}, etag="date-v2"
    )
    client.post("/google-calendar/sync")
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert (
        client.post(
            "/google-calendar/plan-reviews/" + review["id"],
            json={"consent_token": review["consent_token"], "choice": "local", "consent": True},
        ).status_code
        == 200
    )
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    client.post("/google-calendar/sync")
    context = client.get(
        "/google-calendar/events", params={"start": "2099-03-08T00:00:00Z", "end": "2099-03-09T00:00:00Z"}
    ).json()["events"]
    assert len(context) == 1 and context[0]["kind"] == "google_all_day_event"
    assert len(plans(client)) == 1 and client.get("/sessions").json() == []


def setup_published_linked_work(client, google, *, send=True):
    from test_google_calendar_publication import create_plan

    google.calendars.append({"id": "work@example.test", "summary": "Work", "accessRole": "owner"})
    google.events["work@example.test"] = []
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = []
    work_source = client.get("/google-calendar/calendars").json()["calendars"][2]
    enable(client, work_source, role="recorded_work")
    task = client.post("/api/tasks", json={"title": "Keep work credit"}).json()
    plan = create_plan(client, task_id=task["id"])
    client.post("/google-calendar/sync")
    payload = {
        "task_id": task["id"],
        "start_time": "2000-03-08T13:00:00Z",
        "end_time": "2000-03-08T14:00:00Z",
        "scheduled_session_id": plan["id"],
        "expected_plan_revision": plan["revision"],
        "notes": "Keep this entry note",
    }
    preview = client.post("/recorded-work/preview", json=payload).json()
    created = client.post(
        "/recorded-work",
        json={**payload, "operation_id": "linked-published-work", "consent_token": preview["consent_token"]},
    )
    assert created.status_code == 201, created.text
    work = client.get("/recorded-work/" + created.json()["id"]).json()
    reviewed = client.post("/google-calendar/recorded-work/" + work["id"] + "/preview", json={}).json()
    published = client.post(
        "/google-calendar/recorded-work/" + work["id"] + "/publish",
        json={"preview_token": reviewed["preview_token"], "consent": True},
    )
    assert published.status_code == 200, published.text
    if send:
        assert client.post("/google-calendar/sync").status_code == 200
    return plan, work, work_source


def test_plan_only_removal_preserves_published_work_credit_and_sends_no_work_write(google_daemon):
    client, google = google_daemon
    plan, work, source = setup_published_linked_work(client, google)
    work_link = next(p for p in client.get("/google-calendar/publications").json()["publications"] if "work_id" in p)
    assert work_link["state"] == "saved"
    import copy

    google_work_before = copy.deepcopy(google.events[source["calendar_id"]])

    def totals():
        result = client.get(
            "/recorded-work-progress", params={"start_date": "2000-03-08", "end_date": "2000-03-08"}
        ).json()
        return {
            key: result[key]["total"]
            for key in ("recorded_task_time", "elapsed_recorded_time", "unassigned_recorded_time")
        }

    credit = totals()
    assert credit == {"recorded_task_time": 1.0, "elapsed_recorded_time": 1.0, "unassigned_recorded_time": 0.0}
    traffic_start = len(google.traffic)
    preview = client.get("/scheduled-sessions/" + plan["id"] + "/removal-preview").json()
    assert preview["blocked"]["remove_schedule"] == [], preview["blocked"]
    assert preview["blocked"]["delete_everything"]
    result = client.post(
        "/scheduled-sessions/" + plan["id"] + "/removal",
        json={
            "operation_id": "preserve-published-work",
            "action": "remove_schedule",
            "consent_token": preview["consent_token"],
        },
    )
    assert result.status_code == 200, result.text
    client.post("/google-calendar/sync")
    preserved = client.get("/recorded-work/" + work["id"]).json()
    assert preserved == {**work, "scheduled_session_id": None, "revision": work["revision"] + 1}
    assert totals() == credit
    assert google.events[source["calendar_id"]] == google_work_before
    after = next(p for p in client.get("/google-calendar/publications").json()["publications"] if "work_id" in p)
    assert after == work_link
    assert not [
        r for r in google.traffic[traffic_start:] if r.method != "GET" and "work%40example.test/events" in str(r.url)
    ]
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 404


@pytest.mark.parametrize("state", ["pending", "uncertain", "preview", "proposal"])
def test_plan_detachment_waits_for_work_outcomes_and_current_reviews(google_daemon, state):
    import httpx

    client, google = google_daemon
    plan, work, source = setup_published_linked_work(client, google, send=state not in ("pending", "uncertain"))
    if state == "uncertain":
        transport = client.app.state.google_calendar_provider.http

        def lost_ack(request):
            result = transport.send(request)
            if request.method == "POST" and "work%40example.test/events" in str(request.url):
                raise httpx.ReadTimeout("synthetic work outcome unknown", request=request)
            return result

        client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(lost_ack))
        client.post("/google-calendar/sync")
    stale = None
    if state == "preview":
        stale = client.get("/scheduled-sessions/" + plan["id"] + "/removal-preview").json()
        assert stale["blocked"]["remove_schedule"] == []
        assert client.post("/google-calendar/recorded-work/" + work["id"] + "/preview", json={}).status_code == 200
    if state == "proposal":
        google.events[source["calendar_id"]].append(
            event(
                "overlapping-work-review",
                created="2099-03-08T12:00:00Z",
                start={"dateTime": "2000-03-08T13:00:00Z"},
                end={"dateTime": "2000-03-08T14:00:00Z"},
            )
        )
        client.post("/google-calendar/sync")
        assert client.get("/google-calendar/work-proposals").json()["batches"]
    preview = client.get("/scheduled-sessions/" + plan["id"] + "/removal-preview").json()
    assert preview["blocked"]["remove_schedule"], preview
    result = client.post(
        "/scheduled-sessions/" + plan["id"] + "/removal",
        json={
            "operation_id": "guarded-work-detachment",
            "action": "remove_schedule",
            "consent_token": (stale or preview)["consent_token"],
        },
    )
    assert result.status_code == 409, result.text
    assert client.get("/recorded-work/" + work["id"]).json() == work
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 200


def test_lost_insert_ack_followed_by_google_edit_converges_to_one_linked_plan(google_daemon):
    from datetime import timedelta

    import httpx
    from test_google_calendar_publication import create_plan

    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = []
    transport = client.app.state.google_calendar_provider.http

    def lost_ack(request):
        result = transport.send(request)
        if request.method == "POST" and request.url.path.endswith("/events"):
            raise httpx.ReadTimeout("synthetic lost insert acknowledgment", request=request)
        return result

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(lost_ack))
    plan = create_plan(client)
    client.post("/google-calendar/sync")
    assert client.get("/google-calendar/publications").json()["publications"][0]["state"] == "uncertain"
    google.events[source["calendar_id"]][0].update(summary="Edited after Google saved", etag="v2")
    google.now += timedelta(minutes=2)
    google.window = ("2099-02-06T12:02:00Z", "2099-06-06T12:02:00Z")
    client.post("/google-calendar/sync")
    assert client.get("/scheduled-sessions/" + plan["id"]).json()["title"] == "Edited after Google saved"
    links = client.get("/google-calendar/publications").json()["publications"]
    assert len(links) == 1 and links[0]["state"] == "saved"
    assert len(google.events[source["calendar_id"]]) == len(plans(client)) == 1
    assert len([r for r in google.traffic if r.method == "POST" and r.url.path.endswith("/events")]) == 1


def test_google_version_only_edit_requires_new_consent_before_pending_plan_deletion(google_daemon):
    from test_google_calendar_publication import create_plan

    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = []
    plan = create_plan(client)
    client.post("/google-calendar/sync")
    preview = client.get("/scheduled-sessions/" + plan["id"] + "/removal-preview").json()
    client.post(
        "/scheduled-sessions/" + plan["id"] + "/removal",
        json={
            "operation_id": "delete-vs-provider-version",
            "action": "remove_schedule",
            "consent_token": preview["consent_token"],
        },
    )
    remote = google.events[source["calendar_id"]][0]
    remote.update(colorId="4", etag="version-after-unrelated-google-edit")
    client.post("/google-calendar/sync")
    assert google.events[source["calendar_id"]] == [remote]
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert review["fields"] == ["deletion"]
    resolved = client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={"consent_token": review["consent_token"], "choice": "local", "consent": True},
    )
    assert resolved.status_code == 200, resolved.text
    client.post("/google-calendar/sync")
    assert google.events[source["calendar_id"]] == []


def test_google_deletion_reviews_a_not_yet_reconciled_local_task_assignment(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    google.events[source["calendar_id"]] = [event()]
    client.post("/google-calendar/sync")
    plan = plans(client)[0]
    task = client.post("/api/tasks", json={"title": "Local assignment competing with deletion"}).json()
    assigned = client.put(
        "/scheduled-sessions/" + plan["id"],
        json={
            "start_time": plan["start_time"],
            "end_time": plan["end_time"],
            "expected_revision": plan["revision"],
            "task_id": task["id"],
        },
    )
    assert assigned.status_code == 200, assigned.text
    google.events[source["calendar_id"]] = []
    client.post("/google-calendar/sync")
    assert client.get("/scheduled-sessions/" + plan["id"]).json()["task_id"] == task["id"]
    assert client.get("/google-calendar/plan-reviews").json()["reviews"][0]["fields"] == ["deletion"]
