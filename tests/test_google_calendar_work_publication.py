"""#103: production daemon HTTP, real migrated SQLite, fake Google effects."""

from test_google_calendar_api import connect
from test_google_calendar_api import google_daemon as google_daemon
from test_google_calendar_publication import enable, writable_google, write_consent


def record(client, **extra):
    payload = {"start_time": "2000-01-04T14:00:00Z", "end_time": "2000-01-04T15:00:00Z", **extra}
    result = client.post("/recorded-work", json=payload)
    assert result.status_code == 201, result.text
    return result.json()


def setup_work(client, google):
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source, role="recorded_work")
    enable(client, source, role="recorded_work")
    return source, writable_google(client, google)


def preview(client, work, title=None):
    result = client.post(f"/google-calendar/recorded-work/{work['id']}/preview", json={"title": title})
    assert result.status_code == 200, result.text
    return result.json()


def publish(client, work, reviewed):
    return client.post(
        f"/google-calendar/recorded-work/{work['id']}/publish",
        json={"preview_token": reviewed["preview_token"], "consent": True},
    )


def test_recorded_work_is_local_until_explicit_publication_and_reimport_never_duplicates(google_daemon):
    client, google = google_daemon
    source, saved = setup_work(client, google)
    task = client.post("/api/tasks", json={"title": "Write chapter", "description": "PRIVATE"}).json()
    work = record(client, task_id=task["id"], notes="Existing entry note", tags="#private")
    client.post("/google-calendar/sync")
    assert saved == {}
    reviewed = preview(client, work)
    assert reviewed["title"] == "Write chapter"
    assert reviewed["destination"]["calendar_id"] == source["calendar_id"]
    assert reviewed["account"]["id"] == "account-one"
    result = publish(client, work, reviewed)
    assert result.status_code == 200, result.text
    assert result.json()["state"] == "pending"
    assert saved == {}
    assert client.get(f"/recorded-work/{work['id']}").json()["duration_seconds"] == 3600
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    client.post("/google-calendar/sync")
    client.post("/google-calendar/sync")
    assert len(saved) == 1
    event = next(iter(saved.values()))
    assert event["summary"] == "Write chapter"
    assert event["description"] == "Existing entry note"
    assert event["start"] == {"dateTime": "2000-01-04T14:00:00+00:00"}
    assert "PRIVATE" not in str(event) and "#private" not in str(event)
    links = client.get("/google-calendar/publications").json()["publications"]
    assert len(links) == 1 and links[0]["work_id"] == work["id"] and links[0]["state"] == "saved"
    assert client.get(
        "/google-calendar/events", params={"start": "2000-01-04T00:00:00Z", "end": "2000-01-05T00:00:00Z"}
    ).json() == {"events": []}
    assert len(client.get("/sessions").json()) == 1
    assert client.get(f"/recorded-work/{work['id']}").json()["duration_seconds"] == 3600


def test_cancel_unsent_publication_keeps_native_credit_but_unknown_send_requires_reconciliation(google_daemon):
    from datetime import timedelta

    import httpx

    client, google = google_daemon
    _, saved = setup_work(client, google)
    work = record(client)
    link = publish(client, work, preview(client, work, "Editable activity")).json()
    canceled = client.post(f"/google-calendar/publications/{link['id']}/cancel")
    assert canceled.status_code == 200, canceled.text
    client.post("/google-calendar/sync")
    assert saved == {}
    assert client.get(f"/recorded-work/{work['id']}").json()["duration_seconds"] == 3600
    second = record(client)
    second_link = publish(client, second, preview(client, second)).json()
    transport = client.app.state.google_calendar_provider.http

    def lost_ack(request):
        response = transport.send(request)
        if request.method == "POST" and request.url.path.endswith("/events"):
            raise httpx.ReadTimeout("synthetic lost acknowledgment", request=request)
        return response

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(lost_ack))
    client.post("/google-calendar/sync")
    refused = client.post(f"/google-calendar/publications/{second_link['id']}/cancel")
    assert refused.status_code == 409, refused.text
    assert refused.json()["code"] == "google_outcome_reconciliation_required"
    google.now += timedelta(minutes=2)
    client.post("/google-calendar/sync")
    links = client.get("/google-calendar/publications").json()["publications"]
    assert [p["state"] for p in links] == ["canceled", "saved"]
    assert len(saved) == 1
    assert client.get(f"/recorded-work/{second['id']}").json()["duration_seconds"] == 3600


