"""#102 native masters: daemon HTTP, migrated SQLite and synthetic Google traffic."""

from test_google_calendar_api import connect
from test_google_calendar_api import google_daemon as google_daemon
from test_google_calendar_plan_sync import fake_writes
from test_google_calendar_publication import write_consent
from test_stop_review_67 import clock as clock


def sync_finished(client):
    for _ in range(100):
        response = client.post("/google-calendar/sync")
        assert response.status_code == 200, response.text
        if not response.json().get("in_flight"):
            return response
    raise AssertionError("Startup sync did not release the public sync operation")


def create_series(client, **extra):
    response = client.post(
        "/api/tasks",
        json={
            "title": "Native series",
            "description": "PRIVATE task description",
            "is_recurring": True,
            "recurrence_rrule": "FREQ=DAILY;COUNT=3",
            "recurrence_timezone": "UTC",
            "recurrence_dtstart": "2099-03-08T13:00:00Z",
            "recurrence_duration_minutes": 60,
            **extra,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def prepare(client, google):
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    google.events[source["calendar_id"]] = []
    write_consent(client, google, source)
    fake_writes(client, google)
    return source


def confirm_series(client, source, ids):
    response = client.post("/google-calendar/roles/plans/preview", json={"source_id": source["id"]})
    assert response.status_code == 200, response.text
    preview = response.json()
    confirmed = client.put(
        "/google-calendar/roles/plans",
        json={"preview_token": preview["preview_token"], "publish_series_ids": ids, "consent": True},
    )
    assert confirmed.status_code == 200, confirmed.text
    return preview


def test_native_series_initial_publication_is_selected_and_new_series_opt_in_without_materialization(google_daemon):
    client, google = google_daemon
    source = prepare(client, google)
    selected = create_series(client)
    omitted = create_series(client, title="Not selected")
    preview = confirm_series(client, source, [selected["id"]])
    assert {s["task_id"] for s in preview["series"]} == {selected["id"], omitted["id"]}
    assert google.events[source["calendar_id"]] == []
    links = client.get("/google-calendar/publications").json()["publications"]
    assert len(links) == 1 and links[0]["series_task_id"] == selected["id"] and links[0]["state"] == "pending"
    assert client.post("/google-calendar/sync").status_code == 200
    master = google.events[source["calendar_id"]][0]
    assert master["id"] == links[0]["event_id"]
    assert master["summary"] == "Native series" and master["description"] is None
    assert master["recurrence"] == ["RRULE:FREQ=DAILY;COUNT=3"]
    assert master["start"] == {"dateTime": "2099-03-08T13:00:00+00:00", "timeZone": "UTC"}
    assert "PRIVATE" not in str(master)
    fresh = create_series(client, title="Subsequent series")
    assert client.post("/google-calendar/sync").status_code == 200
    assert len(google.events[source["calendar_id"]]) == 2
    assert {p["series_task_id"] for p in client.get("/google-calendar/publications").json()["publications"]} == {
        selected["id"],
        fresh["id"],
    }
    assert client.get("/sessions").json() == []
    agenda = client.get("/agenda", params={"start": "2099-03-08T00:00:00Z", "end": "2099-03-11T00:00:00Z"}).json()
    assert len(agenda["items"]) == 9 and all(p["is_virtual"] for p in agenda["items"])


def test_native_series_timezone_count_until_are_faithful_and_unsafe_shapes_have_reasons(google_daemon):
    client, google = google_daemon
    source = prepare(client, google)
    safe = create_series(client, recurrence_timezone="America/New_York", recurrence_dtstart="2099-03-06T14:00:00Z")
    until = create_series(
        client,
        recurrence_timezone="America/New_York",
        recurrence_dtstart="2099-03-06T14:00:00Z",
        recurrence_rrule="FREQ=DAILY;UNTIL=20990309T090000",
    )
    unsafe = create_series(client, recurrence_timezone="America/New_York", recurrence_dtstart="2099-03-06T07:30:00Z")
    unbounded = create_series(client, recurrence_timezone="America/New_York", recurrence_rrule="FREQ=DAILY")
    historical = create_series(client, recurrence_dtstart="2000-01-01T13:00:00Z")
    preview = client.post("/google-calendar/roles/plans/preview", json={"source_id": source["id"]}).json()
    candidates = {s["task_id"]: s["payload"] for s in preview["series"]}
    assert set(candidates) == {safe["id"], until["id"]}
    assert candidates[safe["id"]]["start"] == {"dateTime": "2099-03-06T09:00:00-05:00", "timeZone": "America/New_York"}
    assert candidates[until["id"]]["recurrence"] == ["RRULE:FREQ=DAILY;UNTIL=20990309T130000Z"]
    reasons = {s["task_id"]: s["reason"] for s in preview["unsupported_series"]}
    assert reasons == {
        unsafe["id"]: "google_recurrence_dst_unsupported",
        unbounded["id"]: "google_recurrence_timezone_unbounded",
        historical["id"]: "google_recurrence_no_upcoming",
    }
    refused = client.put(
        "/google-calendar/roles/plans",
        json={"preview_token": preview["preview_token"], "publish_series_ids": [unsafe["id"]], "consent": True},
    )
    assert refused.status_code == 409
    assert google.events[source["calendar_id"]] == []
    assert client.get("/sessions").json() == []


def test_native_whole_master_edit_is_exactly_reviewed_and_preserves_task_and_originals(google_daemon):
    client, google = google_daemon
    source = prepare(client, google)
    task = create_series(client)
    task = client.get("/api/tasks/" + task["id"]).json()
    confirm_series(client, source, [task["id"]])
    client.post("/google-calendar/sync")
    link = client.get("/google-calendar/publications").json()["publications"][0]
    path = "/google-calendar/series/" + link["id"]
    request = {
        "scope": "all",
        "propagation": "both",
        "changes": {
            "title": "Reviewed master",
            "notes": "Plan note, not task description",
            "start_time": "2099-03-08T15:00:00Z",
            "end_time": "2099-03-08T16:30:00Z",
        },
    }
    preview = client.post(path + "/edit-preview", json=request)
    assert preview.status_code == 200, preview.text
    assert preview.json()["proposed"]["summary"] == "Reviewed master"
    assert google.events[source["calendar_id"]][0]["summary"] == "Native series"
    response = client.post(
        path + "/edit", json={**request, "consent_token": preview.json()["consent_token"], "consent": True}
    )
    assert response.status_code == 200, response.text
    client.post("/google-calendar/sync")
    master = google.events[source["calendar_id"]][0]
    assert master["summary"] == "Reviewed master" and master["description"] == "Plan note, not task description"
    assert master["start"]["dateTime"] == "2099-03-08T15:00:00+00:00"
    assert master["recurrence"] == ["RRULE:FREQ=DAILY;COUNT=3"]
    agenda = client.get("/agenda", params={"start": "2099-03-08T00:00:00Z", "end": "2099-03-11T00:00:00Z"}).json()[
        "items"
    ]
    assert len(agenda) == 3 and all(p["title"] == "Reviewed master" for p in agenda)
    assert agenda[0]["start_time"] == "2099-03-08T15:00:00Z" and agenda[0]["original_start"] == "2099-03-08T13:00:00Z"
    assert agenda[0]["end_time"] == "2099-03-08T16:30:00Z"
    assert client.get("/api/tasks/" + task["id"]).json() == task
    assert client.get("/sessions").json() == []


def test_native_inbound_master_review_is_version_bound_and_preserves_unrelated_fields(google_daemon):
    client, google = google_daemon
    source = prepare(client, google)
    task = create_series(client)
    confirm_series(client, source, [task["id"]])
    client.post("/google-calendar/sync")
    link = client.get("/google-calendar/publications").json()["publications"][0]
    path = "/google-calendar/series/" + link["id"] + "/review"
    master = google.events[source["calendar_id"]][0]
    master.update(summary="Broad Google title", etag="google-master-v2", location="Keep unrelated location")
    client.post("/google-calendar/sync")
    preview = client.post(path + "-preview")
    assert preview.status_code == 200, preview.text
    assert preview.json()["changes"] == {"title": "Broad Google title"}
    agenda_url = "/agenda?start=2099-03-08T00:00:00Z&end=2099-03-11T00:00:00Z"
    assert all(p["title"] is None for p in client.get(agenda_url).json()["items"])
    master.update(description="Newer Google note", etag="google-master-v3")
    stale = client.post(path, json={"consent_token": preview.json()["consent_token"], "consent": True})
    assert stale.status_code == 409, stale.text
    assert all(p["title"] is None for p in client.get(agenda_url).json()["items"])
    preview = client.post(path + "-preview").json()
    before = len([r for r in google.traffic if r.method in ("POST", "PATCH", "DELETE") and "/events" in r.url.path])
    accepted = client.post(path, json={"consent_token": preview["consent_token"], "consent": True})
    assert accepted.status_code == 200, accepted.text
    items = client.get(agenda_url).json()["items"]
    assert all(p["title"] == "Broad Google title" and p["notes"] == "Newer Google note" for p in items)
    assert master["location"] == "Keep unrelated location"
    assert (
        len([r for r in google.traffic if r.method in ("POST", "PATCH", "DELETE") and "/events" in r.url.path])
        == before
    )
    assert client.get("/sessions").json() == []


def expanded_google(client, google):
    """Synthetic provider expands masters only for bounded instance reads, never authoritative scans."""
    from datetime import UTC, datetime
    from urllib.parse import unquote

    import httpx
    from dateutil.rrule import rrulestr

    previous = client.app.state.google_calendar_provider.http

    def handle(request):
        path = unquote(request.url.path)
        if request.method == "GET" and "/events" in path:
            calendar, _, identity = path.split("/calendars/")[1].partition("/events")
            events = google.events.get(calendar, [])
            expanded = []
            for master in events:
                if not master.get("recurrence"):
                    expanded.append(master)
                    continue
                left = datetime.fromisoformat(master["start"]["dateTime"])
                duration = datetime.fromisoformat(master["end"]["dateTime"]) - left
                for tick in rrulestr(master["recurrence"][0], dtstart=left):
                    stamp = tick.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")
                    expanded.append(
                        {
                            **{k: v for k, v in master.items() if k != "recurrence"},
                            "id": master["id"] + "_" + stamp,
                            "recurringEventId": master["id"],
                            "originalStartTime": {"dateTime": tick.isoformat()},
                            "start": {"dateTime": tick.isoformat()},
                            "end": {"dateTime": (tick + duration).isoformat()},
                        }
                    )
                    if len(expanded) > 500:
                        raise AssertionError("Finite synthetic fixture required")
            if identity and not any(e["id"] == identity[1:] for e in events):
                found = next((e for e in expanded if e["id"] == identity[1:]), None)
                google.traffic.append(request)
                return httpx.Response(200 if found else 404, json=found or {})
            if not identity and request.url.params.get("singleEvents") == "true":
                google.traffic.append(request)
                return httpx.Response(200, json={"items": expanded, "nextSyncToken": "expanded"})
        return previous.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))


