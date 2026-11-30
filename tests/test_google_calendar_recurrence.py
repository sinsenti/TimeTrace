"""#102 single-occurrence checkpoint: public daemon / real SQLite / fake Google."""

import pytest
from test_google_calendar_api import google_daemon as google_daemon
from test_google_calendar_plan_sync import event, setup_plans


def repeating_events(client, google, source):
    master = event("series", recurrence=["RRULE:FREQ=DAILY;COUNT=3"])
    master["start"]["timeZone"] = master["end"]["timeZone"] = "UTC"
    occurrence = event(
        "series_20990308T130000Z",
        recurringEventId="series",
        originalStartTime={"dateTime": "2099-03-08T13:00:00Z"},
    )
    google.events[source["calendar_id"]] = [master, occurrence]
    # Google's singleEvents list expands instances; exact GET still returns the master.
    import httpx

    provider = client.app.state.google_calendar_provider
    previous = provider.http

    def expanded(request):
        response = previous.send(request)
        if request.method == "GET" and request.url.path.endswith("/events"):
            value = response.json()
            value["items"] = [item for item in value["items"] if not item.get("recurrence")]
            return httpx.Response(response.status_code, json=value)
        return response

    provider.http = httpx.Client(transport=httpx.MockTransport(expanded))
    return master, occurrence


def recurring(client):
    response = client.get("/google-calendar/recurring-plans")
    assert response.status_code == 200, response.text
    return response.json()["occurrences"]


