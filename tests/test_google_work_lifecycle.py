"""#106: public production daemon, migrated SQLite, fake Google effects only."""

import json
from urllib.parse import unquote

import httpx
from test_google_calendar_api import google_daemon as google_daemon
from test_google_calendar_work_publication import preview, publish, record, setup_work


def linked_work(client, google, **extra):
    source, events = setup_work(client, google)
    transport = client.app.state.google_calendar_provider.http

    def handle(request):
        path = unquote(request.url.path)
        if "/events/" in path and request.method in ("PATCH", "DELETE"):
            google.traffic.append(request)
            calendar, event_id = path.split("/calendars/")[1].split("/events/")
            key = (calendar, event_id)
            event = events.get(key)
            if not event:
                return httpx.Response(404, json={})
            if request.headers.get("if-match") != event["etag"]:
                return httpx.Response(412, json={})
            if request.method == "DELETE":
                del events[key]
                google.events[calendar] = [e for e in google.events[calendar] if e["id"] != event_id]
                return httpx.Response(204)
            event.update(json.loads(request.content))
            event["etag"] += "-next"
            return httpx.Response(200, json=event)
        return transport.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
    work = record(client, notes="Original entry note", **extra)
    link = publish(client, work, preview(client, work, "Original title")).json()
    client.post("/google-calendar/sync")
    return work, link, events, source


def review(client, link, action="use_google", **extra):
    response = client.post(
        f"/google-calendar/publications/{link['id']}/review-preview", json={"action": action, **extra}
    )
    assert response.status_code == 200, response.text
    return response.json()


def confirm(client, link, reviewed, consent=True):
    return client.post(
        f"/google-calendar/publications/{link['id']}/review",
        json={"preview_token": reviewed["preview_token"], "consent": consent},
    )


def current_link(client):
    return client.get("/google-calendar/publications").json()["publications"][0]


def test_google_work_lifecycle_remote_edits_require_review_before_native_credit_changes(google_daemon):
    client, google = google_daemon
    work, link, events, _ = linked_work(client, google)
    event = next(iter(events.values()))
    event.update(
        summary="Google title",
        description="Google entry note",
        etag="edited",
        end={"dateTime": "2000-01-04T15:30:00Z"},
    )
    client.post("/google-calendar/sync")
    native = client.get(f"/recorded-work/{work['id']}").json()
    assert native["notes"] == "Original entry note" and native["duration_seconds"] == 3600
    assert current_link(client)["state"] == "review"
    reviewed = review(client, link)
    assert reviewed["google"]["title"] == "Google title"
    assert reviewed["google"]["notes"] == "Google entry note"
    assert confirm(client, link, reviewed, consent=False).status_code == 409
    assert client.get(f"/recorded-work/{work['id']}").json() == native
    accepted = confirm(client, link, reviewed)
    assert accepted.status_code == 200, accepted.text
    assert confirm(client, link, reviewed).json() == accepted.json()
    native = client.get(f"/recorded-work/{work['id']}").json()
    assert native["id"] == work["id"] and native["notes"] == "Google entry note"
    assert native["duration_seconds"] == 5400 and native["task_id"] is None
    assert native.get("correction_lineage", {}).get("original_work_id") == work["id"]
    assert review(client, link)["local"]["title"] == "Google title"
    assert len(client.get("/sessions").json()) == len(events) == 1
    assert not [r for r in google.traffic if r.method in ("PATCH", "DELETE")]