def test_native_master_expansion_never_duplicates_native_projections_or_reimports_after_replacement(google_daemon):
    client, google = google_daemon
    source = prepare(client, google)
    task = create_series(client)
    confirm_series(client, source, [task["id"]])
    expanded_google(client, google)
    client.put("/google-calendar/selection", json={"source_ids": [source["id"]]})
    client.post("/google-calendar/sync")
    client.post("/google-calendar/sync")
    url = "/agenda?start=2099-03-08T00:00:00Z&end=2099-03-11T00:00:00Z"
    assert len(client.get(url).json()["items"]) == 3
    assert client.get(
        "/google-calendar/recurring-plans?start=2099-03-08T00:00:00Z&end=2099-03-11T00:00:00Z"
    ).json() == {"occurrences": []}
    assert client.get("/google-calendar/events?start=2099-03-08T00:00:00Z&end=2099-03-11T00:00:00Z").json() == {
        "events": []
    }
    confirm_series(client, source, [])
    client.post("/google-calendar/sync")
    assert len(client.get(url).json()["items"]) == 3
    assert len(google.events[source["calendar_id"]]) == 1


def test_google_origin_broad_review_accepts_all_captured_effects_without_replacing_private_exception(google_daemon):
    from test_google_calendar_plan_sync import event, setup_plans
    from test_google_calendar_recurrence import capture, edit_occurrence, recurring

    client, google = google_daemon
    source = setup_plans(client, google)
    master = event("inbound-series", recurrence=["RRULE:FREQ=DAILY;COUNT=3"])
    master["start"]["timeZone"] = master["end"]["timeZone"] = "UTC"
    google.events[source["calendar_id"]] = [master]
    expanded_google(client, google)
    client.post("/google-calendar/sync")
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    first, second = capture(client, items[0]), capture(client, items[1])
    private = edit_occurrence(client, items[1], second, propagation="local_only", title="Private title")
    master.update(summary="Broad title", description="Broad note", etag="master-v2")
    client.post("/google-calendar/sync")
    path = "/google-calendar/recurring-plans/" + items[0]["id"] + "/master-review"
    preview = client.post(path + "-preview")
    assert preview.status_code == 200, preview.text
    assert preview.json()["changes"] == {"title": "Broad title", "notes": "Broad note"}
    assert client.get("/scheduled-sessions/" + first["id"]).json()["title"] == "Google plan"
    accepted = client.post(path, json={"consent_token": preview.json()["consent_token"], "consent": True})
    assert accepted.status_code == 200, accepted.text
    changed = client.get("/scheduled-sessions/" + first["id"]).json()
    assert changed["title"] == "Broad title" and changed["notes"] == "Broad note"
    assert changed["original_start"] == first["original_start"]
    assert client.get("/scheduled-sessions/" + second["id"]).json() == private
    assert client.get("/google-calendar/plan-reviews").json() == {"reviews": []}
    assert client.get("/api/tasks?status=all").json() == []
    assert client.get("/sessions").json() == []
    assert not any(r.method == "PATCH" for r in google.traffic)


