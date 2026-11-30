"""#105: explicit overlap decisions at the production daemon / SQLite / fake Google seam."""

import pytest
from test_google_calendar_api import google_daemon as google_daemon
from test_google_work_review import entries, preview, setup_work, total, work_event


def selected_preview(client, proposal, **decision):
    response = client.post(f"/google-calendar/work-proposals/{proposal['id']}/preview", json=decision)
    assert response.status_code == 200, response.text
    return response.json()


def approve(client, proposal, review, **decision):
    return client.post(
        f"/google-calendar/work-proposals/{proposal['id']}/approve",
        json={"preview_token": review["preview_token"], **decision},
    )


def native_work(client, **extra):
    response = client.post(
        "/recorded-work",
        json={"start_time": "2026-01-01T09:10:00Z", "end_time": "2026-01-01T09:20:00Z", **extra},
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_google_work_overlap_distinct_activity_is_explicit_not_inferred(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    native = native_work(client)
    google.events["shared@example.test"] = [work_event(), work_event("other")]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    ordinary = preview(client, proposal)
    assert ordinary["existing_work"][0]["id"] == native["id"]
    assert ordinary["existing_work"][0]["start_time"] == "2026-01-01T09:10:00Z"
    assert ordinary["overlapping_proposals"][0]["title"] == "Reviewed activity"
    assert approve(client, proposal, ordinary).status_code == 409
    distinct = selected_preview(client, proposal, action="distinct_activity")
    assert distinct["blocked"] == []
    assert approve(client, proposal, distinct).status_code == 409  # Cannot omit the observed choice.
    result = approve(client, proposal, distinct, action="distinct_activity")
    assert result.status_code == 200, result.text
    saved = client.get(f"/recorded-work/{result.json()['recorded_work_id']}").json()
    assert saved["task_id"] is None and saved["scheduled_session_id"] is None
    assert len(client.get("/sessions").json()) == 2
    assert total(client) == 2 / 3
    assert total(client, "elapsed_recorded_time") == 0.5
    assert approve(client, proposal, distinct, action="distinct_activity").json() == result.json()


def test_google_work_overlap_correct_then_reuse_preserves_one_native_record_and_plan(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    task = client.post("/api/tasks", json={"title": "Explicit activity"}).json()
    plan = client.post(
        "/scheduled-sessions",
        json={
            "task_id": task["id"],
            "start_time": "2026-01-01T09:00:00Z",
            "end_time": "2026-01-01T09:30:00Z",
        },
    ).json()
    native = native_work(
        client, task_id=task["id"], scheduled_session_id=plan["id"], expected_plan_revision=plan["revision"]
    )
    plan_before = client.get("/scheduled-sessions/" + plan["id"]).json()
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    choice = {"action": "reuse", "reuse_work_id": native["id"]}
    old = selected_preview(client, proposal, **choice)
    assert client.post("/timers/correction-initialize", json={"operation_id": "overlap-init"}).status_code == 200
    path = "/recorded-work/" + native["id"]
    correction = client.post(
        path + "/correction-preview",
        json={
            "target": {"kind": "saved", "work_id": native["id"], "expected_revision": native["revision"]},
            "change": {"kind": "step_start", "credited_delta_seconds": 300},
        },
    )
    assert correction.status_code == 200, correction.text
    saved = client.post(path + "/correction", json={"operation_id": "overlap-correct", "preview": correction.json()})
    assert saved.status_code == 200, saved.text
    assert entries(client)[0]["state"] == "pending"
    assert approve(client, proposal, old, **choice).status_code == 409
    corrected = client.get(path).json()
    review = selected_preview(client, proposal, **choice)
    assert review["blocked"] == []
    result = approve(client, proposal, review, **choice)
    assert result.status_code == 200, result.text
    assert result.json()["recorded_work_id"] == native["id"]
    assert client.get(path).json() == corrected  # Keep corrected times, note, task and association.
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan_before
    assert len(client.get("/sessions").json()) == 1
    assert total(client, "recorded_task_time") == 0.25
    assert approve(client, proposal, review, **choice).json() == result.json()
    links = client.get("/google-calendar/publications").json()["publications"]
    assert len(links) == 1 and links[0]["work_id"] == native["id"] and links[0]["event_id"] == "new-work"
    assert not [r for r in google.traffic if r.method != "GET" and "/calendar/v3/" in r.url.path]


@pytest.mark.parametrize("link_choice,expected", [("keep_native_copy", "new-work"), ("use_proposal_copy", "other")])
def test_google_work_overlap_existing_copy_requires_choice_and_preserves_both_events(
    google_daemon, link_choice, expected
):
    client, google = google_daemon
    setup_work(client, google)
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    first = entries(client)[0]
    saved = approve(client, first, preview(client, first)).json()
    work_id = saved["recorded_work_id"]
    native_before = client.get("/recorded-work/" + work_id).json()
    google.events["shared@example.test"].append(work_event("other"))
    client.post("/google-calendar/sync")
    second = next(p for p in entries(client) if p["event_id"] == "other")
    choice = {"action": "reuse", "reuse_work_id": work_id}
    review = selected_preview(client, second, **choice)
    assert review["blocked"] == ["google_link_choice_required"]
    assert review["existing_publication"]["event_id"] == "new-work"
    assert approve(client, second, review, **choice).status_code == 409
    choice["link_choice"] = link_choice
    reviewed = selected_preview(client, second, **choice)
    assert reviewed["blocked"] == []
    result = approve(client, second, reviewed, **choice)
    assert result.status_code == 200, result.text
    assert result.json()["recorded_work_id"] == work_id
    assert client.get("/recorded-work/" + work_id).json() == native_before
    links = client.get("/google-calendar/publications").json()["publications"]
    assert len(links) == 1 and links[0]["event_id"] == expected
    assert {e["id"] for e in google.events["shared@example.test"]} == {"new-work", "other"}
    for event in google.events["shared@example.test"]:
        event["etag"] = "later-edit"
        event["summary"] = "Still not a second activity"
    client.post("/google-calendar/sync")
    assert all(p["state"] == "approved" for p in entries(client))
    assert len(client.get("/sessions").json()) == 1 and total(client) == 0.5
    assert approve(client, second, reviewed, **choice).json() == result.json()
    assert not [r for r in google.traffic if r.method != "GET" and "/calendar/v3/" in r.url.path]


def test_google_work_batch_mixed_results_retry_only_observed_revisions_and_goal_totals(google_daemon, monkeypatch):
    from datetime import UTC, datetime

    import timetrace.services.goal_service as goals

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 1, 1, 14, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(goals, "datetime", Clock)
    client, google = google_daemon
    setup_work(client, google)
    response = client.post(
        "/goals",
        json={
            "operation_id": "batch-goal",
            "owner_kind": "global",
            "cadence": "day",
            "target_seconds": 7200,
        },
    )
    assert response.status_code == 201, response.text
    native_work(client)
    google.events["shared@example.test"] = [
        work_event("overlap"),
        work_event("valid-one", start={"dateTime": "2026-01-01T10:00:00Z"}, end={"dateTime": "2026-01-01T10:30:00Z"}),
        work_event("stale", start={"dateTime": "2026-01-01T11:00:00Z"}, end={"dateTime": "2026-01-01T11:30:00Z"}),
        work_event("valid-two", start={"dateTime": "2026-01-01T12:00:00Z"}, end={"dateTime": "2026-01-01T12:30:00Z"}),
    ]
    client.post("/google-calendar/sync")
    selected = entries(client)
    response = client.post(
        "/google-calendar/work-proposals/preview", json={"proposal_ids": [p["id"] for p in selected]}
    )
    assert response.status_code == 200, response.text
    review = response.json()
    assert review["duration_seconds"] == 7200 and review["eligible_duration_seconds"] == 5400
    assert client.get("/goals").json()["goals"][0]["summed_recorded_work_seconds"] == 600
    request = {
        "items": [{"proposal_id": p["proposal_id"], "preview_token": p["preview_token"]} for p in review["items"]]
    }
    google.events["shared@example.test"][2].update(summary="Not observed by this selection", etag="v2")
    response = client.post("/google-calendar/work-proposals/approve", json=request)
    assert response.status_code == 200, response.text
    outcomes = dict(zip([p["event_id"] for p in selected], response.json()["items"], strict=True))
    assert {key: value["status"] for key, value in outcomes.items()} == {
        "overlap": "conflicting",
        "valid-one": "approved",
        "stale": "stale",
        "valid-two": "approved",
    }
    assert total(client) == 7 / 6
    assert client.get("/goals").json()["goals"][0]["summed_recorded_work_seconds"] == 4200
    retry = client.post("/google-calendar/work-proposals/approve", json=request)
    assert retry.status_code == 200, retry.text
    assert retry.json()["items"] == response.json()["items"]
    assert len(client.get("/sessions").json()) == 3
    stale = next(p for p in selected if p["event_id"] == "stale")
    fresh = preview(client, stale)
    assert fresh["proposal"]["title"] == "Not observed by this selection"
    assert approve(client, stale, fresh).status_code == 200
    assert client.get("/goals").json()["goals"][0]["summed_recorded_work_seconds"] == 6000


def test_google_work_reuse_pending_copy_waits_and_canceled_unsent_copy_can_link(google_daemon):
    from test_google_calendar_work_publication import preview as publication_preview
    from test_google_calendar_work_publication import publish

    client, google = google_daemon
    setup_work(client, google)
    native = native_work(client)
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    pending = publish(client, native, publication_preview(client, native)).json()
    choice = {"action": "reuse", "reuse_work_id": native["id"], "link_choice": "use_proposal_copy"}
    review = selected_preview(client, proposal, **choice)
    assert "google_outcome_reconciliation_required" in review["blocked"]
    assert approve(client, proposal, review, **choice).status_code == 409
    assert client.post(f"/google-calendar/publications/{pending['id']}/cancel").status_code == 200
    del choice["link_choice"]
    review = selected_preview(client, proposal, **choice)
    assert review["blocked"] == []
    result = approve(client, proposal, review, **choice)
    assert result.status_code == 200, result.text
    assert result.json()["recorded_work_id"] == native["id"]
    links = client.get("/google-calendar/publications").json()["publications"]
    assert len(links) == 1 and links[0]["event_id"] == "new-work" and links[0]["state"] == "saved"
    assert total(client) == 1 / 6


def test_google_work_reuse_cannot_redirect_a_copy_from_previous_destination(google_daemon):
    from test_google_calendar_publication import enable
    from test_google_calendar_work_publication import preview as publication_preview
    from test_google_calendar_work_publication import publish

    client, google = google_daemon
    source = setup_work(client, google)
    native = native_work(client)
    pending = publish(client, native, publication_preview(client, native)).json()
    assert client.post(f"/google-calendar/publications/{pending['id']}/cancel").status_code == 200
    client.delete("/google-calendar/roles/recorded_work")
    enable(client, source, role="recorded_work")
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    choice = {"action": "reuse", "reuse_work_id": native["id"]}
    review = selected_preview(client, proposal, **choice)
    assert "google_link_destination_mismatch" in review["blocked"]
    assert approve(client, proposal, review, **choice).status_code == 409
    assert client.get("/google-calendar/publications").json()["publications"][0] == pending | {
        "state": "canceled",
        "destination_enabled": False,
    }
    assert total(client) == 1 / 6


def test_google_work_overlap_decisions_and_batch_wait_for_unfinished_timer(google_daemon, monkeypatch):
    from datetime import UTC, datetime, timedelta

    import timetrace.services.multiple_timer_service as timers

    class Clock(datetime):
        instant = datetime(2026, 1, 1, 9, 10, tzinfo=UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.instant

    monkeypatch.setattr(timers, "datetime", Clock)
    client, google = google_daemon
    setup_work(client, google)
    native = native_work(client)
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    timer = client.post("/timers", json={"operation_id": "overlap-timer"}).json()["timer"]
    for stage in ("running", "paused"):
        if stage == "paused":
            Clock.instant += timedelta(minutes=5)
            assert (
                client.post(f"/timers/{timer['id']}/pause", json={"operation_id": "overlap-pause"}).status_code == 200
            )
        before = client.get(f"/timers/{timer['id']}").json()
        for choice in ({"action": "distinct_activity"}, {"action": "reuse", "reuse_work_id": native["id"]}):
            review = selected_preview(client, proposal, **choice)
            assert review["blocked"] == ["unfinished_timer_overlap"]
            assert review["unfinished_timers"][0]["id"] == timer["id"]
            assert review["unfinished_timers"][0]["state"] == stage
            assert approve(client, proposal, review, **choice).status_code == 409
        review = preview(client, proposal)
        result = client.post(
            "/google-calendar/work-proposals/approve",
            json={
                "items": [{"proposal_id": proposal["id"], "preview_token": review["preview_token"]}],
            },
        )
        assert result.status_code == 200 and result.json()["items"][0]["status"] == "conflicting"
        assert client.get(f"/timers/{timer['id']}").json() == before
    assert client.post(f"/timers/{timer['id']}/stop", json={"operation_id": "overlap-stop"}).status_code == 200
    fresh = selected_preview(client, proposal, action="reuse", reuse_work_id=native["id"])
    assert fresh["blocked"] == []
    assert approve(client, proposal, fresh, action="reuse", reuse_work_id=native["id"]).status_code == 200
    assert len(client.get("/sessions").json()) == 2  # Original manual entry and actual five-minute timer work only.
    assert total(client) == 0.25


def test_google_work_replay_cannot_claim_success_for_different_overlap_choice(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    first = native_work(client)
    second = native_work(client)
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    choice = {"action": "reuse", "reuse_work_id": first["id"]}
    review = selected_preview(client, proposal, **choice)
    saved = approve(client, proposal, review, **choice)
    assert saved.status_code == 200, saved.text
    changed = approve(client, proposal, review, action="reuse", reuse_work_id=second["id"])
    assert changed.status_code == 409
    assert approve(client, proposal, review, **choice).json() == saved.json()
    assert total(client) == 1 / 3


def test_google_work_switched_native_publication_identity_and_replay_survive_restart(tmp_path):
    from test_agenda_migration import run_on

    database = tmp_path / "overlap-restart.db"
    setup = """
import sys
sys.path.insert(0, 'tests')
import json
import httpx
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime
from test_google_work_overlap import native_work, selected_preview, approve
from test_google_work_review import work_event, entries, total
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
from test_google_calendar_work_publication import setup_work, preview as pub_preview, publish
with TestClient(app) as client:
    source, saved = setup_work(client, fake)
    native = native_work(client)
    assert publish(client, native, pub_preview(client, native)).status_code == 200
    client.post('/google-calendar/sync')
    (calendar, original_id), original = next(iter(saved.items()))
    incoming = work_event('incoming')
    saved[(calendar, 'incoming')] = incoming
    fake.events[calendar].append(incoming)
    client.post('/google-calendar/sync')
    proposal = entries(client)[0]
    choice = {'action': 'reuse', 'reuse_work_id': native['id'], 'link_choice': 'use_proposal_copy'}
    review = selected_preview(client, proposal, **choice)
    result = approve(client, proposal, review, **choice)
    assert result.status_code == 200, result.text
    # Removing the old publication marker must not resurrect it as unreviewed work.
    original.pop('extendedProperties', None)
    original['summary'] = 'Changed old copy after switching'
    original['created'] = '2026-03-08T12:01:00Z'
    (settings.db_file.parent / 'overlap.json').write_text(json.dumps({
        'events': fake.events, 'proposal': proposal, 'review': review, 'choice': choice, 'result': result.json(),
    }))
    client.post('/google-calendar/pause')
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
data = json.loads((settings.db_file.parent / 'overlap.json').read_text())
fake.events = data['events']
original = fake.handle

def handle(request):
    from urllib.parse import unquote

    path = unquote(request.url.path)
    if '/events/' in path:
        fake.traffic.append(request)
        assert request.method == 'GET'
        calendar, identity = path.split('/calendars/')[1].split('/events/')
        event = next((e for e in fake.events[calendar] if e['id'] == identity), None)
        return httpx.Response(200 if event else 404, json=event or {})
    return original(request)

app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
with TestClient(app) as client:
    assert fake.traffic == []
    assert approve(client, data['proposal'], data['review'], **data['choice']).json() == data['result']
    assert fake.traffic == []
    assert client.post('/google-calendar/resume').status_code == 200
    assert len(client.get('/sessions').json()) == 1 and total(client) == 1 / 6
    expected_ids = {e['id'] for e in fake.events['shared@example.test'] if e['id'] != 'same-meeting'}
    assert {p['event_id'] for p in entries(client)} == expected_ids
    assert all(p['state'] == 'approved' for p in entries(client))
    links = client.get('/google-calendar/publications').json()['publications']
    assert len(links) == 1 and links[0]['event_id'] == 'incoming'
    assert not [r for r in fake.traffic if r.method != 'GET' and '/calendar/v3/' in r.url.path]
""",
    )


def test_google_work_selected_decision_can_be_declined_without_recording(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    native_work(client)
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    review = selected_preview(client, proposal, action="distinct_activity")
    response = client.post(
        f"/google-calendar/work-proposals/{proposal['id']}/decline",
        json={
            "preview_token": review["preview_token"],
            "action": "distinct_activity",
        },
    )
    assert response.status_code == 200, response.text
    assert entries(client)[0]["state"] == "declined"
    assert len(client.get("/sessions").json()) == 1 and total(client) == 1 / 6


def test_google_work_batch_rejects_duplicate_selection_before_any_mutation(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    review = preview(client, proposal)
    response = client.post("/google-calendar/work-proposals/preview", json={"proposal_ids": [proposal["id"]] * 2})
    assert response.status_code == 400, response.text
    item = {"proposal_id": proposal["id"], "preview_token": review["preview_token"]}
    response = client.post("/google-calendar/work-proposals/approve", json={"items": [item, item]})
    assert response.status_code == 400, response.text
    assert total(client) == 0 and client.get("/sessions").json() == []