def test_google_work_lifecycle_local_edits_merge_unrelated_google_fields_and_review_same_field(google_daemon):
    client, google = google_daemon
    task = client.post("/api/tasks", json={"title": "Task stays named", "description": "PRIVATE"}).json()
    work, link, events, source = linked_work(client, google, task_id=task["id"])
    event = next(iter(events.values()))
    event.update(summary="Google title", etag="remote-title", location="Keep unrelated metadata")
    reviewed = review(client, link, "edit", changes={"notes": "Local entry note"})
    assert reviewed["conflicts"] == []
    result = confirm(client, link, reviewed)
    assert result.status_code == 200, result.text
    assert current_link(client)["state"] == "pending_update"
    assert client.get(f"/recorded-work/{work['id']}").json()["notes"] == "Local entry note"
    client.post("/google-calendar/sync")
    assert len(events) == 1 and event["id"] == link["event_id"]
    assert event["summary"] == "Google title" and event["description"] == "Local entry note"
    assert event["location"] == "Keep unrelated metadata"
    assert current_link(client)["state"] == "review"  # Google title is still unapproved locally.
    assert client.get(f"/api/tasks/{task['id']}").json()["title"] == "Task stays named"
    event.update(description="Competing Google note", etag="competing")
    conflict = review(client, link, "edit", changes={"notes": "Competing local note"})
    assert conflict["conflicts"] == ["notes"]
    assert confirm(client, link, conflict).json()["code"] == "google_work_blocked"
    assert event["description"] == "Competing Google note"
    resolved = review(client, link, "keep_local", changes={"notes": "Competing local note"})
    assert confirm(client, link, resolved).status_code == 200
    client.post("/google-calendar/sync")
    assert event["description"] == "Competing local note" and event["summary"] == "Google title"
    assert current_link(client)["state"] == "saved"
    writes = [r for r in google.traffic if r.method == "PATCH"]
    assert len(writes) == 2
    assert all(source["calendar_id"] in unquote(r.url.path) and r.headers["if-match"] for r in writes)
    assert all("PRIVATE" not in r.content.decode() for r in writes)


def test_google_work_lifecycle_distinct_confirmed_removals_preserve_credit_unless_native_deletion(google_daemon):
    client, google = google_daemon
    work, link, events, _ = linked_work(client, google)
    reviewed = review(client, link, "remove_google")
    assert reviewed["default_action"] == "remove_google"
    assert reviewed["effects"]["delete_work_ids"] == []
    assert confirm(client, link, reviewed, False).status_code == 409
    assert len(events) == 1
    removed = confirm(client, link, reviewed)
    assert removed.status_code == 200, removed.text
    assert current_link(client)["state"] == "pending_remove"
    client.post("/google-calendar/sync")
    assert events == {} and current_link(client)["state"] == "removed"
    client.post("/google-calendar/sync")
    assert client.get(f"/recorded-work/{work['id']}").json()["duration_seconds"] == 3600
    assert (
        client.patch(
            f"/recorded-work/{work['id']}/note", json={"expected_revision": 1, "notes": "Local only"}
        ).status_code
        == 200
    )
    assert review(client, link, "edit", changes={"notes": "Cannot republish"})["blocked"]
    # Removing native work remains a separately consented action, even after unpublish.
    deleted = review(client, link, "delete_work", origin="native_delete")
    assert deleted["default_action"] == "delete_work"
    assert deleted["effects"]["delete_work_ids"] == [work["id"]]
    assert confirm(client, link, deleted, False).status_code == 409
    result = confirm(client, link, deleted)
    assert result.status_code == 200, result.text
    assert client.get(f"/recorded-work/{work['id']}").status_code == 404
    assert confirm(client, link, deleted).json() == result.json()
    assert current_link(client)["state"] == "deleted"
    assert events == {}


def test_google_work_lifecycle_google_deletion_never_republishes_or_removes_native_credit(google_daemon):
    client, google = google_daemon
    work, link, events, source = linked_work(client, google)
    events.clear()
    google.events[source["calendar_id"]] = []
    client.post("/google-calendar/sync")
    assert current_link(client)["state"] == "removed"
    client.post("/google-calendar/sync")
    assert client.get(f"/recorded-work/{work['id']}").json()["duration_seconds"] == 3600
    totals = client.get("/recorded-work-progress", params={"start_date": "2000-01-04", "end_date": "2000-01-04"}).json()
    assert totals["elapsed_recorded_time"]["total"] == 1
    assert totals["unassigned_recorded_time"]["total"] == 1
    assert len([r for r in google.traffic if r.method == "POST" and r.url.path.endswith("/events")]) == 1