def test_google_origin_all_both_title_patch_preserves_private_exception_and_unrelated_provider_note(google_daemon):
    from test_google_calendar_plan_sync import event, setup_plans
    from test_google_calendar_recurrence import capture, edit_occurrence, recurring

    client, google = google_daemon
    source = setup_plans(client, google)
    master = event("outbound-series", recurrence=["RRULE:FREQ=DAILY;COUNT=3"])
    master["start"]["timeZone"] = master["end"]["timeZone"] = "UTC"
    google.events[source["calendar_id"]] = [master]
    expanded_google(client, google)
    client.post("/google-calendar/sync")
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    first, second = capture(client, items[0]), capture(client, items[1])
    private = edit_occurrence(client, items[1], second, propagation="local_only", title="Private title")
    master.update(location="Keep location", description="Google unrelated note", etag="master-v2")
    # Unrelated text is accepted explicitly before the outgoing title preview.
    review = "/google-calendar/recurring-plans/" + items[0]["id"] + "/master-review"
    preview = client.post(review + "-preview").json()
    assert client.post(review, json={"consent_token": preview["consent_token"], "consent": True}).status_code == 200
    first = client.get("/scheduled-sessions/" + first["id"]).json()
    path = "/google-calendar/recurring-plans/" + items[0]["id"] + "/edit"
    request = {
        "scope": "all",
        "propagation": "both",
        "edit": {
            "start_time": first["start_time"],
            "end_time": first["end_time"],
            "expected_revision": first["revision"],
            "title": "Reviewed all title",
        },
    }
    preview = client.post(path + "-preview", json=request)
    assert preview.status_code == 200, preview.text
    changed = client.post(path, json={**request, "consent_token": preview.json()["consent_token"], "consent": True})
    assert changed.status_code == 200, changed.text
    client.post("/google-calendar/sync")
    assert master["summary"] == "Reviewed all title" and master["description"] == "Google unrelated note"
    assert master["location"] == "Keep location"
    assert client.get("/scheduled-sessions/" + first["id"]).json()["title"] == "Reviewed all title"
    assert client.get("/scheduled-sessions/" + second["id"]).json() == private
    assert client.get("/sessions").json() == []