def test_record_and_publish_saves_once_with_reviewed_native_association_even_when_offline(google_daemon):
    client, google = google_daemon
    task = client.post("/api/tasks", json={"title": "Past plan"}).json()
    plan = client.post(
        "/scheduled-sessions",
        json={"task_id": task["id"], "start_time": "2000-01-04T14:00:00Z", "end_time": "2000-01-04T15:00:00Z"},
    ).json()
    assert client.get("/sessions").json() == []  # Elapsing is not recording.
    skipped = client.post(f"/google-calendar/plans/{plan['id']}/skip", json={"expected_revision": plan["revision"]})
    assert skipped.status_code == 200, skipped.text
    assert skipped.json() == {"skipped": True, "persisted": False, "plan_id": plan["id"]}
    assert client.get(f"/scheduled-sessions/{plan['id']}").json() == plan
    request = {
        "task_id": task["id"],
        "scheduled_session_id": plan["id"],
        "expected_plan_revision": plan["revision"],
        "start_time": "2000-01-04T14:15:00Z",
        "end_time": "2000-01-04T14:45:00Z",
        "notes": "Actual entry note",
    }
    native_preview = client.post("/recorded-work/preview", json=request).json()
    request.update(
        operation_id="offline-record-and-publish",
        consent_token=native_preview["consent_token"],
        publication_destination_id="unavailable-generation",
        publication_consent=True,
    )
    result = client.post("/google-calendar/record-and-publish", json=request)
    assert result.status_code == 201, result.text
    assert result.json()["publication_error"] == "google_disconnected"
    work = result.json()["work"]
    assert work["duration_seconds"] == 1800 and work["scheduled_session_id"] == plan["id"]
    assert client.get("/operations/recorded-work:offline-record-and-publish").json()["result"]["id"] == work["id"]
    replay = client.post("/google-calendar/record-and-publish", json=request)
    assert replay.status_code == 201 and replay.json()["work"]["id"] == work["id"]
    assert len(client.get("/sessions").json()) == 1
    current = client.get(f"/scheduled-sessions/{plan['id']}").json()
    assert current["original_start"] == plan["original_start"] and current["start_time"] == plan["start_time"]
    assert google.traffic == []