def test_google_work_lifecycle_native_delete_queues_exact_copy_and_changed_copy_needs_fresh_consent(google_daemon):
    client, google = google_daemon
    work, link, events, _ = linked_work(client, google)
    event = next(iter(events.values()))
    reviewed = review(client, link, "delete_work", origin="native_delete")
    result = confirm(client, link, reviewed)
    assert result.status_code == 200, result.text
    assert client.get(f"/recorded-work/{work['id']}").status_code == 404
    assert current_link(client)["state"] == "pending_delete"
    event.update(description="Changed after consent", etag="changed-before-delete")
    client.post("/google-calendar/sync")
    assert len(events) == 1 and current_link(client)["state"] == "review"
    assert not [r for r in google.traffic if r.method == "DELETE"]
    fresh = review(client, link, "remove_google")
    assert fresh["native_deleted"] is True
    assert fresh["effects"]["delete_work_ids"] == []
    assert confirm(client, link, fresh).status_code == 200
    client.post("/google-calendar/sync")
    assert events == {} and current_link(client)["state"] == "deleted"
    assert confirm(client, link, reviewed).json() == result.json()


def test_google_work_lifecycle_uncertain_updates_and_deletions_reconcile_without_duplicate_writes(google_daemon):
    from datetime import timedelta

    client, google = google_daemon
    work, link, events, _ = linked_work(client, google)
    transport = client.app.state.google_calendar_provider.http
    lost = set()

    def drop_ack(request):
        response = transport.send(request)
        if request.method in ("PATCH", "DELETE") and request.method not in lost:
            lost.add(request.method)
            raise httpx.ReadTimeout("Synthetic accepted write without acknowledgment", request=request)
        return response

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(drop_ack))
    edit = review(client, link, "edit", changes={"end_time": "2000-01-04T15:30:00Z"})
    assert confirm(client, link, edit).status_code == 200
    client.post("/google-calendar/sync")
    assert current_link(client)["state"] == "uncertain_update"
    assert client.get(f"/recorded-work/{work['id']}").json()["duration_seconds"] == 5400
    refused = client.post(
        f"/google-calendar/publications/{link['id']}/review-preview", json={"action": "remove_google"}
    )
    assert refused.status_code == 409 and refused.json()["code"] == "google_outcome_reconciliation_required"
    google.now += timedelta(minutes=2)
    client.post("/google-calendar/sync")
    assert current_link(client)["state"] == "saved"
    assert len(events) == 1 and len([r for r in google.traffic if r.method == "PATCH"]) == 1
    delete = review(client, link, "delete_work", origin="native_delete")
    assert confirm(client, link, delete).status_code == 200
    client.post("/google-calendar/sync")
    assert events == {} and current_link(client)["state"] == "uncertain_delete"
    google.now += timedelta(minutes=2)
    client.post("/google-calendar/sync")
    assert current_link(client)["state"] == "deleted"
    assert len([r for r in google.traffic if r.method == "DELETE"]) == 1
    assert client.get(f"/recorded-work/{work['id']}").status_code == 404


def test_google_work_lifecycle_stale_preview_paused_role_and_destination_isolation(google_daemon):
    from test_google_calendar_publication import enable

    client, google = google_daemon
    work, link, events, source = linked_work(client, google)
    event = next(iter(events.values()))
    stale = review(client, link, "edit", changes={"notes": "Attempted note"})
    event.update(description="Later Google note", etag="later")
    assert confirm(client, link, stale).json()["code"] == "google_work_preview_stale"
    assert client.get(f"/recorded-work/{work['id']}").json()["notes"] == "Original entry note"
    fresh = review(client, link, "use_google")
    client.post("/google-calendar/pause")
    count = len(google.traffic)
    assert confirm(client, link, fresh).status_code == 409
    client.post("/google-calendar/sync")
    assert len(google.traffic) == count
    # Queued writes stay bound to their generation and never follow a role swap.
    client.post("/google-calendar/resume")
    fresh = review(client, link, "keep_local")
    assert confirm(client, link, fresh).status_code == 200
    client.delete("/google-calendar/roles/recorded_work")
    enable(client, source, role="plans")
    client.post("/google-calendar/sync")
    assert event["description"] == "Later Google note"
    assert not [r for r in google.traffic if r.method in ("PATCH", "DELETE")]
    assert confirm(client, link, fresh).status_code == 409
    client.post("/google-calendar/disconnect")
    from test_google_calendar_api import connect

    transport = client.app.state.google_calendar_provider.http

    def other_account(request):
        if request.url.path == "/v1/userinfo":
            return httpx.Response(200, json={"sub": "account-two", "email": "two@example.test"})
        return transport.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(other_account))
    connect(client)
    assert client.get("/google-calendar/publications").json() == {"publications": []}
    assert confirm(client, link, fresh).status_code == 404
    client.post("/google-calendar/sync")
    assert not [r for r in google.traffic if r.method in ("PATCH", "DELETE")]