def test_native_master_fixed_insert_and_conditional_edit_recover_lost_ack_across_interpreters(tmp_path):
    from test_agenda_migration import run_on

    database = tmp_path / "master-restart.db"
    setup = """
import sys, json, httpx
sys.path.insert(0, 'tests')
from datetime import timedelta
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime
from test_google_calendar_series import prepare, create_series, confirm_series, sync_finished
from types import SimpleNamespace
from test_google_calendar_plan_sync import fake_writes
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
state_file = settings.db_file.parent / 'provider-master.json'
"""
    run_on(
        database,
        "-c",
        setup
        + """
with TestClient(app) as client:
    source = prepare(client, fake)
    task = create_series(client)
    confirm_series(client, source, [task['id']])
    transport = app.state.google_calendar_provider.http
    def lost_ack(request):
        response = transport.send(request)
        if request.method == 'POST' and request.url.path.endswith('/events'):
            raise httpx.ReadTimeout('synthetic insert lost ACK', request=request)
        return response
    app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(lost_ack))
    client.post('/google-calendar/sync')
    links = client.get('/google-calendar/publications').json()['publications']
    assert len(links) == len(fake.events[source['calendar_id']]) == 1
    assert links[0]['state'] == 'uncertain'
    state_file.write_text(json.dumps({'events': fake.events[source['calendar_id']], 'link': links[0]}))
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
state = json.loads(state_file.read_text())
fake.events['shared@example.test'] = state['events']
fake.now += timedelta(minutes=2)
fake.window = ('2026-02-06T12:02:00Z', '2026-06-06T12:02:00Z')
fake_writes(SimpleNamespace(app=app), fake)
with TestClient(app) as client:
    sync_finished(client)
    links = client.get('/google-calendar/publications').json()['publications']
    assert links[0]['state'] == 'saved' and links[0]['id'] == state['link']['id']
    assert not any(r.method == 'POST' and '/events' in r.url.path for r in fake.traffic)
    path = '/google-calendar/series/' + links[0]['id']
    payload = {'changes': {'title': 'Restart-safe master'}}
    preview = client.post(path + '/edit-preview', json=payload)
    assert preview.status_code == 200, preview.text
    response = client.post(path + '/edit',
        json={**payload, 'consent_token': preview.json()['consent_token'], 'consent': True})
    assert response.status_code == 200, response.text
    transport = app.state.google_calendar_provider.http
    def lost_patch_ack(request):
        response = transport.send(request)
        if request.method == 'PATCH':
            raise httpx.ReadTimeout('synthetic patch lost ACK', request=request)
        return response
    app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(lost_patch_ack))
    client.post('/google-calendar/sync')
    links = client.get('/google-calendar/publications').json()['publications']
    assert links[0]['state'] == 'update_uncertain'
    assert fake.events['shared@example.test'][0]['summary'] == 'Restart-safe master'
    state_file.write_text(json.dumps({'events': fake.events['shared@example.test'], 'link': links[0]}))
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
state = json.loads(state_file.read_text())
fake.events['shared@example.test'] = state['events']
fake.now += timedelta(minutes=4)
fake.window = ('2026-02-06T12:04:00Z', '2026-06-06T12:04:00Z')
fake_writes(SimpleNamespace(app=app), fake)
with TestClient(app) as client:
    sync_finished(client)
    links = client.get('/google-calendar/publications').json()['publications']
    assert links[0]['id'] == state['link']['id'] and links[0]['state'] == 'saved', links
    assert len(fake.events['shared@example.test']) == 1
    assert all(r.method == 'GET' for r in fake.traffic if '/events' in r.url.path)
    items = client.get('/agenda?start=2099-03-08T00:00:00Z&end=2099-03-11T00:00:00Z').json()['items']
    assert len(items) == 3 and all(p['title'] == 'Restart-safe master' for p in items)
    assert client.get('/sessions').json() == []
""",
    )