def test_publication_guards_linked_native_mutations_without_blocking_unrelated_work(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    work = record(client)
    link = publish(client, work, preview(client, work)).json()
    for response in (
        client.patch(f"/recorded-work/{work['id']}/note", json={"expected_revision": 1, "notes": "Changed"}),
        client.delete(f"/recorded-work/{work['id']}", params={"expected_revision": 1}),
    ):
        assert response.status_code == 409, response.text
        assert response.json()["code"] == "google_work_mutation_unsupported"
    client.post("/timers/correction-initialize", json={"operation_id": "init-work-publication"})
    correction = client.post(
        f"/recorded-work/{work['id']}/correction-preview",
        json={
            "target": {"kind": "saved", "work_id": work["id"], "expected_revision": 1},
            "change": {"kind": "step_start", "credited_delta_seconds": -300},
        },
    )
    assert correction.status_code == 409, correction.text
    assert correction.json()["code"] == "google_work_mutation_unsupported"
    unrelated = record(client)
    assert (
        client.patch(
            f"/recorded-work/{unrelated['id']}/note", json={"expected_revision": 1, "notes": "Allowed"}
        ).status_code
        == 200
    )
    client.post(f"/google-calendar/publications/{link['id']}/cancel")
    assert (
        client.patch(
            f"/recorded-work/{work['id']}/note", json={"expected_revision": 1, "notes": "Allowed after cancel"}
        ).status_code
        == 200
    )


def test_record_and_publish_queues_only_explicit_choice_and_replay_does_not_retarget(google_daemon):
    client, google = google_daemon
    _, saved = setup_work(client, google)
    destination = client.get("/google-calendar/roles").json()["destinations"][0]
    request = {"start_time": "2000-01-04T14:00:00Z", "end_time": "2000-01-04T15:00:00Z", "notes": "Agreed entry"}
    reviewed = client.post("/recorded-work/preview", json=request).json()
    request.update(
        operation_id="record-and-publish",
        consent_token=reviewed["consent_token"],
        publication_destination_id=destination["id"],
        publication_consent=True,
        publication_title="Named activity",
    )
    result = client.post("/google-calendar/record-and-publish", json=request)
    assert result.status_code == 201, result.text
    assert result.json()["publication"]["state"] == "pending" and result.json()["publication_error"] is None
    assert saved == {}
    client.post("/google-calendar/sync")
    assert next(iter(saved.values()))["summary"] == "Named activity"
    assert (
        client.post("/google-calendar/record-and-publish", json=request).json()["work"]["id"]
        == result.json()["work"]["id"]
    )
    changed = {**request, "publication_destination_id": "another-generation"}
    assert client.post("/google-calendar/record-and-publish", json=changed).status_code == 409
    assert len(client.get("/sessions").json()) == len(saved) == 1


def test_work_preview_binds_entry_title_revision_and_destination_and_requires_consent(google_daemon):
    client, google = google_daemon
    source, saved = setup_work(client, google)
    work = record(client)
    reviewed = preview(client, work, "Editable fallback")
    refused = client.post(
        f"/google-calendar/recorded-work/{work['id']}/publish",
        json={
            "preview_token": reviewed["preview_token"],
            "consent": False,
        },
    )
    assert refused.status_code == 409
    client.patch(f"/recorded-work/{work['id']}/note", json={"expected_revision": 1, "notes": "New note"})
    assert publish(client, work, reviewed).status_code == 409
    current = client.get(f"/recorded-work/{work['id']}").json()
    reviewed = preview(client, current)
    enable(client, source, role="recorded_work")  # Even same calendar is a fresh generation.
    assert publish(client, current, reviewed).status_code == 409
    assert saved == {}
    assert client.get("/google-calendar/publications").json() == {"publications": []}


def test_work_destination_replacement_pause_disconnect_and_account_are_isolated(google_daemon):
    client, google = google_daemon
    google.calendars.append({"id": "other@example.test", "summary": "Other owned", "accessRole": "owner"})
    google.events["other@example.test"] = []
    old, saved = setup_work(client, google)
    sources = client.get("/google-calendar/calendars").json()["calendars"]
    pending = record(client)
    publish(client, pending, preview(client, pending))
    client.post("/google-calendar/pause")
    before = len(google.traffic)
    client.post("/google-calendar/sync")
    assert len(google.traffic) == before
    enable(client, sources[2], role="recorded_work")
    enable(client, old, role="plans")
    client.post("/google-calendar/resume")
    assert saved == {}
    selected = record(client)
    publish(client, selected, preview(client, selected))
    client.post("/google-calendar/sync")
    assert {calendar for calendar, _ in saved} == {"other@example.test"}
    queued = record(client)
    publish(client, queued, preview(client, queued))
    client.post("/google-calendar/disconnect")
    connect(client)
    client.post("/google-calendar/sync")
    assert len(saved) == 1  # No reconnect replay, even on same account.


def test_work_lost_acknowledgment_restart_reconciles_one_record_and_event_with_local_credit(tmp_path):
    from test_agenda_migration import run_on

    database = tmp_path / "work-restart.db"
    setup = """
import sys
sys.path.insert(0, 'tests')
import json
import httpx
from datetime import timedelta
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime
from test_google_calendar_work_publication import setup_work, record, preview, publish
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
"""
    run_on(
        database,
        "-c",
        setup
        + """
with TestClient(app) as client:
    source, saved = setup_work(client, fake)
    work = record(client, notes='Native entry note')
    reviewed = preview(client, work, 'Recorded activity')
    queued = publish(client, work, reviewed).json()
    transport = app.state.google_calendar_provider.http
    def lost_ack(request):
        response = transport.send(request)
        if request.method == 'POST' and request.url.path.endswith('/events'):
            raise httpx.ReadTimeout('synthetic lost acknowledgment', request=request)
        return response
    app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(lost_ack))
    client.post('/google-calendar/sync')
    link = client.get('/google-calendar/publications').json()['publications'][0]
    assert link['state'] == 'uncertain' and len(saved) == 1
    progress = client.get('/recorded-work-progress', params={'start_date':'2000-01-04','end_date':'2000-01-04'}).json()
    assert progress['elapsed_recorded_time']['total'] == 1
    assert progress['unassigned_recorded_time']['total'] == 1
    assert progress['recorded_task_time']['total'] == 0
    (settings.db_file.parent / 'work-provider.json').write_text(json.dumps(list(saved.values())))
    (settings.db_file.parent / 'work-state.json').write_text(json.dumps({'work':work,'link':link,'source':source}))
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
fake.now += timedelta(minutes=2)
fake.window = ('2026-02-06T12:02:00Z', '2026-06-06T12:02:00Z')
events = json.loads((settings.db_file.parent / 'work-provider.json').read_text())
previous = json.loads((settings.db_file.parent / 'work-state.json').read_text())
fake.events['shared@example.test'] = events
original = fake.handle
def restarted_provider(request):
    if '/events/' in request.url.path:
        fake.traffic.append(request)
        assert request.method == 'GET'
        assert request.url.path.endswith(events[0]['id'])
        return httpx.Response(200, json=events[0])
    assert request.method != 'POST' or request.url.path == '/token'
    return original(request)
app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(restarted_provider))
with TestClient(app) as client:
    client.post('/google-calendar/sync')
    link = client.get('/google-calendar/publications').json()['publications'][0]
    assert link['state'] == 'saved'
    assert link['event_id'] == previous['link']['event_id'] and link['id'] == previous['link']['id']
    assert len(client.get('/sessions').json()) == 1
    assert client.get('/recorded-work/' + previous['work']['id']).json()['notes'] == 'Native entry note'
    client.put('/google-calendar/selection', json={'source_ids':[previous['source']['id']]})
    client.post('/google-calendar/sync')
    bounds = {'start':'2000-01-04T00:00:00Z','end':'2000-01-05T00:00:00Z'}
    assert client.get('/google-calendar/events', params=bounds).json() == {'events':[]}
    progress = client.get('/recorded-work-progress', params={'start_date':'2000-01-04','end_date':'2000-01-04'}).json()
    assert progress['elapsed_recorded_time']['total'] == progress['unassigned_recorded_time']['total'] == 1
    assert progress['recorded_task_time']['total'] == 0
    # Removing the Google-only copy never removes or republishes native time.
    fake.events['shared@example.test'] = []
    client.post('/google-calendar/sync')
    assert client.get('/recorded-work/' + previous['work']['id']).json()['duration_seconds'] == 3600
""",
    )


def test_existing_reviewed_timer_work_is_offered_instead_of_recording_again(google_daemon, monkeypatch):
    from datetime import UTC, datetime

    from test_stop_review_67 import commit, linked_start, prepare
    from test_stop_review_67 import preview as stop_preview

    import timetrace.services.multiple_timer_service as timers

    class Clock(datetime):
        instant = datetime(2000, 1, 4, 14, 15, tzinfo=UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.instant

    monkeypatch.setattr(timers, "datetime", Clock)
    client, google = google_daemon
    _, saved = setup_work(client, google)
    task = client.post("/api/tasks", json={"title": "Existing timer activity"}).json()
    plan = client.post(
        "/scheduled-sessions",
        json={
            "task_id": task["id"],
            "start_time": "2000-01-04T14:00:00Z",
            "end_time": "2000-01-04T15:00:00Z",
        },
    ).json()
    timer = linked_start(client, task, plan)
    Clock.instant = datetime(2000, 1, 4, 14, 45, tzinfo=UTC)
    reviewed_timer = prepare(client, timer)["timer"]
    stopped = commit(client, reviewed_timer, stop_preview(client, reviewed_timer))
    work = client.get(f"/recorded-work/{stopped['recorded_work_ids'][0]}").json()
    assert work["provenance"] == "timer" and work["duration_seconds"] == 1800
    current_plan = client.get(f"/scheduled-sessions/{plan['id']}").json()
    recording = {
        "task_id": task["id"],
        "scheduled_session_id": plan["id"],
        "expected_plan_revision": current_plan["revision"],
        "start_time": "2000-01-04T14:15:00Z",
        "end_time": "2000-01-04T14:45:00Z",
    }
    offered = client.post("/recorded-work/preview", json=recording).json()
    assert offered["duplicate_warning"] and [w["id"] for w in offered["existing_work"]] == [work["id"]]
    refused = client.post(
        "/google-calendar/record-and-publish",
        json={
            **recording,
            "operation_id": "do-not-duplicate",
            "consent_token": offered["consent_token"],
            "publication_destination_id": client.get("/google-calendar/roles").json()["destinations"][0]["id"],
            "publication_consent": True,
        },
    )
    assert refused.status_code == 409 and refused.json()["code"] == "recording_overlap_unacknowledged"
    assert publish(client, work, preview(client, work)).status_code == 200
    client.post("/google-calendar/sync")
    assert len(saved) == len(client.get("/sessions").json()) == 1
    assert client.delete(f"/api/tasks/{task['id']}").status_code == 409
    removal = client.get(f"/scheduled-sessions/{plan['id']}/removal-preview").json()
    assert removal["blocked"]["delete_everything"]
    assert removal["blocked"]["remove_schedule"] == []  # #101 permits only confirmed association detachment.
    assert client.get(f"/recorded-work/{work['id']}").json()["duration_seconds"] == 1800
    totals = client.get("/recorded-work-progress", params={"start_date": "2000-01-04", "end_date": "2000-01-04"}).json()
    assert totals["recorded_task_time"]["total"] == 0.5


def test_work_publication_rechecks_ownership_and_grant_without_affecting_native_credit(google_daemon):
    from datetime import timedelta

    import httpx

    client, google = google_daemon
    _, saved = setup_work(client, google)
    work = record(client)
    publish(client, work, preview(client, work))
    google.calendars[1]["accessRole"] = "writer"
    client.post("/google-calendar/sync")
    assert saved == {}
    assert client.get("/google-calendar/publications").json()["publications"][0]["error_code"] == "google_access"
    google.calendars[1]["accessRole"] = "owner"
    google.now += timedelta(hours=2)
    transport = client.app.state.google_calendar_provider.http

    def readonly_renewal(request):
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

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(readonly_renewal))
    client.post("/google-calendar/sync")
    assert saved == {}
    assert client.get("/google-calendar/publications").json()["publications"][0]["error_code"] == "google_write_consent"
    assert client.get(f"/recorded-work/{work['id']}").json()["duration_seconds"] == 3600
    assert record(client)["duration_seconds"] == 3600


def test_work_publication_old_account_previews_and_pending_intents_are_not_exposed_or_replayed(google_daemon):
    import httpx

    client, google = google_daemon
    _, saved = setup_work(client, google)
    work = record(client)
    reviewed = preview(client, work)
    publish(client, work, reviewed)
    client.post("/google-calendar/disconnect")
    transport = client.app.state.google_calendar_provider.http

    def other_account(request):
        if request.url.path == "/v1/userinfo":
            return httpx.Response(200, json={"sub": "account-two", "email": "two@example.test"})
        return transport.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(other_account))
    connect(client)
    assert client.get("/google-calendar/publications").json() == {"publications": []}
    refused = publish(client, work, reviewed)
    assert refused.status_code == 409, refused.text
    client.post("/google-calendar/sync")
    assert saved == {}