def test_google_work_lifecycle_time_changes_defer_unfinished_timer_overlap_without_touching_it(
    google_daemon, monkeypatch
):
    from datetime import UTC, datetime

    import timetrace.services.multiple_timer_service as timers

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return cls(2000, 1, 4, 15, 15, tzinfo=UTC)

    monkeypatch.setattr(timers, "datetime", Clock)
    client, google = google_daemon
    work, link, events, _ = linked_work(client, google)
    timer = client.post("/timers", json={"operation_id": "overlapping-work-review"}).json()["timer"]
    next(iter(events.values())).update(end={"dateTime": "2000-01-04T15:30:00Z"}, etag="expanded")
    before = client.get(f"/timers/{timer['id']}").json()
    reviewed = review(client, link)
    assert "unfinished_timer_overlap" in reviewed["blocked"]
    assert confirm(client, link, reviewed).json()["code"] == "google_work_blocked"
    assert client.get(f"/timers/{timer['id']}").json() == before
    assert client.get(f"/recorded-work/{work['id']}").json()["duration_seconds"] == 3600


def test_google_work_lifecycle_approved_google_origin_entry_updates_same_copy_without_task_inference(google_daemon):
    from test_google_work_review import decide, entries, setup_work, work_event
    from test_google_work_review import preview as proposal_preview

    client, google = google_daemon
    setup_work(client, google)
    event = work_event()
    google.events["shared@example.test"] = [event]
    transport = client.app.state.google_calendar_provider.http

    def update(request):
        if request.method == "PATCH":
            google.traffic.append(request)
            assert request.url.path.endswith("/events/new-work")
            assert request.headers["if-match"] == event["etag"]
            event.update(json.loads(request.content), etag="local-edit")
            return httpx.Response(200, json=event)
        return transport.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(update))
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    approved = decide(client, proposal, proposal_preview(client, proposal)).json()
    link = current_link(client)
    revised = review(client, link, "edit", changes={"title": "Native block title", "notes": "Native entry note"})
    assert confirm(client, link, revised).status_code == 200
    client.post("/google-calendar/sync")
    assert event["id"] == link["event_id"] == "new-work"
    assert event["summary"] == "Native block title" and event["description"] == "Native entry note"
    assert current_link(client)["work_id"] == approved["recorded_work_id"]
    event.update(end={"dateTime": "2026-01-01T10:00:00Z"}, etag="changed-in-google")
    client.post("/google-calendar/sync")
    assert client.get(f"/recorded-work/{approved['recorded_work_id']}").json()["duration_seconds"] == 1800
    assert confirm(client, link, review(client, link)).status_code == 200
    native = client.get(f"/recorded-work/{approved['recorded_work_id']}").json()
    assert native["duration_seconds"] == 3600 and native["task_id"] is None and native["scheduled_session_id"] is None
    assert len(client.get("/sessions").json()) == 1
    assert not [r for r in google.traffic if r.method == "POST" and r.url.path.endswith("/events")]