def native_link(client, google):
    source = prepare(client, google)
    task = create_series(client)
    confirm_series(client, source, [task["id"]])
    client.post("/google-calendar/sync")
    return source, task, client.get("/google-calendar/publications").json()["publications"][0]


def test_whole_master_preserves_native_skip_override_linked_work_and_other_timer(google_daemon, clock):
    client, google = google_daemon
    source, task, link = native_link(client, google)
    url = "/agenda?start=2099-03-08T00:00:00Z&end=2099-03-11T00:00:00Z"
    first, second, third = client.get(url).json()["items"]
    override = client.put(
        "/scheduled-sessions/" + first["id"],
        json={
            "start_time": "2099-03-08T17:00:00Z",
            "end_time": "2099-03-08T18:00:00Z",
            "expected_projection_revision": first["projection_revision"],
        },
    )
    assert override.status_code == 200, override.text
    override = override.json()
    work = client.post(
        "/recorded-work",
        json={
            "task_id": task["id"],
            "scheduled_session_id": override["id"],
            "expected_plan_revision": override["revision"],
            "start_time": "2000-01-01T10:00:00Z",
            "end_time": "2000-01-01T10:20:00Z",
        },
    )
    assert work.status_code == 201, work.text
    saved_work = client.get("/recorded-work/" + work.json()["id"]).json()
    saved_plan = client.get("/scheduled-sessions/" + override["id"]).json()
    removal = client.get("/scheduled-sessions/" + second["id"] + "/removal-preview").json()
    removed = client.post(
        "/scheduled-sessions/" + second["id"] + "/removal",
        json={
            "operation_id": "native-master-skip",
            "action": "remove_schedule",
            "consent_token": removal["consent_token"],
        },
    )
    assert removed.status_code == 200, removed.text
    other = client.post("/timers", json={"operation_id": "unrelated-timer"})
    assert other.status_code == 200, other.text
    timer_id = other.json()["timer"]["id"]
    saved_timer = client.get("/timers/" + timer_id).json()
    path = "/google-calendar/series/" + link["id"]
    request = {
        "changes": {
            "title": "All eligible",
            "notes": "Only plan notes",
            "start_time": "2099-03-08T15:00:00Z",
            "end_time": "2099-03-08T16:00:00Z",
        }
    }
    preview = client.post(path + "/edit-preview", json=request)
    assert preview.status_code == 200, preview.text
    result = client.post(
        path + "/edit", json={**request, "consent_token": preview.json()["consent_token"], "consent": True}
    )
    assert result.status_code == 200, result.text
    client.post("/google-calendar/sync")
    assert client.get("/scheduled-sessions/" + override["id"]).json() == saved_plan
    assert client.get("/recorded-work/" + saved_work["id"]).json() == saved_work
    assert client.get("/scheduled-sessions/" + second["id"]).status_code == 404
    assert client.get("/timers/" + timer_id).json() == saved_timer
    remaining = client.get("/scheduled-sessions/" + third["id"]).json()
    assert remaining["title"] == "All eligible" and remaining["original_start"] == "2099-03-10T13:00:00Z"
    assert remaining["start_time"] == "2099-03-10T15:00:00Z"


def test_master_confirmation_and_send_fence_native_and_provider_versions(google_daemon):
    import httpx

    client, google = google_daemon
    source, task, link = native_link(client, google)
    path = "/google-calendar/series/" + link["id"]
    payload = {"changes": {"title": "Consented title"}}
    preview = client.post(path + "/edit-preview", json=payload).json()
    master = google.events[source["calendar_id"]][0]
    master.update(location="New unrelated location", etag="v2")
    stale = client.post(path + "/edit", json={**payload, "consent_token": preview["consent_token"], "consent": True})
    assert stale.status_code == 409 and stale.json()["code"] == "google_review_stale"
    preview = client.post(path + "/edit-preview", json=payload).json()
    assert (
        client.post(
            path + "/edit", json={**payload, "consent_token": preview["consent_token"], "consent": True}
        ).status_code
        == 200
    )
    previous = client.app.state.google_calendar_provider.http

    def racing_provider(request):
        if request.method == "PATCH":
            master.update(description="Concurrent note", etag="v3")
        return previous.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(racing_provider))
    client.post("/google-calendar/sync")
    state = client.get("/google-calendar/publications").json()["publications"][0]
    assert state["state"] == "update_uncertain" and state["error_code"] == "google_version_stale"
    assert master["summary"] == "Native series" and master["description"] == "Concurrent note"
    assert master["location"] == "New unrelated location"
    assert all(
        p["title"] is None
        for p in client.get("/agenda?start=2099-03-08T00:00:00Z&end=2099-03-11T00:00:00Z").json()["items"]
    )
    # Reconciliation is another exact explicit Google review, never rebasing/replaying the failed patch.
    reviewed = client.post(path + "/review-preview")
    assert reviewed.status_code == 200, reviewed.text
    assert reviewed.json()["pending_intent"]
    accepted = client.post(path + "/review", json={"consent_token": reviewed.json()["consent_token"], "consent": True})
    assert accepted.status_code == 200, accepted.text
    assert client.get("/google-calendar/publications").json()["publications"][0]["state"] == "saved"


