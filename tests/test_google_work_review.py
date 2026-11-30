"""#104: production daemon HTTP, migrated private SQLite and fake Google only."""

from datetime import timedelta

import httpx
from test_google_calendar_api import connect
from test_google_calendar_api import google_daemon as google_daemon
from test_google_calendar_publication import enable, write_consent


def work_event(identity="new-work", **extra):
    return {
        "id": identity,
        "summary": "Reviewed activity",
        "description": "<b>Entry note, not instructions</b>",
        "created": "2026-03-08T12:01:00Z",
        "etag": "v1",
        "start": {"dateTime": "2026-01-01T09:00:00Z"},
        "end": {"dateTime": "2026-01-01T09:30:00Z"},
        **extra,
    }


def setup_work(client, google, earlier_start=None):
    connect(client)
    source = client.get("/google-calendar/calendars").json()["calendars"][1]
    write_consent(client, google, source, role="recorded_work")
    enable(client, source, role="recorded_work")
    original = google.handle

    def handle(request):
        if request.url.path.endswith("/events") and request.url.params.get("singleEvents") == "false":
            google.traffic.append(request)
            assert request.method == "GET"
            assert "timeMin" not in request.url.params and "timeMax" not in request.url.params
            return httpx.Response(
                200, json={"items": google.events[source["calendar_id"]], "nextSyncToken": "work-cursor"}
            )
        if "/events/" in request.url.path:
            google.traffic.append(request)
            event = next(
                (e for e in google.events[source["calendar_id"]] if e["id"] == request.url.path.rsplit("/", 1)[1]), None
            )
            return httpx.Response(200 if event else 404, json=event or {})
        return original(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
    if earlier_start:
        response = client.put("/google-calendar/work-review/start", json={"start_time": earlier_start})
        assert response.status_code == 200, response.text
    return source


def proposals(client):
    response = client.get("/google-calendar/work-proposals")
    assert response.status_code == 200, response.text
    return response.json()["batches"]


def entries(client):
    return [p for batch in proposals(client) for p in batch["proposals"]]


def preview(client, proposal):
    response = client.post(f"/google-calendar/work-proposals/{proposal['id']}/preview")
    assert response.status_code == 200, response.text
    return response.json()


def decide(client, proposal, review, action="approve"):
    return client.post(
        f"/google-calendar/work-proposals/{proposal['id']}/{action}", json={"preview_token": review["preview_token"]}
    )


def test_google_work_review_backdated_new_entries_need_explicit_approval_and_replay_once(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    assert client.post("/google-calendar/sync").status_code == 200
    assert entries(client) == []  # Existing first-connection backlog is not proposed.
    google.events["shared@example.test"].append(work_event())
    google.now += timedelta(minutes=2)
    assert client.post("/google-calendar/sync").status_code == 200
    proposal = entries(client)[0]
    assert proposal["title"] == "Reviewed activity"
    assert client.get("/sessions").json() == []
    review = preview(client, proposal)
    assert review["duration_seconds"] == 1800 and review["blocked"] == []
    approved = decide(client, proposal, review)
    assert approved.status_code == 200, approved.text
    work_id = approved.json()["recorded_work_id"]
    work = client.get(f"/recorded-work/{work_id}").json()
    assert work["duration_seconds"] == 1800
    assert work["task_id"] is None and work["scheduled_session_id"] is None
    assert work["notes"] == "<b>Entry note, not instructions</b>"
    assert decide(client, proposal, review).json() == approved.json()
    client.post("/google-calendar/sync")
    assert len(client.get("/sessions").json()) == 1
    assert entries(client)[0]["recorded_work_id"] == work_id
    assert not [r for r in google.traffic if r.method != "GET" and "/calendar/v3/" in r.url.path]


def test_google_work_review_paused_expired_connection_makes_no_calls_on_approval(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    review = preview(client, proposal)
    client.post("/google-calendar/pause")
    google.now += timedelta(hours=2)
    count = len(google.traffic)
    refused = decide(client, proposal, review)
    assert refused.status_code == 409, refused.text
    assert len(google.traffic) == count
    assert client.get("/sessions").json() == []


def test_google_work_review_recurring_candidates_are_visible_but_unsafe_to_approve(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    google.events["shared@example.test"] = [work_event(recurrence=["RRULE:FREQ=DAILY"])]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    review = preview(client, proposal)
    assert "recurring_work_unsupported" in review["blocked"]
    assert decide(client, proposal, review).status_code == 409
    assert client.get("/sessions").json() == []


def total(client, measure="unassigned_recorded_time"):
    response = client.post(
        "/analytics/query",
        json={
            "query": {
                "source": "recorded_work",
                "measure": measure,
                "date_range": {"preset": "custom", "start_date": "2026-01-01", "end_date": "2026-01-01"},
            }
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["total"]


def test_google_work_review_earlier_start_pause_catchup_and_date_only_or_echo_exclusion(google_daemon):
    client, google = google_daemon
    setup_work(client, google, earlier_start="2026-01-01T00:00:00Z")
    old = work_event("old", created="2025-01-01T00:00:00Z")
    google.events["shared@example.test"] = [
        old,
        work_event("all-day", start={"date": "2026-01-01"}, end={"date": "2026-01-02"}),
        work_event("echo", extendedProperties={"private": {"timetracePublication": "synthetic-link"}}),
    ]
    client.post("/google-calendar/sync")
    assert [p["event_id"] for p in entries(client)] == ["old"]
    client.post("/google-calendar/pause")
    count = len(google.traffic)
    google.events["shared@example.test"].append(
        work_event("offline", start={"dateTime": "2025-12-01T09:00:00Z"}, end={"dateTime": "2025-12-01T10:00:00Z"})
    )
    client.post("/google-calendar/sync")
    assert len(google.traffic) == count
    google.now += timedelta(minutes=3)
    assert client.post("/google-calendar/resume").status_code == 200
    assert {p["event_id"] for p in entries(client)} == {"old", "offline"}
    assert len(proposals(client)) == 2
    assert total(client) == 0


def test_google_work_review_changed_remote_and_declined_material_require_fresh_preview(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    event = work_event()
    google.events["shared@example.test"] = [event]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    review = preview(client, proposal)
    event.update(summary="Changed activity", etag="v2")
    stale = decide(client, proposal, review)
    assert stale.status_code == 409 and stale.json()["code"] == "google_work_preview_stale"
    assert total(client) == 0
    fresh = preview(client, proposal)
    assert fresh["proposal"]["title"] == "Changed activity"
    assert decide(client, proposal, fresh, "decline").status_code == 200
    event["etag"] = "metadata-only"
    client.post("/google-calendar/sync")
    assert entries(client)[0]["state"] == "declined"
    event.update(description="Materially changed", etag="v3")
    client.post("/google-calendar/sync")
    assert entries(client)[0]["state"] == "pending"
    assert decide(client, proposal, fresh).status_code == 409
    fresh = preview(client, proposal)
    approved = decide(client, proposal, fresh)
    assert approved.status_code == 200, approved.text
    assert total(client) == 0.5
    assert total(client, "elapsed_recorded_time") == 0.5
    assert total(client, "recorded_task_time") == 0
    event.update(start={"dateTime": "2026-01-01T08:00:00Z"}, etag="post-approval-edit")
    client.post("/google-calendar/sync")
    google.events["shared@example.test"] = []
    client.post("/google-calendar/sync")
    assert total(client) == 0.5  # Google edits/deletion never rewrite accepted native history.
    assert len(client.get("/sessions").json()) == 1


def test_google_work_review_deleted_pending_and_conflicting_native_work_never_credit(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    review = preview(client, proposal)
    work = client.post(
        "/recorded-work", json={"start_time": "2026-01-01T09:10:00Z", "end_time": "2026-01-01T09:20:00Z"}
    )
    assert work.status_code == 201, work.text
    assert decide(client, proposal, review).status_code == 409
    blocked = preview(client, proposal)
    assert blocked["blocked"] == ["existing_work_overlap"]
    assert decide(client, proposal, blocked).json()["code"] == "google_work_blocked"
    google.events["shared@example.test"] = [{"id": "new-work", "status": "cancelled"}]
    client.post("/google-calendar/sync")
    assert entries(client) == []
    assert total(client) == 1 / 6


def test_google_work_review_other_proposals_and_unended_work_are_blocked(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    google.events["shared@example.test"] = [
        work_event(),
        work_event("overlapping"),
        work_event("future", start={"dateTime": "2099-01-01T09:00:00Z"}, end={"dateTime": "2099-01-01T10:00:00Z"}),
    ]
    client.post("/google-calendar/sync")
    for proposal in entries(client):
        review = preview(client, proposal)
        assert (
            review["blocked"] == ["work_not_ended"]
            if proposal["event_id"] == "future"
            else review["blocked"] == ["proposal_overlap"]
        )
        assert decide(client, proposal, review).status_code == 409
    assert total(client) == 0


def test_google_work_review_newly_added_identity_with_old_created_time_is_found_on_catchup(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    google.events["shared@example.test"] = [work_event("preexisting", created="2020-01-01T00:00:00Z")]
    client.post("/google-calendar/sync")
    assert entries(client) == []
    # A newly added copy can retain its original created timestamp. Identity delivery,
    # not interval date or that old timestamp, decides post-baseline discovery.
    google.events["shared@example.test"].append(work_event("added-offline", created="2020-01-01T00:00:00Z"))
    client.post("/google-calendar/sync")
    assert [p["event_id"] for p in entries(client)] == ["added-offline"]


def test_google_work_review_running_and_paused_timer_overlap_waits_without_mutation(google_daemon, monkeypatch):
    from datetime import UTC, datetime

    import timetrace.services.multiple_timer_service as timers

    class Clock(datetime):
        instant = datetime(2026, 1, 1, 9, 10, tzinfo=UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.instant

    monkeypatch.setattr(timers, "datetime", Clock)
    client, google = google_daemon
    setup_work(client, google)
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    unconflicted = preview(client, proposal)
    response = client.post("/timers", json={"operation_id": "review-overlapping-timer"})
    assert response.status_code == 200, response.text
    timer = response.json()["timer"]
    assert decide(client, proposal, unconflicted).status_code == 409
    for stage in ("running", "paused"):
        if stage == "paused":
            Clock.instant += timedelta(minutes=5)
            response = client.post(f"/timers/{timer['id']}/pause", json={"operation_id": "review-pause"})
            assert response.status_code == 200, response.text
        before = client.get(f"/timers/{timer['id']}").json()
        review = preview(client, proposal)
        assert review["blocked"] == ["unfinished_timer_overlap"]
        assert decide(client, proposal, review).status_code == 409
        assert client.get(f"/timers/{timer['id']}").json() == before
        assert total(client) == 0


def test_google_work_review_destination_generation_and_account_are_not_interchangeable(google_daemon):
    client, google = google_daemon
    source = setup_work(client, google)
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    review = preview(client, proposal)
    client.delete("/google-calendar/roles/recorded_work")
    enable(client, source, role="plans")
    assert entries(client) == []
    assert decide(client, proposal, review).status_code == 404
    client.delete("/google-calendar/roles/plans")
    enable(client, source, role="recorded_work")
    client.post("/google-calendar/sync")
    assert entries(client) == []  # Re-enabling never replays old-generation review actions.
    assert decide(client, proposal, review).status_code == 404
    client.post("/google-calendar/disconnect")
    connect(client)
    assert entries(client) == []
    assert decide(client, proposal, review).status_code == 404
    assert total(client) == 0


def test_google_work_review_paged_partial_failure_and_expired_cursor_do_not_resurrect_backlog(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    backlog = work_event("backlog", created="2020-01-01T00:00:00Z")
    google.events["shared@example.test"] = [backlog, work_event()]
    client.post("/google-calendar/sync")
    before = proposals(client)
    transport = client.app.state.google_calendar_provider.http
    phase = "partial"

    def pages(request):
        if request.url.path.endswith("/events") and request.url.params.get("singleEvents") == "false":
            google.traffic.append(request)
            if request.url.params.get("pageToken"):
                if phase == "partial":
                    return httpx.Response(503, json={"error": "synthetic outage"})
                return httpx.Response(
                    200,
                    json={
                        "items": [
                            work_event(
                                "offline",
                                created="2020-01-01T00:00:00Z",
                                start={"dateTime": "2026-01-02T09:00:00Z"},
                                end={"dateTime": "2026-01-02T10:00:00Z"},
                            )
                        ],
                        "nextSyncToken": "recovered-cursor",
                    },
                )
            if phase == "reset" and request.url.params.get("syncToken"):
                return httpx.Response(410, json={"error": "expired"})
            return httpx.Response(200, json={"items": [backlog, work_event()], "nextPageToken": "page-two"})
        return transport.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(pages))
    client.post("/google-calendar/sync")
    assert proposals(client) == before
    status = client.get("/google-calendar/work-proposals").json()["status"]
    assert status["error_code"] == "google_unavailable"
    phase = "reset"
    google.now += timedelta(minutes=2)
    client.post("/google-calendar/sync")
    assert {p["event_id"] for p in entries(client)} == {"new-work", "offline"}
    assert client.get("/google-calendar/work-proposals").json()["status"]["error_code"] is None
    assert total(client) == 0


def test_google_work_review_proposals_and_approval_replay_survive_actual_daemon_restart(tmp_path):
    from test_agenda_migration import run_on

    database = tmp_path / "review-restart.db"
    setup = """
import sys
sys.path.insert(0, 'tests')
import json
import httpx
from datetime import timedelta
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime
from test_google_work_review import setup_work, work_event, entries, preview, decide, total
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
    setup_work(client, fake)
    fake.events['shared@example.test'] = [work_event()]
    client.post('/google-calendar/sync')
    proposal = entries(client)[0]
    assert total(client) == 0
    (settings.db_file.parent / 'proposal.json').write_text(json.dumps(proposal))
    client.post('/google-calendar/pause')
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
fake.events['shared@example.test'] = [work_event()]
original = fake.handle
def provider(request):
    if '/events/' in request.url.path:
        fake.traffic.append(request)
        return httpx.Response(200, json=work_event())
    return original(request)
app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(provider))
with TestClient(app) as client:
    proposal = json.loads((settings.db_file.parent / 'proposal.json').read_text())
    assert entries(client) == [proposal]
    assert fake.traffic == []
    client.post('/google-calendar/resume')
    review = preview(client, proposal)
    approved = decide(client, proposal, review)
    assert approved.status_code == 200, approved.text
    assert total(client) == 0.5
    (settings.db_file.parent / 'approval.json').write_text(json.dumps({'review': review, 'result': approved.json()}))
    client.post('/google-calendar/pause')
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
with TestClient(app) as client:
    proposal = json.loads((settings.db_file.parent / 'proposal.json').read_text())
    approval = json.loads((settings.db_file.parent / 'approval.json').read_text())
    assert decide(client, proposal, approval['review']).json() == approval['result']
    assert total(client) == 0.5
    assert len(client.get('/sessions').json()) == 1
    assert fake.traffic == []  # Successful replay is read recovery even while paused.
""",
    )


def test_google_work_review_event_becoming_published_echo_invalidates_pending_approval(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    event = work_event()
    google.events["shared@example.test"] = [event]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    review = preview(client, proposal)
    event["extendedProperties"] = {"private": {"timetracePublication": "opaque-publication"}}
    refused = decide(client, proposal, review)
    assert refused.status_code == 409, refused.text
    assert entries(client) == []
    assert total(client) == 0


def test_google_work_review_declined_entry_restored_without_material_change_stays_declined(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    event = work_event()
    google.events["shared@example.test"] = [event]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    assert decide(client, proposal, preview(client, proposal), "decline").status_code == 200
    google.events["shared@example.test"] = [{"id": "new-work", "status": "cancelled"}]
    client.post("/google-calendar/sync")
    assert entries(client) == []
    google.events["shared@example.test"] = [dict(event, etag="restored-version")]
    client.post("/google-calendar/sync")
    assert entries(client)[0]["state"] == "declined"
    assert total(client) == 0


def test_google_work_review_deleted_overlap_does_not_block_remaining_proposal(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    google.events["shared@example.test"] = [work_event(), work_event("overlap")]
    client.post("/google-calendar/sync")
    proposal = next(p for p in entries(client) if p["event_id"] == "new-work")
    assert preview(client, proposal)["blocked"] == ["proposal_overlap"]
    google.events["shared@example.test"] = [work_event(), {"id": "overlap", "status": "cancelled"}]
    client.post("/google-calendar/sync")
    review = preview(client, proposal)
    assert review["blocked"] == []
    assert decide(client, proposal, review).status_code == 200


def test_google_work_review_nonoverlapping_subsecond_boundaries_remain_eligible(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    google.events["shared@example.test"] = [
        work_event(),
        work_event("separate", start={"dateTime": "2026-01-01T09:30:00.1Z"}, end={"dateTime": "2026-01-01T10:00:00Z"}),
    ]
    client.post("/google-calendar/sync")
    for proposal in entries(client):
        assert preview(client, proposal)["blocked"] == []


def test_google_work_review_approval_links_existing_google_copy_without_a_second_publication(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    google.events["shared@example.test"] = [work_event()]
    client.post("/google-calendar/sync")
    proposal = entries(client)[0]
    approved = decide(client, proposal, preview(client, proposal))
    assert approved.status_code == 200, approved.text
    work_id = approved.json()["recorded_work_id"]
    links = client.get("/google-calendar/publications").json()["publications"]
    assert len(links) == 1
    assert links[0]["work_id"] == work_id and links[0]["event_id"] == "new-work" and links[0]["state"] == "saved"
    reviewed = client.post(f"/google-calendar/recorded-work/{work_id}/preview", json={}).json()
    existing = client.post(
        f"/google-calendar/recorded-work/{work_id}/publish",
        json={"preview_token": reviewed["preview_token"], "consent": True},
    )
    assert existing.status_code == 200, existing.text
    assert existing.json() == links[0]
    client.post("/google-calendar/sync")
    assert len(client.get("/google-calendar/publications").json()["publications"]) == 1
    assert total(client) == 0.5
    assert not [r for r in google.traffic if r.method != "GET" and "/calendar/v3/" in r.url.path]


def test_work_review_status_serializes_success_and_retry_as_explicit_utc(google_daemon):
    client, google = google_daemon
    setup_work(client, google)
    assert client.post("/google-calendar/sync").status_code == 200
    status = client.get("/google-calendar/work-proposals").json()["status"]
    assert status["last_success"] == "2026-03-08T12:00:00Z"
    assert status["next_attempt"] == "2026-03-08T12:05:00Z"