def test_google_work_lifecycle_actual_restart_reconciles_lost_patch_and_delete_acknowledgments(tmp_path):
    from test_agenda_migration import run_on

    database = tmp_path / "lifecycle-restart.db"
    setup = """
import os
from pathlib import Path
os.environ['TIMETRACE_TIMER_STATE_FILE'] = str(Path(os.environ['TIMETRACE_DB_FILE']).parent / 'lifecycle-timer.json')
import sys
sys.path.insert(0, 'tests')
import json
import httpx
from datetime import timedelta
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime
from test_google_work_lifecycle import linked_work, review, confirm, current_link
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
state_file = settings.db_file.parent / 'lifecycle-state.json'
"""
    run_on(
        database,
        "-c",
        setup
        + """
with TestClient(app) as client:
    work, link, events, source = linked_work(client, fake)
    edit = review(client, link, 'edit', changes={'notes': 'Changed once'})
    assert confirm(client, link, edit).status_code == 200
    transport = app.state.google_calendar_provider.http
    def drop_ack(request):
        response = transport.send(request)
        if request.method == 'PATCH':
            raise httpx.ReadTimeout('synthetic accepted PATCH', request=request)
        return response
    app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(drop_ack))
    client.post('/google-calendar/sync')
    assert current_link(client)['state'] == 'uncertain_update'
    assert len(events) == 1
    state_file.write_text(json.dumps({'work':work, 'link':link, 'edit':edit, 'event':next(iter(events.values()))}))
    client.post('/google-calendar/pause')
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
previous = json.loads(state_file.read_text())
fake.now += timedelta(minutes=2)
event = previous['event']
original = fake.handle
def provider(request):
    if '/events/' in request.url.path:
        fake.traffic.append(request)
        assert request.url.path.endswith(previous['link']['event_id'])
        assert request.method in ('GET', 'DELETE')  # Never replay the already accepted PATCH.
        if request.method == 'DELETE':
            assert request.headers['if-match'] == event['etag']
            state_file.write_text(json.dumps({**previous, 'event':None}))
            raise httpx.ReadTimeout('synthetic accepted DELETE', request=request)
        return httpx.Response(200, json=event)
    return original(request)
app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(provider))
with TestClient(app) as client:
    assert current_link(client)['state'] == 'uncertain_update' and fake.traffic == []
    assert confirm(client, previous['link'], previous['edit']).status_code == 200
    client.post('/google-calendar/resume')
    assert current_link(client)['state'] == 'saved'
    native = client.get('/recorded-work/' + previous['work']['id']).json()
    assert native['notes'] == 'Changed once' and native['duration_seconds'] == 3600
    removal = review(client, previous['link'], 'remove_google')
    assert confirm(client, previous['link'], removal).status_code == 200
    client.post('/google-calendar/sync')
    assert current_link(client)['state'] == 'uncertain_remove'
    client.post('/google-calendar/pause')
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
previous = json.loads(state_file.read_text())
assert previous['event'] is None
fake.now += timedelta(minutes=4)
original = fake.handle
def provider(request):
    if '/events/' in request.url.path:
        fake.traffic.append(request)
        assert request.method == 'GET'  # No second DELETE and no new insert.
        assert request.url.path.endswith(previous['link']['event_id'])
        return httpx.Response(404, json={})
    return original(request)
app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(provider))
with TestClient(app) as client:
    assert current_link(client)['state'] == 'uncertain_remove' and fake.traffic == []
    client.post('/google-calendar/resume')
    client.post('/google-calendar/sync')
    assert current_link(client)['state'] == 'removed'
    assert len(client.get('/sessions').json()) == 1
    native = client.get('/recorded-work/' + previous['work']['id']).json()
    assert native['notes'] == 'Changed once' and native['duration_seconds'] == 3600
    totals = client.get('/recorded-work-progress', params={'start_date':'2000-01-04','end_date':'2000-01-04'}).json()
    assert totals['elapsed_recorded_time']['total'] == totals['unassigned_recorded_time']['total'] == 1
""",
    )