def test_out_of_window_provider_exception_and_partial_scan_refuse_before_whole_master_writes(google_daemon):
    import httpx

    client, google = google_daemon
    source, _, link = native_link(client, google)
    path = "/google-calendar/series/" + link["id"] + "/edit-preview"
    request = {"changes": {"title": "Unsafe write"}}
    exception = {
        "id": "outside-window",
        "recurringEventId": link["event_id"],
        "originalStartTime": {"dateTime": "2100-01-01T13:00:00Z"},
        "status": "cancelled",
        "etag": "exception-v1",
    }
    google.events[source["calendar_id"]].append(exception)
    response = client.post(path, json=request)
    assert response.status_code == 409 and response.json()["code"] == "google_recurrence_provider_exceptions"
    google.events[source["calendar_id"]].remove(exception)
    previous = client.app.state.google_calendar_provider.http

    def partial(request):
        if request.url.path.endswith("/events") and request.url.params.get("singleEvents") == "false":
            google.traffic.append(request)
            if request.url.params.get("pageToken"):
                return httpx.Response(503, json={})
            return httpx.Response(200, json={"items": google.events[source["calendar_id"]], "nextPageToken": "second"})
        return previous.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(partial))
    response = client.post(path, json=request)
    assert response.status_code == 502, response.text
    assert not any(r.method == "PATCH" for r in google.traffic)
    assert google.events[source["calendar_id"]][0]["summary"] == "Native series"


def test_series_initial_consent_is_exact_and_native_exceptions_have_specific_zero_write_refusal(google_daemon):
    client, google = google_daemon
    source = prepare(client, google)
    task = create_series(client)
    preview = client.post("/google-calendar/roles/plans/preview", json={"source_id": source["id"]}).json()
    plan = client.get("/agenda?start=2099-03-08T00:00:00Z&end=2099-03-09T00:00:00Z").json()["items"][0]
    path = "/scheduled-sessions/" + plan["id"]
    removal = client.get(path + "/removal-preview").json()
    assert (
        client.post(
            path + "/removal",
            json={
                "operation_id": "skip-before-publish",
                "action": "remove_schedule",
                "consent_token": removal["consent_token"],
            },
        ).status_code
        == 200
    )
    stale = client.put(
        "/google-calendar/roles/plans",
        json={"preview_token": preview["preview_token"], "publish_series_ids": [task["id"]], "consent": True},
    )
    assert stale.status_code == 409 and stale.json()["code"] == "google_preview_stale"
    current = client.post("/google-calendar/roles/plans/preview", json={"source_id": source["id"]}).json()
    assert current["series"] == [] and current["unsupported_series"] == [
        {"task_id": task["id"], "reason": "google_recurrence_native_exceptions"}
    ]
    assert google.events[source["calendar_id"]] == []
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 404


def test_pending_master_role_replacement_and_pause_never_retarget_or_send_old_intents(google_daemon):
    from test_google_calendar_publication import enable

    client, google = google_daemon
    google.calendars.append({"id": "other@example.test", "summary": "Other", "accessRole": "owner"})
    google.events["other@example.test"] = []
    source, _, link = native_link(client, google)
    path = "/google-calendar/series/" + link["id"]
    request = {"changes": {"title": "Do not retarget"}}
    preview = client.post(path + "/edit-preview", json=request).json()
    assert (
        client.post(
            path + "/edit", json={**request, "consent_token": preview["consent_token"], "consent": True}
        ).status_code
        == 200
    )
    client.post("/google-calendar/pause")
    count = len(google.traffic)
    client.post("/google-calendar/sync")
    assert len(google.traffic) == count
    other = next(
        c
        for c in client.get("/google-calendar/calendars").json()["calendars"]
        if c["calendar_id"] == "other@example.test"
    )
    enable(client, other)
    enable(client, source, role="recorded_work")
    client.post("/google-calendar/resume")
    state = client.get("/google-calendar/publications").json()["publications"][0]
    assert state["destination_enabled"] is False and state["state"] == "update_pending"
    assert google.events[source["calendar_id"]][0]["summary"] == "Native series"
    assert google.events["other@example.test"] == []
    assert not any(r.method == "PATCH" for r in google.traffic)