def test_work_publication_prefers_associated_block_title_and_revalidates_exact_preview(google_daemon):
    client, google = google_daemon
    _, saved = setup_work(client, google)
    task = client.post("/api/tasks", json={"title": "Task fallback", "description": "PRIVATE task note"}).json()
    response = client.post(
        "/scheduled-sessions",
        json={
            "task_id": task["id"],
            "title": "Block title",
            "notes": "Private plan note",
            "start_time": "2099-03-08T13:00:00Z",
            "end_time": "2099-03-08T14:00:00Z",
        },
    )
    assert response.status_code == 201, response.text
    plan = response.json()
    work = record(
        client,
        task_id=task["id"],
        scheduled_session_id=plan["id"],
        expected_plan_revision=plan["revision"],
        notes="Entry note",
    )
    reviewed = preview(client, work)
    assert reviewed["title"] == "Block title"
    plan = client.get("/scheduled-sessions/" + plan["id"]).json()
    updated = client.put(
        "/scheduled-sessions/" + plan["id"],
        json={
            "start_time": plan["start_time"],
            "end_time": plan["end_time"],
            "expected_revision": plan["revision"],
            "title": "Revised block",
        },
    )
    assert updated.status_code == 200, updated.text
    stale = publish(client, work, reviewed)
    assert stale.status_code == 409 and stale.json()["code"] == "google_preview_stale"
    assert saved == {}
    reviewed = preview(client, work)
    assert reviewed["title"] == "Revised block" and reviewed["description"] == "Entry note"
    assert publish(client, work, reviewed).status_code == 200
    assert client.post("/google-calendar/sync").status_code == 200
    event = next(iter(saved.values()))
    assert event["summary"] == "Revised block" and event["description"] == "Entry note"
    assert "PRIVATE" not in str(event) and "Private plan note" not in str(event)
    assert len(client.get("/sessions").json()) == 1