def test_google_work_lifecycle_paused_local_edits_queue_without_calls_and_resume_reviews_competition(google_daemon):
    client, google = google_daemon
    work, link, events, _ = linked_work(client, google)
    client.post("/google-calendar/pause")
    before = len(google.traffic)
    revised = review(client, link, "edit", changes={"notes": "Edited while paused"})
    assert revised["cached_google"] is True
    assert confirm(client, link, revised).status_code == 200
    assert len(google.traffic) == before
    assert client.get(f"/recorded-work/{work['id']}").json()["notes"] == "Edited while paused"
    next(iter(events.values())).update(description="Google edited while paused", etag="paused-competition")
    client.post("/google-calendar/resume")
    assert current_link(client)["state"] == "review"
    assert not [r for r in google.traffic if r.method == "PATCH"]
    assert "notes" in review(client, link, "edit")["conflicts"]


def test_google_work_lifecycle_accepting_google_conflict_preserves_unrelated_unsent_native_title(google_daemon):
    client, google = google_daemon
    work, link, events, _ = linked_work(client, google)
    client.post("/google-calendar/pause")
    local = review(client, link, "edit", changes={"title": "Unrelated local title", "notes": "Local competing note"})
    assert confirm(client, link, local).status_code == 200
    event = next(iter(events.values()))
    event.update(description="Remote competing note", etag="competition")
    client.post("/google-calendar/resume")
    assert current_link(client)["state"] == "review"
    google_choice = review(client, link)
    assert google_choice["desired"]["title"] == "Unrelated local title"
    assert google_choice["desired"]["notes"] == "Remote competing note"
    assert confirm(client, link, google_choice).status_code == 200
    client.post("/google-calendar/sync")
    assert event["summary"] == "Unrelated local title" and event["description"] == "Remote competing note"
    assert client.get(f"/recorded-work/{work['id']}").json()["notes"] == "Remote competing note"
    assert current_link(client)["state"] == "saved" and len(events) == 1


def test_google_work_lifecycle_pending_review_blocks_plan_detachment_but_saved_poll_deadline_does_not(google_daemon):
    from test_google_calendar_plan_sync import setup_published_linked_work

    client, google = google_daemon
    plan, work, _ = setup_published_linked_work(client, google)
    link = next(p for p in client.get("/google-calendar/publications").json()["publications"] if p.get("work_id"))
    target = f"/scheduled-sessions/{plan['id']}/removal-preview"
    assert client.get(target).json()["blocked"]["remove_schedule"] == []
    reviewed = review(client, link, "edit", changes={"notes": "Reviewed linked note"})
    assert client.get(target).json()["blocked"]["remove_schedule"]
    assert confirm(client, link, reviewed).status_code == 200
    assert client.get(target).json()["blocked"]["remove_schedule"]
    client.post("/google-calendar/sync")
    assert client.get(target).json()["blocked"]["remove_schedule"] == []
    assert client.get(f"/recorded-work/{work['id']}").json()["scheduled_session_id"] == plan["id"]


def test_google_work_lifecycle_changed_insert_after_lost_ack_can_be_reviewed_without_reinsertion(google_daemon):
    from datetime import timedelta

    client, google = google_daemon
    _, events = setup_work(client, google)
    work = record(client)
    link = publish(client, work, preview(client, work)).json()
    transport = client.app.state.google_calendar_provider.http

    def changed_lost_ack(request):
        response = transport.send(request)
        if request.method == "POST" and request.url.path.endswith("/events"):
            next(iter(events.values())).update(description="Edited after publication", etag="changed-after-insert")
            raise httpx.ReadTimeout("Synthetic accepted insert", request=request)
        return response

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(changed_lost_ack))
    client.post("/google-calendar/sync")
    assert current_link(client)["state"] == "uncertain"
    google.now += timedelta(minutes=2)
    client.post("/google-calendar/sync")
    assert current_link(client)["error_code"] == "google_event_changed"
    assert confirm(client, link, review(client, link)).status_code == 200
    assert client.get(f"/recorded-work/{work['id']}").json()["notes"] == "Edited after publication"
    assert len(client.get("/sessions").json()) == len(events) == 1
    assert len([r for r in google.traffic if r.method == "POST" and r.url.path.endswith("/events")]) == 1