def test_google_master_review_guard_preserves_associated_unfinished_timer_and_work(google_daemon, clock):
    from test_google_calendar_plan_sync import event, setup_plans
    from test_google_calendar_recurrence import capture, recurring
    from test_stop_review_67 import linked_start

    client, google = google_daemon
    source = setup_plans(client, google)
    master = event("protected-series", recurrence=["RRULE:FREQ=DAILY;COUNT=3"])
    master["start"]["timeZone"] = master["end"]["timeZone"] = "UTC"
    google.events[source["calendar_id"]] = [master]
    expanded_google(client, google)
    client.post("/google-calendar/sync")
    item = sorted(recurring(client), key=lambda item: item["occurrence_start"])[0]
    plan = capture(client, item)
    task = client.post("/api/tasks", json={"title": "Explicit assignment"}).json()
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
    timer = linked_start(client, task, assigned.json())
    before_timer = client.get("/timers/" + timer["id"]).json()
    before_plan = client.get("/scheduled-sessions/" + plan["id"]).json()
    master.update(summary="Guarded master", etag="v2")
    path = "/google-calendar/recurring-plans/" + item["id"] + "/master-review-preview"
    response = client.post(path)
    assert response.status_code == 409 and response.json()["code"] == "google_plan_review_required"
    assert client.get("/timers/" + timer["id"]).json() == before_timer
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == before_plan
    assert client.get("/sessions").json() == []
    assert not any(r.method == "PATCH" for r in google.traffic)


def test_accepted_master_baseline_does_not_mask_a_later_single_occurrence_edit(google_daemon):
    from test_google_calendar_plan_sync import event, setup_plans
    from test_google_calendar_recurrence import capture, recurring

    client, google = google_daemon
    source = setup_plans(client, google)
    master = event("master-then-single", recurrence=["RRULE:FREQ=DAILY;COUNT=3"])
    master["start"]["timeZone"] = master["end"]["timeZone"] = "UTC"
    google.events[source["calendar_id"]] = [master]
    expanded_google(client, google)
    client.post("/google-calendar/sync")
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    capture(client, items[0])
    master.update(summary="Accepted master", etag="master-v2")
    path = "/google-calendar/recurring-plans/" + items[0]["id"] + "/master-review"
    preview = client.post(path + "-preview").json()
    assert client.post(path, json={"consent_token": preview["consent_token"], "consent": True}).status_code == 200
    exception = event(
        items[2]["event_id"],
        summary="Later single",
        etag="single-v1",
        recurringEventId=master["id"],
        originalStartTime={"dateTime": "2099-03-10T13:00:00Z"},
        start={"dateTime": "2099-03-10T13:00:00Z"},
        end={"dateTime": "2099-03-10T14:00:00Z"},
    )
    google.events[source["calendar_id"]].append(exception)
    client.post("/google-calendar/sync")
    observed = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    assert [item["title"] for item in observed] == ["Accepted master", "Accepted master", "Later single"]


def test_google_origin_whole_master_lost_ack_recovers_once_after_interpreter_restart(tmp_path):
    from test_agenda_migration import run_on

    database = tmp_path / "google-master-restart.db"
    setup = """
import sys, json, httpx
sys.path.insert(0, 'tests')
from datetime import UTC, datetime
from types import SimpleNamespace
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime
from test_google_calendar_plan_sync import event, setup_plans, fake_writes
from test_google_calendar_series import expanded_google
from test_google_calendar_recurrence import capture, recurring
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
state_file = settings.db_file.parent / 'google-master-provider.json'
"""
    run_on(
        database,
        "-c",
        setup
        + """
with TestClient(app) as client:
    source = setup_plans(client, fake)
    master = event('restart-series', recurrence=['RRULE:FREQ=DAILY;COUNT=3'])
    master['start']['timeZone'] = master['end']['timeZone'] = 'UTC'
    fake.events[source['calendar_id']] = [master]
    expanded_google(client, fake)
    client.post('/google-calendar/sync')
    item = sorted(recurring(client), key=lambda item: item['occurrence_start'])[0]
    plan = capture(client, item)
    path = '/google-calendar/recurring-plans/' + item['id'] + '/edit'
    payload = {'scope':'all', 'propagation':'both', 'edit': {
        'start_time':plan['start_time'], 'end_time':plan['end_time'],
        'expected_revision':plan['revision'], 'title':'Recovered Google master'}}
    preview = client.post(path + '-preview', json=payload)
    assert preview.status_code == 200, preview.text
    result = client.post(path,
        json={**payload, 'consent_token':preview.json()['consent_token'], 'consent':True})
    assert result.status_code == 200, result.text
    transport = app.state.google_calendar_provider.http
    def lost_ack(request):
        response = transport.send(request)
        if request.method == 'PATCH':
            raise httpx.ReadTimeout('synthetic Google master lost ACK', request=request)
        return response
    app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(lost_ack))
    client.post('/google-calendar/sync')
    links = client.get('/google-calendar/publications').json()['publications']
    pending = next(p for p in links if p.get('master_occurrence_id'))
    assert pending['state'] == 'update_uncertain', links
    assert master['summary'] == 'Recovered Google master'
    assert client.get('/scheduled-sessions/' + plan['id']).json()['title'] == 'Google plan'
    state_file.write_text(json.dumps({'events': fake.events[source['calendar_id']], 'master':pending, 'plan':plan}))
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
state = json.loads(state_file.read_text())
fake.events['shared@example.test'] = state['events']
fake.now = datetime(2099, 3, 8, 12, tzinfo=UTC)
fake.window = ('2099-02-06T12:00:00Z','2099-06-06T12:00:00Z')
holder = SimpleNamespace(app=app)
fake_writes(holder, fake)
expanded_google(holder, fake)
with TestClient(app) as client:
    for attempt in range(100):
        response = client.post('/google-calendar/sync')
        if not response.json().get('in_flight'):
            break
    else:
        raise AssertionError('Startup sync did not release the public sync operation')
    links = client.get('/google-calendar/publications').json()['publications']
    link = next(p for p in links if p.get('master_occurrence_id'))
    assert link['state'] == 'saved' and link['id'] == state['master']['id'], links
    assert all(r.method == 'GET' for r in fake.traffic if '/events' in r.url.path)
    plan = client.get('/scheduled-sessions/' + state['plan']['id']).json()
    assert plan['title'] == 'Recovered Google master' and plan['revision'] == state['plan']['revision'] + 1
    assert plan['original_start'] == state['plan']['original_start']
    assert len(fake.events['shared@example.test']) == 1
    assert client.get('/sessions').json() == []
""",
    )