def test_repeating_google_plans_are_taskless_bounded_projections_not_native_rows(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    _, occurrence = repeating_events(client, google, source)
    assert client.post("/google-calendar/sync").status_code == 200
    items = recurring(client)
    assert len(items) == 1
    item = items[0]
    assert item["event_id"] == occurrence["id"]
    assert item["occurrence_start"] == "2099-03-08T13:00:00Z"
    assert item["task_id"] is None and item["read_only_reason"] is None
    assert item["title"] == "Google plan" and item["notes"] == "Plan note"
    assert item["native_plan_id"] is None
    assert client.get("/api/tasks?status=all").json() == []
    assert client.get("/sessions").json() == []
    assert client.get("/google-calendar/publications").json() == {"publications": []}
    before = len(google.traffic)
    assert recurring(client) == items
    assert len(google.traffic) == before


def capture(client, item, **choice):
    path = "/google-calendar/recurring-plans/" + item["id"] + "/capture"
    preview = client.post(path + "-preview", json=choice)
    assert preview.status_code == 200, preview.text
    response = client.post(path, json={**choice, "consent_token": preview.json()["consent_token"], "consent": True})
    assert response.status_code == 200, response.text
    return response.json()


def test_explicit_capture_tracks_one_future_google_occurrence_without_tasks_or_duplicate_work(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    _, occurrence = repeating_events(client, google, source)
    client.post("/google-calendar/sync")
    item = recurring(client)[0]
    plan = capture(client, item)
    assert plan["task_id"] is None and plan["title"] == "Google plan"
    assert recurring(client)[0]["native_plan_id"] == plan["id"]
    assert capture(client, item)["id"] == plan["id"]
    link = next(
        link
        for link in client.get("/google-calendar/publications").json()["publications"]
        if link.get("plan_id") == plan["id"]
    )
    assert link["occurrence_id"] == item["id"]
    occurrence.update(
        etag="moved", start={"dateTime": "2099-03-08T16:00:00Z"}, end={"dateTime": "2099-03-08T17:00:00Z"}
    )
    client.post("/google-calendar/sync")
    moved = client.get("/scheduled-sessions/" + plan["id"]).json()
    assert moved["start_time"] == moved["original_start"] == "2099-03-08T16:00:00Z"
    assert recurring(client)[0]["occurrence_start"] == "2099-03-08T13:00:00Z"
    assert client.get("/sessions").json() == []
    assert client.get("/api/tasks?status=all").json() == []
    assert client.get("/google-calendar/plan-reviews").json() == {"reviews": []}


def edit_occurrence(client, item, plan, *, propagation="both", **changes):
    path = "/google-calendar/recurring-plans/" + item["id"] + "/edit"
    request = {
        "scope": "only_this",
        "propagation": propagation,
        "edit": {
            "start_time": plan["start_time"],
            "end_time": plan["end_time"],
            "expected_revision": plan["revision"],
            **changes,
        },
    }
    preview = client.post(path + "-preview", json=request)
    assert preview.status_code == 200, preview.text
    response = client.post(path, json={**request, "consent_token": preview.json()["consent_token"], "consent": True})
    assert response.status_code == 200, response.text
    return response.json()


def test_occurrence_propagation_is_independent_and_local_only_survives_google_edits(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    _, occurrence = repeating_events(client, google, source)
    client.post("/google-calendar/sync")
    item = recurring(client)[0]
    plan = capture(client, item)
    changed = edit_occurrence(client, item, plan, title="One instance")
    client.post("/google-calendar/sync")
    assert occurrence["summary"] == "One instance"
    client.post("/google-calendar/pause")
    before = len(google.traffic)
    local = edit_occurrence(client, item, changed, propagation="local_only", title="Private exception")
    assert len(google.traffic) == before
    assert local["title"] == "Private exception"
    assert recurring(client)[0]["local_only"] is True
    occurrence.update(summary="Google changed", etag="other-edit")
    client.post("/google-calendar/resume")
    assert client.get("/scheduled-sessions/" + plan["id"]).json()["title"] == "Private exception"
    assert occurrence["summary"] == "Google changed"
    assert client.get("/google-calendar/plan-reviews").json() == {"reviews": []}
    assert client.get("/sessions").json() == []


def test_use_google_previews_and_revalidates_before_replacing_a_local_exception(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    _, occurrence = repeating_events(client, google, source)
    client.post("/google-calendar/sync")
    item = recurring(client)[0]
    plan = capture(client, item)
    local = edit_occurrence(client, item, plan, propagation="local_only", title="Retained local")
    occurrence.update(summary="Remote replacement", etag="changed")
    path = "/google-calendar/recurring-plans/" + item["id"] + "/use-google"
    preview = client.post(path + "-preview")
    assert preview.status_code == 200, preview.text
    assert preview.json()["local"]["title"] == "Retained local"
    assert preview.json()["google"]["title"] == "Remote replacement"
    assert client.get("/scheduled-sessions/" + local["id"]).json()["title"] == "Retained local"
    occurrence.update(summary="Newer version", etag="changed-again")
    stale = client.post(path, json={"consent_token": preview.json()["consent_token"], "consent": True})
    assert stale.status_code == 409 and stale.json()["code"] == "google_review_stale"
    preview = client.post(path + "-preview").json()
    confirmed = client.post(path, json={"consent_token": preview["consent_token"], "consent": True})
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["title"] == "Newer version"
    assert recurring(client)[0]["local_only"] is False
    occurrence.update(description="Resumed inbound", etag="later")
    client.post("/google-calendar/sync")
    assert client.get("/scheduled-sessions/" + local["id"]).json()["notes"] == "Resumed inbound"


def test_explicit_native_link_keeps_anchor_originals_skips_and_history(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    _, occurrence = repeating_events(client, google, source)
    task = client.post(
        "/api/tasks",
        json={
            "title": "Native daily",
            "is_recurring": True,
            "recurrence_rrule": "FREQ=DAILY;COUNT=3",
            "recurrence_timezone": "UTC",
            "recurrence_dtstart": "2099-03-08T13:00:00Z",
            "recurrence_duration_minutes": 60,
        },
    ).json()
    agenda = client.get("/agenda", params={"start": "2099-03-08T00:00:00Z", "end": "2099-03-11T00:00:00Z"}).json()
    projection = agenda["items"][0]
    second = agenda["items"][1]
    skip_preview = client.get("/scheduled-sessions/" + second["id"] + "/removal-preview").json()
    skipped = client.post(
        "/scheduled-sessions/" + second["id"] + "/removal",
        json={
            "operation_id": "native-skip",
            "action": "remove_schedule",
            "consent_token": skip_preview["consent_token"],
        },
    )
    assert skipped.status_code == 200, skipped.text
    client.post("/google-calendar/sync")
    item = recurring(client)[0]
    plan = capture(
        client,
        item,
        native_occurrence_id=projection["id"],
        expected_projection_revision=projection["projection_revision"],
    )
    assert plan["task_id"] == task["id"] and plan["occurrence_start"] == "2099-03-08T13:00:00Z"
    occurrence.update(
        etag="moved", start={"dateTime": "2099-03-08T16:00:00Z"}, end={"dateTime": "2099-03-08T17:00:00Z"}
    )
    client.post("/google-calendar/sync")
    moved = client.get("/scheduled-sessions/" + plan["id"]).json()
    assert moved["original_start"] == "2099-03-08T13:00:00Z" and moved["start_time"] == "2099-03-08T16:00:00Z"
    assert moved["occurrence_start"] == "2099-03-08T13:00:00Z"
    assert client.get("/scheduled-sessions/" + second["id"]).status_code == 404
    # A cancellation deletes only this schedule, leaves a skip, and never re-creates it.
    occurrence.update(status="cancelled", etag="canceled")
    client.post("/google-calendar/sync")
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 404
    assert client.get("/scheduled-sessions/" + projection["id"]).status_code == 404
    assert client.get("/scheduled-sessions/" + second["id"]).status_code == 404
    assert client.get("/sessions").json() == []
    assert len(client.get("/api/tasks?status=all").json()) == 1


def test_uncaptured_cancellation_tombstone_removes_cached_occurrence_without_endpoints(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    master, occurrence = repeating_events(client, google, source)
    client.post("/google-calendar/sync")
    assert len(recurring(client)) == 1
    google.events[source["calendar_id"]] = [master, {"id": occurrence["id"], "status": "cancelled"}]
    client.post("/google-calendar/sync")
    assert recurring(client) == []
    assert client.get("/sessions").json() == []


def test_local_only_removal_discloses_preserved_google_copy_and_never_sends_deletion(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    _, occurrence = repeating_events(client, google, source)
    client.post("/google-calendar/sync")
    item = recurring(client)[0]
    plan = capture(client, item)
    plan = edit_occurrence(client, item, plan, propagation="local_only", title="Do not upload")
    path = "/scheduled-sessions/" + plan["id"]
    preview = client.get(path + "/removal-preview").json()
    assert preview["google_effect"]["action"] == "preserve_google_copy"
    result = client.post(
        path + "/removal",
        json={
            "operation_id": "local-occurrence-remove",
            "consent_token": preview["consent_token"],
            "action": "remove_schedule",
        },
    )
    assert result.status_code == 200, result.text
    client.post("/google-calendar/sync")
    assert occurrence["summary"] == "Google plan"
    assert client.get(path).status_code == 404
    assert not any(request.method == "DELETE" for request in google.traffic)


@pytest.mark.parametrize("unsupported", ["hourly", "additional_rule", "timezone"])
def test_unsupported_recurrence_is_visible_read_only_and_never_approximated(google_daemon, unsupported):
    client, google = google_daemon
    source = setup_plans(client, google)
    master, _ = repeating_events(client, google, source)
    if unsupported == "hourly":
        master["recurrence"] = ["RRULE:FREQ=HOURLY;COUNT=3"]
    elif unsupported == "additional_rule":
        master["recurrence"].append("RDATE:20990315T130000Z")
    else:
        master["start"]["timeZone"] = "Invalid/Zone"
    assert client.post("/google-calendar/sync").status_code == 200
    item = recurring(client)[0]
    assert item["read_only_reason"]
    refused = client.post("/google-calendar/recurring-plans/" + item["id"] + "/capture-preview", json={})
    assert refused.status_code == 409
    assert client.get("/google-calendar/publications").json() == {"publications": []}
    assert client.get("/sessions").json() == []
    assert client.get("/api/tasks?status=all").json() == []


def test_master_change_is_reviewed_instead_of_applying_broad_edits_to_linked_occurrence(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    master, occurrence = repeating_events(client, google, source)
    client.post("/google-calendar/sync")
    item = recurring(client)[0]
    plan = capture(client, item)
    master.update(summary="Broad rename", etag="master-new")
    occurrence.update(summary="Broad rename", etag="instance-new")
    client.post("/google-calendar/sync")
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert review["fields"] == ["event_kind"]
    assert review["google"]["reason"] == "google_recurrence_series_changed"
    assert client.get("/sessions").json() == []


def test_local_exception_and_use_google_survive_real_daemon_interpreter_restarts(tmp_path):
    from test_agenda_migration import run_on

    database = tmp_path / "recurrence-restart.db"
    setup = """
import sys, json
sys.path.insert(0, 'tests')
from datetime import UTC, datetime
import httpx
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime
from test_google_calendar_plan_sync import fake_writes, setup_plans
from test_google_calendar_recurrence import capture, edit_occurrence, recurring, repeating_events
from timetrace.config import settings
from timetrace.main import create_daemon_app
from timetrace.services.google_calendar_provider import GoogleCalendarProvider
settings.port = 18797
fake = FakeGoogle()
fake.now = datetime(2099, 3, 8, 12, tzinfo=UTC)
fake.window = ('2099-02-06T12:00:00Z', '2099-06-06T12:00:00Z')
app = create_daemon_app(focus_runtime_factory=QuietRuntime)
app.state.google_calendar_provider = GoogleCalendarProvider(
    client_id='synthetic-client', client_secret='synthetic-secret',
    redirect_uri='http://127.0.0.1:18797/google-calendar/oauth/callback',
    http=httpx.Client(transport=httpx.MockTransport(fake.handle)))
app.state.google_calendar_clock = lambda: fake.now
client = TestClient(app)
root = settings.db_file.parent
"""
    run_on(
        database,
        "-c",
        setup
        + """
with client:
    source = setup_plans(client, fake)
    master, instance = repeating_events(client, fake, source)
    client.post('/google-calendar/sync')
    item = recurring(client)[0]
    plan = capture(client, item)
    local = edit_occurrence(client, item, plan, propagation='local_only', title='Private across restart')
    assert client.post('/google-calendar/pause').status_code == 200
    instance.update(summary='Remote across restart', etag='remote-new')
    (root / 'provider.json').write_text(json.dumps(fake.events))
    (root / 'expected.json').write_text(json.dumps({'source': source, 'item': item, 'local': local}))
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
expected = json.loads((root / 'expected.json').read_text())
source = expected['source']
fake_writes(client, fake)
repeating_events(client, fake, source)
fake.events = json.loads((root / 'provider.json').read_text())
with client:
    assert client.get('/google-calendar/status').json()['paused']
    assert recurring(client)[0]['local_only']
    local = expected['local']
    assert client.get('/scheduled-sessions/' + local['id']).json() == local
    assert fake.traffic == []
    assert client.post('/google-calendar/resume').status_code == 200
    assert client.get('/scheduled-sessions/' + local['id']).json() == local
    path = '/google-calendar/recurring-plans/' + expected['item']['id'] + '/use-google'
    observed = client.post(path + '-preview').json()
    assert observed['google']['title'] == 'Remote across restart'
    response = client.post(path, json={'consent_token': observed['consent_token'], 'consent': True})
    assert response.status_code == 200, response.text
    assert response.json()['title'] == 'Remote across restart'
    assert not recurring(client)[0]['local_only']
    assert client.get('/sessions').json() == []
    assert client.get('/api/tasks?status=all').json() == []
    assert client.post('/google-calendar/pause').status_code == 200
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
with client:
    item = recurring(client)[0]
    assert item['local_only'] is False
    assert client.get('/scheduled-sessions/' + item['native_plan_id']).json()['title'] == 'Remote across restart'
    assert fake.traffic == []
""",
    )


def test_recurrence_edits_preserve_linked_timer_and_reviewed_stop_actual_work(google_daemon, monkeypatch):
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
    source = setup_plans(client, google)
    _, occurrence = repeating_events(client, google, source)
    client.post("/google-calendar/sync")
    item = recurring(client)[0]
    plan = capture(client, item)
    task = client.post("/api/tasks", json={"title": "Explicit work assignment"}).json()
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
    client.post("/google-calendar/sync")
    timer = linked_start(client, task, assigned.json())
    before = client.get("/timers/" + timer["id"]).json()
    current = client.get("/scheduled-sessions/" + plan["id"]).json()
    path = "/google-calendar/recurring-plans/" + item["id"] + "/edit"
    change = {
        "propagation": "local_only",
        "edit": {
            "start_time": current["start_time"],
            "end_time": current["end_time"],
            "expected_revision": current["revision"],
            "title": "Blocked while running",
        },
    }
    observed = client.post(path + "-preview", json=change).json()
    refused = client.post(path, json={**change, "consent_token": observed["consent_token"], "consent": True})
    assert refused.status_code == 409, refused.text
    assert client.get("/timers/" + timer["id"]).json() == before
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == current
    Clock.instant = datetime(2099, 3, 8, 13, 30, tzinfo=UTC)
    reviewed = prepare(client, timer)["timer"]
    selection = select_plan(client, current)
    approval = preview(client, reviewed, **selection)
    assert approval["blocked"]["fit"] and approval["blocked"]["actual"] == []
    result = commit(client, reviewed, approval, **selection)
    work = client.get("/recorded-work/" + result["recorded_work_ids"][0]).json()
    assert work["duration_seconds"] == 900 and work["scheduled_session_id"] == plan["id"]
    occurrence.update(summary="Do not change history automatically", etag="history-edit")
    client.post("/google-calendar/sync")
    assert client.get("/recorded-work/" + work["id"]).json() == work
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert review["fields"] == ["history"]
    assert client.get("/scheduled-sessions/" + plan["id"]).json()["title"] == "Google plan"


@pytest.mark.parametrize("scope", ["following", "all"])
@pytest.mark.parametrize("propagation", ["both"])
def test_provider_broad_scopes_fail_closed_without_fanning_out_occurrences(google_daemon, scope, propagation):
    client, google = google_daemon
    source = setup_plans(client, google)
    _, occurrence = repeating_events(client, google, source)
    client.post("/google-calendar/sync")
    item = recurring(client)[0]
    plan = capture(client, item)
    before = len(google.traffic)
    refused = client.post(
        "/google-calendar/recurring-plans/" + item["id"] + "/edit-preview",
        json={
            "scope": scope,
            "propagation": propagation,
            "edit": {
                "start_time": plan["start_time"],
                "end_time": plan["end_time"],
                "expected_revision": plan["revision"],
                "title": "No broad rewrite",
            },
        },
    )
    assert refused.status_code == 409 and refused.json()["code"] == (
        "google_recurrence_split_atomicity_unsupported" if scope == "following" else "google_review_stale"
    )
    assert all(request.method == "GET" for request in google.traffic[before:])
    if scope == "following":
        assert len(google.traffic) == before
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    assert occurrence["summary"] == "Google plan"


def test_disabled_destination_cannot_capture_or_resume_old_occurrence_in_another_role(google_daemon):
    from test_google_calendar_publication import enable

    client, google = google_daemon
    source = setup_plans(client, google)
    _, _ = repeating_events(client, google, source)
    client.post("/google-calendar/sync")
    item = recurring(client)[0]
    plan = capture(client, item)
    plan = edit_occurrence(client, item, plan, propagation="local_only", title="Not for Work calendar")
    assert client.delete("/google-calendar/roles/plans").status_code == 200
    enable(client, source, role="recorded_work")
    before = len(google.traffic)
    path = "/google-calendar/recurring-plans/" + item["id"]
    assert client.post(path + "/capture-preview", json={}).status_code == 409
    assert client.post(path + "/use-google-preview").status_code == 409
    assert len(google.traffic) == before
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    assert not any(request.method in ("PATCH", "DELETE") for request in google.traffic)


def test_unsupported_date_only_occurrences_keep_exclusive_dates_and_bounded_reads(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    _, occurrence = repeating_events(client, google, source)
    occurrence.update(
        start={"date": "2099-03-08"}, end={"date": "2099-03-11"}, originalStartTime={"date": "2099-03-08"}
    )
    client.post("/google-calendar/sync")
    item = recurring(client)[0]
    assert item["start_time"] is None and item["end_time"] is None
    assert item["start_date"] == "2099-03-08" and item["end_date"] == "2099-03-11"
    assert item["read_only_reason"] == "google_recurrence_date_only"
    out = client.get(
        "/google-calendar/recurring-plans",
        params={"start": "2099-03-11T00:00:00+14:00", "end": "2099-03-12T00:00:00+14:00"},
    )
    assert out.status_code == 200 and out.json() == {"occurrences": []}


def test_provider_occurrences_share_native_planning_reads_without_read_time_capture(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    _, instance = repeating_events(client, google, source)
    client.post("/google-calendar/sync")
    occurrence = recurring(client)[0]
    bounds = {"start": "2099-03-08T00:00:00Z", "end": "2099-03-10T00:00:00Z"}
    before = len(google.traffic)
    response = client.get("/agenda", params=bounds)
    assert response.status_code == 200, response.text
    items = response.json()["items"]
    assert len(items) == 1
    projected = items[0]
    assert projected["id"] == "gplan:" + occurrence["id"]
    assert projected["kind"] == "scheduled_session" and projected["is_virtual"]
    assert projected["task_id"] is None and projected["provider_backed"]
    assert projected["capture_occurrence_id"] == occurrence["id"]
    assert projected["start_time"] == projected["original_start"] == "2099-03-08T13:00:00Z"
    detail = client.get("/scheduled-sessions/" + projected["id"])
    assert detail.status_code == 200 and detail.json() == projected
    assert len(google.traffic) == before
    assert recurring(client)[0]["native_plan_id"] is None
    assert client.get("/sessions").json() == []
    assert client.get("/api/tasks?status=all").json() == []
    instance.update(etag="move", start={"dateTime": "2099-03-08T16:00:00Z"}, end={"dateTime": "2099-03-08T17:00:00Z"})
    client.post("/google-calendar/sync")
    moved = client.get("/agenda", params=bounds).json()["items"]
    assert len(moved) == 1 and moved[0]["id"] == projected["id"]
    assert moved[0]["start_time"] == moved[0]["original_start"] == "2099-03-08T16:00:00Z"
    saved = capture(client, recurring(client)[0])
    items = client.get("/agenda", params=bounds).json()["items"]
    assert len(items) == 1 and items[0]["id"] == saved["id"]
    assert not items[0]["is_virtual"]


def test_selected_plans_calendar_does_not_duplicate_timed_occurrence_in_imports(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    _, instance = repeating_events(client, google, source)
    google.events[source["calendar_id"]].append(
        {"id": "all-day", "summary": "All day", "start": {"date": "2099-03-08"}, "end": {"date": "2099-03-09"}}
    )
    team = next(item for item in client.get("/google-calendar/status").json()["calendars"] if item["name"] == "Team")
    google.events[team["calendar_id"]] = [instance.copy()]
    client.put("/google-calendar/selection", json={"source_ids": [source["id"], team["id"]]}).raise_for_status()
    client.post("/google-calendar/sync").raise_for_status()
    bounds = {"start": "2099-03-08T00:00:00Z", "end": "2099-03-10T00:00:00Z"}
    planning = client.get("/agenda", params=bounds).json()["items"]
    assert len(planning) == 1 and planning[0]["provider_backed"]
    imports = client.get("/google-calendar/events", params=bounds).json()["events"]
    assert {(item["source_id"], item["event_id"]) for item in imports} == {
        (source["id"], "all-day"),
        (team["id"], instance["id"]),
    }


def test_provider_projection_native_extension_requires_explicit_capture(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    repeating_events(client, google, source)
    client.post("/google-calendar/sync")
    item = recurring(client)[0]
    identity = "gplan:" + item["id"]
    before = len(google.traffic)
    response = client.post(
        "/scheduled-sessions/" + identity + "/extend",
        json={"operation_id": "do-not-capture", "end_time": "2099-03-08T15:00:00Z"},
    )
    assert response.status_code == 409, response.text
    assert response.json()["code"] == "google_occurrence_capture_required"
    assert len(google.traffic) == before
    assert recurring(client)[0]["native_plan_id"] is None
    response = client.post(
        "/google-calendar/recurring-plans/" + item["id"] + "/capture-preview",
        json={"native_occurrence_id": identity, "expected_projection_revision": "not-a-native-projection"},
    )
    assert response.status_code == 409, response.text
    assert recurring(client)[0]["native_plan_id"] is None