def test_existing_started_series_publication_selects_only_upcoming_tail_with_exact_remaining_count(google_daemon):
    from datetime import UTC, datetime

    client, google = google_daemon
    source = prepare(client, google)
    google.now = datetime(2099, 3, 8, 12, tzinfo=UTC)
    google.window = ("2099-02-06T12:00:00Z", "2099-06-06T12:00:00Z")
    task = create_series(client, recurrence_dtstart="2099-03-06T13:00:00Z", recurrence_rrule="FREQ=DAILY;COUNT=5")
    preview = confirm_series(client, source, [task["id"]])
    candidate = preview["series"][0]["payload"]
    assert candidate["start"] == {"dateTime": "2099-03-08T13:00:00+00:00", "timeZone": "UTC"}
    assert candidate["recurrence"] == ["RRULE:FREQ=DAILY;COUNT=3"]
    client.post("/google-calendar/sync")
    assert len(google.events[source["calendar_id"]]) == 1
    assert google.events[source["calendar_id"]][0]["recurrence"] == ["RRULE:FREQ=DAILY;COUNT=3"]
    assert client.get("/api/tasks/" + task["id"]).json()["recurrence_rrule"] == "FREQ=DAILY;COUNT=5"
    assert client.get("/sessions").json() == []


def test_native_master_publication_accepts_provider_canonical_time_and_rule_serialization(google_daemon):
    import httpx

    client, google = google_daemon
    source = prepare(client, google)
    task = create_series(client)
    confirm_series(client, source, [task["id"]])
    previous = client.app.state.google_calendar_provider.http

    def canonical(request):
        response = previous.send(request)
        if request.method == "POST" and request.url.path.endswith("/events"):
            master = google.events[source["calendar_id"]][0]
            master["start"]["dateTime"] = "2099-03-08T13:00:00Z"
            master["end"]["dateTime"] = "2099-03-08T14:00:00Z"
            master["recurrence"] = ["RRULE:COUNT=3;FREQ=DAILY"]
            return httpx.Response(200, json=master)
        return response

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(canonical))
    client.post("/google-calendar/sync")
    state = client.get("/google-calendar/publications").json()["publications"][0]
    assert state["state"] == "saved" and state["error_code"] is None
    client.post("/google-calendar/sync")
    assert client.get("/google-calendar/publications").json()["publications"][0]["state"] == "saved"
    assert len(google.events[source["calendar_id"]]) == 1


def test_broad_master_review_from_a_newer_capture_still_includes_older_captured_effects(google_daemon):
    from test_google_calendar_plan_sync import event, setup_plans
    from test_google_calendar_recurrence import capture, recurring

    client, google = google_daemon
    source = setup_plans(client, google)
    master = event("mixed-baselines", recurrence=["RRULE:FREQ=DAILY;COUNT=3"])
    master["start"]["timeZone"] = master["end"]["timeZone"] = "UTC"
    google.events[source["calendar_id"]] = [master]
    expanded_google(client, google)
    client.post("/google-calendar/sync")
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    first = capture(client, items[0])
    master.update(summary="Reviewed across baselines", etag="v2")
    client.post("/google-calendar/sync")
    capture(client, items[1])
    path = "/google-calendar/recurring-plans/" + items[1]["id"] + "/master-review"
    preview = client.post(path + "-preview")
    assert preview.status_code == 200, preview.text
    assert preview.json()["changes"] == {"title": "Reviewed across baselines"}
    response = client.post(path, json={"consent_token": preview.json()["consent_token"], "consent": True})
    assert response.status_code == 200, response.text
    assert client.get("/scheduled-sessions/" + first["id"]).json()["title"] == "Reviewed across baselines"
    client.post("/google-calendar/sync")
    assert not any(r.method == "PATCH" for r in google.traffic)
