"""Local recurring scopes through production daemon HTTP and fake Google, never provider writes."""

from copy import deepcopy

import pytest
from test_google_calendar_api import google_daemon as google_daemon
from test_google_calendar_plan_sync import setup_plans
from test_google_calendar_recurrence import capture, recurring, repeating_events
from test_stop_review_67 import clock as clock


def series(client, google, source):
    master, first = repeating_events(client, google, source)
    items = [first]
    for day in (9, 10):
        item = deepcopy(first)
        item.update(
            id=f"series_209903{day:02}T130000Z",
            originalStartTime={"dateTime": f"2099-03-{day:02}T13:00:00Z"},
            start={"dateTime": f"2099-03-{day:02}T13:00:00Z"},
            end={"dateTime": f"2099-03-{day:02}T14:00:00Z"},
        )
        items.append(item)
    google.events[source["calendar_id"]] = [master, *items]
    assert client.post("/google-calendar/sync").status_code == 200
    return items


def scope_request(plan, scope, **changes):
    return {
        "scope": scope,
        "propagation": "local_only",
        "edit": {
            "start_time": plan["start_time"],
            "end_time": plan["end_time"],
            "expected_revision": plan["revision"],
            **changes,
        },
    }


def edit_scope(client, item, plan, scope, **changes):
    path = "/google-calendar/recurring-plans/" + item["id"] + "/edit"
    payload = scope_request(plan, scope, **changes)
    preview = client.post(path + "-preview", json=payload)
    assert preview.status_code == 200, preview.text
    result = client.post(path, json={**payload, "consent_token": preview.json()["consent_token"], "consent": True})
    assert result.status_code == 200, result.text
    return result.json()


@pytest.mark.parametrize(
    "scope,expected", [("following", ["Google plan", "Private", "Private"]), ("all", ["Private", "Private", "Private"])]
)
def test_local_scope_uses_original_provider_cutoff_and_preserves_captured_originals(google_daemon, scope, expected):
    client, google = google_daemon
    source = setup_plans(client, google)
    instances = series(client, google, source)
    # Display order disagrees with anchor order in both directions.
    instances[0].update(start={"dateTime": "2099-03-11T13:00:00Z"}, end={"dateTime": "2099-03-11T14:00:00Z"})
    instances[1].update(start={"dateTime": "2099-03-08T15:00:00Z"}, end={"dateTime": "2099-03-08T16:00:00Z"})
    client.post("/google-calendar/sync")
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    selected = capture(client, items[1])
    third = capture(client, items[2])
    assert client.post("/google-calendar/pause").status_code == 200
    traffic = len(google.traffic)
    changed = edit_scope(client, items[1], selected, scope, title="Private")
    assert changed["original_start"] == selected["original_start"]
    assert client.get("/scheduled-sessions/" + third["id"]).json()["original_start"] == third["original_start"]
    observed = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    assert [item["title"] for item in observed] == expected
    assert len(google.traffic) == traffic
    assert [item["summary"] for item in instances] == ["Google plan"] * 3
    assert client.get("/api/tasks?status=all").json() == []
    assert client.get("/sessions").json() == []


def agenda(client, start="2099-03-08T00:00:00Z", end="2099-03-12T00:00:00Z"):
    response = client.get("/agenda", params={"start": start, "end": end})
    assert response.status_code == 200, response.text
    return response.json()["items"]


def test_overlapping_local_scopes_compose_and_explicit_capture_keeps_the_effective_schedule(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    instances = series(client, google, source)
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    first = capture(client, items[0])
    first = edit_scope(
        client,
        items[0],
        first,
        "all",
        title="Private series",
        notes="Private note",
        start_time="2099-03-08T15:00:00Z",
        end_time="2099-03-08T16:30:00Z",
    )
    # A later following edit wins only where its original-anchor range overlaps.
    second = capture(client, items[1])
    assert second["start_time"] == "2099-03-09T15:00:00Z"
    assert second["title"] == "Private series" and second["notes"] == "Private note"
    second = edit_scope(
        client,
        items[1],
        second,
        "following",
        title="Later",
        start_time="2099-03-09T16:00:00Z",
        end_time="2099-03-09T17:00:00Z",
    )
    projections = agenda(client)
    assert [p["start_time"] for p in projections] == [
        "2099-03-08T15:00:00Z",
        "2099-03-09T16:00:00Z",
        "2099-03-10T16:00:00Z",
    ]
    assert [p["title"] for p in projections] == ["Private series", "Later", "Later"]
    assert [p["notes"] for p in projections] == ["Private note"] * 3
    # A newly cached future window inherits the durable policy, not just the old page's rows.
    later = deepcopy(instances[2])
    later.update(
        id="series_20990311T130000Z",
        originalStartTime={"dateTime": "2099-03-11T13:00:00Z"},
        start={"dateTime": "2099-03-11T13:00:00Z"},
        end={"dateTime": "2099-03-11T14:00:00Z"},
    )
    google.events[source["calendar_id"]].append(later)
    client.post("/google-calendar/sync")
    latest = sorted(recurring(client), key=lambda item: item["occurrence_start"])[-1]
    assert latest["start_time"] == "2099-03-11T16:00:00Z" and latest["local_only"]
    plan = capture(client, latest)
    assert plan["start_time"] == "2099-03-11T16:00:00Z" and plan["title"] == "Later"
    later.update(summary="Google cannot overwrite", etag="external")
    client.post("/google-calendar/sync")
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    assert client.get("/sessions").json() == []


def test_local_time_overlay_is_not_moved_by_a_later_google_occurrence_move(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    instances = series(client, google, source)
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    plan = capture(client, items[0])
    edit_scope(client, items[0], plan, "all", start_time="2099-03-08T15:00:00Z", end_time="2099-03-08T16:00:00Z")
    instances[2].update(
        start={"dateTime": "2099-03-12T19:00:00Z"}, end={"dateTime": "2099-03-12T20:00:00Z"}, etag="moved"
    )
    client.post("/google-calendar/sync")
    last = sorted(recurring(client), key=lambda item: item["occurrence_start"])[-1]
    assert last["start_time"] == "2099-03-10T15:00:00Z"
    assert [p["start_time"] for p in agenda(client, "2099-03-10T14:00:00Z", "2099-03-10T17:00:00Z")] == [
        "2099-03-10T15:00:00Z"
    ]


def native_series(client):
    response = client.post(
        "/api/tasks",
        json={
            "title": "Native daily",
            "description": "Private task description",
            "is_recurring": True,
            "recurrence_rrule": "FREQ=DAILY;COUNT=7",
            "recurrence_timezone": "UTC",
            "recurrence_dtstart": "2099-03-08T13:00:00Z",
            "recurrence_duration_minutes": 60,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_native_local_overlay_preserves_skips_overrides_metadata_and_bounded_moved_reads(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    task = native_series(client)
    native = [p for p in agenda(client, end="2099-03-16T00:00:00Z") if p["task_id"] == task["id"]]
    first, skipped, overridden, fourth = native[:4]
    path = "/scheduled-sessions/" + skipped["id"]
    preview = client.get(path + "/removal-preview").json()
    assert (
        client.post(
            path + "/removal",
            json={
                "operation_id": "skip-native",
                "action": "remove_schedule",
                "consent_token": preview["consent_token"],
            },
        ).status_code
        == 200
    )
    override = client.put(
        "/scheduled-sessions/" + overridden["id"],
        json={
            "start_time": "2099-03-10T18:00:00Z",
            "end_time": "2099-03-10T19:00:00Z",
            "expected_projection_revision": overridden["projection_revision"],
        },
    )
    assert override.status_code == 200, override.text
    item = sorted(recurring(client), key=lambda item: item["occurrence_start"])[0]
    plan = capture(
        client, item, native_occurrence_id=first["id"], expected_projection_revision=first["projection_revision"]
    )
    before = client.get("/api/tasks/" + task["id"]).json()
    client.post("/google-calendar/pause")
    traffic = len(google.traffic)
    edited = edit_scope(
        client,
        item,
        plan,
        "all",
        title="Local series",
        notes="Local notes",
        start_time="2099-03-09T15:00:00Z",
        end_time="2099-03-09T16:30:00Z",
    )
    assert edited["original_start"] == "2099-03-08T13:00:00Z"
    assert client.get("/scheduled-sessions/" + skipped["id"]).status_code == 404
    assert client.get("/scheduled-sessions/" + override.json()["id"]).json() == override.json()
    point = client.get("/scheduled-sessions/" + fourth["id"]).json()
    assert point["start_time"] == "2099-03-12T15:00:00Z"
    assert point["original_start"] == "2099-03-11T13:00:00Z"
    assert point["title"] == "Local series" and point["notes"] == "Local notes"
    # Original March 11 slot moved into a range that never included its anchor.
    items = [p for p in agenda(client, "2099-03-12T14:00:00Z", "2099-03-12T17:00:00Z") if p["task_id"] == task["id"]]
    assert [p["id"] for p in items] == [fourth["id"]]
    saved = client.put(
        "/scheduled-sessions/" + fourth["id"],
        json={
            "start_time": point["start_time"],
            "end_time": point["end_time"],
            "expected_projection_revision": point["projection_revision"],
        },
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["original_start"] == "2099-03-11T13:00:00Z"
    assert saved.json()["title"] == "Local series"
    assert client.get("/api/tasks/" + task["id"]).json() == before
    assert client.get("/sessions").json() == []
    assert len(google.traffic) == traffic


def test_local_scope_confirmation_rechecks_other_captures_and_native_projection_tokens(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    task = native_series(client)
    native = [p for p in agenda(client) if p["task_id"] == task["id"]]
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    plan = capture(
        client,
        items[0],
        native_occurrence_id=native[0]["id"],
        expected_projection_revision=native[0]["projection_revision"],
    )
    third = capture(client, items[2])
    path = "/google-calendar/recurring-plans/" + items[0]["id"] + "/edit"
    request = scope_request(plan, "all", title="Scoped")
    preview = client.post(path + "-preview", json=request)
    assert preview.status_code == 200, preview.text
    # Independent captured revision changes invalidate the entire consent, not just the selection.
    changed = client.put(
        "/scheduled-sessions/" + third["id"],
        json={
            "start_time": "2099-03-10T17:00:00Z",
            "end_time": "2099-03-10T18:00:00Z",
            "expected_revision": third["revision"],
        },
    )
    assert changed.status_code == 200, changed.text
    refused = client.post(path, json={**request, "consent_token": preview.json()["consent_token"], "consent": True})
    assert refused.status_code == 409
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    client.post("/google-calendar/sync")
    edit_scope(client, items[0], plan, "all", title="Scoped")
    stale = client.put(
        "/scheduled-sessions/" + native[1]["id"],
        json={
            "start_time": native[1]["start_time"],
            "end_time": native[1]["end_time"],
            "expected_projection_revision": native[1]["projection_revision"],
        },
    )
    assert stale.status_code == 409 and stale.json()["code"] == "projection_stale"


def test_all_scope_consent_survives_clock_progress_but_not_dependency_changes(google_daemon):
    from datetime import timedelta

    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    item = sorted(recurring(client), key=lambda item: item["occurrence_start"])[0]
    plan = capture(client, item)
    path = "/google-calendar/recurring-plans/" + item["id"] + "/edit"
    payload = scope_request(plan, "all", title="Confirmed later")
    preview = client.post(path + "-preview", json=payload)
    assert preview.status_code == 200, preview.text
    google.now += timedelta(seconds=2)
    saved = client.post(path, json={**payload, "consent_token": preview.json()["consent_token"], "consent": True})
    assert saved.status_code == 200, saved.text


@pytest.mark.parametrize(
    "scope,expected",
    [
        ("only_this", ["Private", "Remote", "Private"]),
        ("following", ["Private", "Remote", "Remote"]),
        ("all", ["Remote", "Remote", "Remote"]),
    ],
)
def test_use_google_version_replaces_only_the_explicit_scope_and_revalidates_remote(google_daemon, scope, expected):
    client, google = google_daemon
    source = setup_plans(client, google)
    instances = series(client, google, source)
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    first = capture(client, items[0])
    edit_scope(client, items[0], first, "all", title="Private")
    second = capture(client, items[1])
    for instance in instances:
        instance.update(summary="Remote", etag="changed")
    path = "/google-calendar/recurring-plans/" + items[1]["id"] + "/use-google"
    preview = client.post(path + "-preview", params={"scope": scope})
    assert preview.status_code == 200, preview.text
    assert preview.json()["scope"] == scope
    instances[2].update(description="Changed after preview", etag="newer")
    if scope != "only_this":
        stale = client.post(
            path, json={"scope": scope, "consent_token": preview.json()["consent_token"], "consent": True}
        )
        assert stale.status_code == 409 and stale.json()["code"] == "google_review_stale"
        assert client.get("/scheduled-sessions/" + second["id"]).json() == second
        preview = client.post(path + "-preview", params={"scope": scope})
    result = client.post(path, json={"scope": scope, "consent_token": preview.json()["consent_token"], "consent": True})
    assert result.status_code == 200, result.text
    assert result.json()["title"] == "Remote"
    client.post("/google-calendar/sync")
    observed = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    assert [p["title"] for p in observed] == expected
    assert [p["local_only"] for p in observed] == [title == "Private" for title in expected]
    assert all(request.method == "GET" for request in google.traffic if "/events/series" in request.url.path)


def test_following_overlay_keeps_native_series_binding_when_selected_capture_is_taskless(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    task = native_series(client)
    native = [p for p in agenda(client) if p["task_id"] == task["id"]]
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    first = capture(
        client,
        items[0],
        native_occurrence_id=native[0]["id"],
        expected_projection_revision=native[0]["projection_revision"],
    )
    edit_scope(client, items[0], first, "all", title="Earlier")
    second = capture(client, items[1])
    edit_scope(client, items[1], second, "following", title="Later")
    fourth = client.get("/scheduled-sessions/" + native[3]["id"]).json()
    assert fourth["title"] == "Later"


def test_explicit_single_local_exception_outranks_later_broad_overlays(google_daemon):
    from test_google_calendar_recurrence import edit_occurrence

    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    first = capture(client, items[0])
    second = capture(client, items[1])
    explicit = edit_occurrence(client, items[1], second, propagation="local_only", title="Keep only this")
    edit_scope(client, items[0], first, "all", title="Broad")
    assert client.get("/scheduled-sessions/" + explicit["id"]).json() == explicit
    assert [p["title"] for p in sorted(recurring(client), key=lambda item: item["occurrence_start"])] == [
        "Broad",
        "Keep only this",
        "Broad",
    ]


@pytest.mark.parametrize("scope", ["all", "following"])
def test_local_scopes_preserve_unfinished_timers_stop_review_and_saved_work(google_daemon, monkeypatch, scope):
    from datetime import UTC, datetime

    from test_stop_review_67 import commit, linked_start, post, prepare, preview, select_plan

    import timetrace.services.multiple_timer_service as timers
    import timetrace.services.query_service as queries
    import timetrace.services.session_service as sessions

    class Clock(datetime):
        instant = datetime(2099, 3, 8, 13, 15, tzinfo=UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.instant

    monkeypatch.setattr(timers, "datetime", Clock)
    monkeypatch.setattr(sessions, "datetime", Clock)
    monkeypatch.setattr(queries, "datetime", Clock)
    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    task = native_series(client)
    first = [p for p in agenda(client) if p["task_id"] == task["id"]][0]
    item = sorted(recurring(client), key=lambda item: item["occurrence_start"])[0]
    plan = capture(
        client, item, native_occurrence_id=first["id"], expected_projection_revision=first["projection_revision"]
    )
    timer = linked_start(client, task, plan)
    other = post(client, "/timers")["timer"]
    path = "/google-calendar/recurring-plans/" + item["id"] + "/edit-preview"
    client.post("/google-calendar/pause")
    traffic = len(google.traffic)
    current = client.get("/scheduled-sessions/" + plan["id"]).json()
    response = client.post(path, json=scope_request(current, scope, title="Blocked"))
    assert response.status_code == 409, response.text
    Clock.instant = datetime(2099, 3, 8, 13, 30, tzinfo=UTC)
    reviewed = prepare(client, timer)["timer"]
    assert client.post(path, json=scope_request(current, scope, title="Blocked")).status_code == 409
    selection = select_plan(client, current)
    result = commit(client, reviewed, preview(client, reviewed, **selection), **selection)
    work = client.get("/recorded-work/" + result["recorded_work_ids"][0]).json()
    assert work["duration_seconds"] == 900
    credit = client.get("/recorded-work-progress", params={"start_date": "2099-03-08", "end_date": "2099-03-08"})
    assert credit.status_code == 200, credit.text
    metrics = ("recorded_task_time", "elapsed_recorded_time", "unassigned_recorded_time")
    expected_credit = {"recorded_task_time": 0.25, "elapsed_recorded_time": 0.25, "unassigned_recorded_time": 0.0}
    assert {key: credit.json()[key]["total"] for key in metrics} == expected_credit
    current = client.get("/scheduled-sessions/" + plan["id"]).json()
    response = client.post(path, json=scope_request(current, scope, title="Still blocked"))
    assert response.status_code == 409, response.text
    assert client.get("/recorded-work/" + work["id"]).json() == work
    after_credit = client.get("/recorded-work-progress", params={"start_date": "2099-03-08", "end_date": "2099-03-08"})
    assert after_credit.status_code == 200, after_credit.text
    assert {key: after_credit.json()[key]["total"] for key in metrics} == expected_credit
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == current
    assert client.get("/timers/" + other["id"]).json()["state"] == "running"
    assert len(google.traffic) == traffic


def test_accepted_stop_blocks_local_overlay_before_its_sqlite_receipt(google_daemon, monkeypatch):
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
    source = setup_plans(client, google)
    series(client, google, source)
    task = native_series(client)
    first = [p for p in agenda(client) if p["task_id"] == task["id"]][0]
    item = sorted(recurring(client), key=lambda item: item["occurrence_start"])[0]
    plan = capture(
        client, item, native_occurrence_id=first["id"], expected_projection_revision=first["projection_revision"]
    )
    timer = linked_start(client, task, plan)
    Clock.instant = datetime(2099, 3, 8, 13, 30, tzinfo=UTC)
    reviewed = prepare(client, timer)["timer"]
    selection = select_plan(client, plan)
    approval = preview(client, reviewed, **selection)

    def fail_receipt(connection, cursor, statement, parameters, context, executemany):
        if statement.startswith("INSERT INTO mutation_operation"):
            raise OperationalError(statement, parameters, Exception("synthetic SQLite receipt failure"))

    event.listen(storage.engine, "before_cursor_execute", fail_receipt)
    try:
        failed = client.post(
            "/timers/" + timer["id"] + "/stop-commit",
            json={
                "operation_id": "pending-stop",
                "review_id": reviewed["stop_review"]["id"],
                "expected_revision": reviewed["revision"],
                "consent_token": approval["consent_token"],
                "policy": "actual",
                **selection,
            },
        )
        assert failed.status_code == 409 and failed.json()["code"] == "reconciliation_required"
        assert client.get("/operations/pending-stop").json()["status"] == "pending_reconciliation"
        current = client.get("/scheduled-sessions/" + plan["id"]).json()
        client.post("/google-calendar/pause")
        traffic = len(google.traffic)
        refused = client.post(
            "/google-calendar/recurring-plans/" + item["id"] + "/edit-preview",
            json=scope_request(current, "all", title="Unsafe during Stop"),
        )
        assert refused.status_code == 409, refused.text
        assert client.get("/scheduled-sessions/" + plan["id"]).json() == current
        assert len(google.traffic) == traffic
    finally:
        event.remove(storage.engine, "before_cursor_execute", fail_receipt)


def test_scoped_use_google_cancellation_keeps_native_skip_and_original_history(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    instances = series(client, google, source)
    task = native_series(client)
    first = [p for p in agenda(client) if p["task_id"] == task["id"]][0]
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    plan = capture(
        client, items[0], native_occurrence_id=first["id"], expected_projection_revision=first["projection_revision"]
    )
    changed = edit_scope(client, items[0], plan, "all", title="Local")
    instances[0].update(status="cancelled", etag="cancelled")
    path = "/google-calendar/recurring-plans/" + items[0]["id"] + "/use-google"
    preview = client.post(path + "-preview", params={"scope": "all"})
    assert preview.status_code == 200, preview.text
    assert preview.json()["google"] is None
    result = client.post(path, json={"scope": "all", "consent_token": preview.json()["consent_token"], "consent": True})
    assert result.status_code == 200, result.text
    assert result.json() == {"removed": True, "plan_id": changed["id"]}
    assert client.get("/scheduled-sessions/" + first["id"]).status_code == 404
    assert client.get("/scheduled-sessions/" + plan["id"]).status_code == 404
    assert client.get("/sessions").json() == []


def test_local_scopes_and_deliberate_resumption_survive_real_interpreter_restarts(tmp_path):
    from test_agenda_migration import run_on

    database = tmp_path / "scope-restart.db"
    setup = """
import sys, json
sys.path.insert(0, 'tests')
from datetime import UTC, datetime
import httpx
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime
from test_google_calendar_plan_sync import fake_writes, setup_plans
from test_google_calendar_recurrence import capture, recurring, repeating_events
from test_google_calendar_local_scopes import series, edit_scope, agenda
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
    series(client, fake, source)
    items = sorted(recurring(client), key=lambda item: item['occurrence_start'])
    first = capture(client, items[0])
    edit_scope(client, items[0], first, 'all', title='Private all',
               start_time='2099-03-08T15:00:00Z', end_time='2099-03-08T16:00:00Z')
    second = capture(client, items[1])
    edit_scope(client, items[1], second, 'following', title='Private following')
    client.post('/google-calendar/pause')
    for instance in fake.events[source['calendar_id']][1:]:
        instance.update(summary='Remote', etag='remote-new')
    (root / 'provider.json').write_text(json.dumps(fake.events))
    (root / 'expected.json').write_text(json.dumps({'source': source, 'items': items}))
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
    items = sorted(recurring(client), key=lambda item: item['occurrence_start'])
    assert [item['title'] for item in items] == ['Private all', 'Private following', 'Private following']
    assert [item['start_time'] for item in items] == [
        '2099-03-08T15:00:00Z', '2099-03-09T15:00:00Z', '2099-03-10T15:00:00Z']
    assert len(agenda(client)) == 3
    assert fake.traffic == []
    client.post('/google-calendar/resume')
    assert sorted(recurring(client), key=lambda item: item['occurrence_start'])[2]['title'] == 'Private following'
    path = '/google-calendar/recurring-plans/' + items[1]['id'] + '/use-google'
    observed = client.post(path + '-preview', params={'scope': 'following'})
    assert observed.status_code == 200, observed.text
    saved = client.post(path, json={
        'scope': 'following', 'consent_token': observed.json()['consent_token'], 'consent': True})
    assert saved.status_code == 200, saved.text
    client.post('/google-calendar/pause')
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
with client:
    items = sorted(recurring(client), key=lambda item: item['occurrence_start'])
    assert [item['title'] for item in items] == ['Private all', 'Remote', 'Remote']
    assert [item['local_only'] for item in items] == [True, False, False]
    assert client.get('/sessions').json() == []
    assert client.get('/api/tasks?status=all').json() == []
    assert fake.traffic == []
""",
    )


def test_moved_native_projection_remains_live_until_its_effective_end_not_its_anchor_end(google_daemon, monkeypatch):
    from datetime import UTC, datetime

    import timetrace.services.recurrence_service as recurrence

    class Clock(datetime):
        instant = datetime(2099, 3, 8, 12, tzinfo=UTC)

        @classmethod
        def now(cls, tz=None):
            return cls.instant

    monkeypatch.setattr(recurrence, "datetime", Clock)
    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    task = native_series(client)
    native = [p for p in agenda(client) if p["task_id"] == task["id"]]
    item = sorted(recurring(client), key=lambda item: item["occurrence_start"])[0]
    plan = capture(
        client,
        item,
        native_occurrence_id=native[0]["id"],
        expected_projection_revision=native[0]["projection_revision"],
    )
    edit_scope(client, item, plan, "all", start_time="2099-03-09T15:00:00Z", end_time="2099-03-09T16:00:00Z")
    Clock.instant = datetime(2099, 3, 9, 14, 30, tzinfo=UTC)
    response = client.get("/scheduled-sessions/" + native[1]["id"])
    assert response.status_code == 200, response.text
    assert response.json()["start_time"] == "2099-03-10T15:00:00Z"
    observed = [p for p in agenda(client, "2099-03-10T14:00:00Z", "2099-03-10T17:00:00Z") if p["task_id"] == task["id"]]
    assert [p["id"] for p in observed] == [native[1]["id"]]


def test_explicit_capture_uses_future_local_overlay_even_after_the_google_slot_elapsed(google_daemon):
    from datetime import UTC, datetime

    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    first = capture(client, items[0])
    edit_scope(client, items[0], first, "all", start_time="2099-03-09T15:00:00Z", end_time="2099-03-09T16:00:00Z")
    google.now = datetime(2099, 3, 9, 14, 30, tzinfo=UTC)
    saved = capture(client, items[1])
    assert saved["start_time"] == "2099-03-10T15:00:00Z"
    assert sorted(recurring(client), key=lambda item: item["occurrence_start"])[1]["local_only"]


def test_timer_start_captures_effective_native_overlay_without_changing_original_or_other_timer(google_daemon, clock):
    from test_stop_review_67 import post

    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    task = native_series(client)
    native = [p for p in agenda(client) if p["task_id"] == task["id"]]
    item = sorted(recurring(client), key=lambda item: item["occurrence_start"])[0]
    first = capture(
        client,
        item,
        native_occurrence_id=native[0]["id"],
        expected_projection_revision=native[0]["projection_revision"],
    )
    edit_scope(
        client,
        item,
        first,
        "all",
        title="Timer plan",
        notes="Plan note",
        start_time="2099-03-08T15:00:00Z",
        end_time="2099-03-08T16:00:00Z",
    )
    client.post("/google-calendar/pause")
    other = post(client, "/timers")["timer"]
    before = client.get("/timers/" + other["id"]).json()
    traffic = len(google.traffic)
    target = client.get("/scheduled-sessions/" + native[1]["id"]).json()
    result = post(
        client,
        "/timers",
        task_id=task["id"],
        scheduled_session_id=target["id"],
        expected_projection_revision=target["projection_revision"],
    )
    saved = client.get("/scheduled-sessions/" + result["captured_plan_id"]).json()
    assert saved["original_start"] == "2099-03-09T13:00:00Z"
    assert saved["start_time"] == "2099-03-09T15:00:00Z"
    assert saved["title"] == "Timer plan" and saved["notes"] == "Plan note"
    assert client.get("/timers/" + other["id"]).json() == before
    assert len(google.traffic) == traffic
    assert client.get("/sessions").json() == []


def test_paused_use_google_and_broad_master_change_cannot_replace_local_scopes(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    item = sorted(recurring(client), key=lambda item: item["occurrence_start"])[0]
    plan = capture(client, item)
    local = edit_scope(client, item, plan, "all", title="Private")
    client.post("/google-calendar/pause")
    traffic = len(google.traffic)
    path = "/google-calendar/recurring-plans/" + item["id"] + "/use-google-preview"
    paused = client.post(path, params={"scope": "all"})
    assert paused.status_code == 409 and paused.json()["code"] == "google_paused"
    assert len(google.traffic) == traffic
    google.events[source["calendar_id"]][0].update(recurrence=["RRULE:FREQ=WEEKLY;COUNT=3"], etag="master-changed")
    client.post("/google-calendar/resume")
    unsupported = client.post(path, params={"scope": "all"})
    assert unsupported.status_code == 409
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == local


def test_use_google_for_single_exception_inside_broad_overlay_masks_only_its_anchor(google_daemon):
    from test_google_calendar_recurrence import edit_occurrence

    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    items = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    first = capture(client, items[0])
    edit_scope(client, items[0], first, "all", title="Broad")
    second = capture(client, items[1])
    explicit = edit_occurrence(client, items[1], second, propagation="local_only", title="Explicit")
    path = "/google-calendar/recurring-plans/" + items[1]["id"] + "/use-google"
    preview = client.post(path + "-preview")
    assert preview.status_code == 200, preview.text
    saved = client.post(path, json={"consent_token": preview.json()["consent_token"], "consent": True})
    assert saved.status_code == 200, saved.text
    assert saved.json()["original_start"] == explicit["original_start"]
    observed = sorted(recurring(client), key=lambda item: item["occurrence_start"])
    assert [p["title"] for p in observed] == ["Broad", "Google plan", "Broad"]
    assert [p["local_only"] for p in observed] == [True, False, True]


def test_manual_recording_captures_effective_native_overlay_once_and_preserves_originals(google_daemon):
    client, google = google_daemon
    source = setup_plans(client, google)
    series(client, google, source)
    task = native_series(client)
    native = [p for p in agenda(client) if p["task_id"] == task["id"]]
    item = sorted(recurring(client), key=lambda item: item["occurrence_start"])[0]
    first = capture(
        client,
        item,
        native_occurrence_id=native[0]["id"],
        expected_projection_revision=native[0]["projection_revision"],
    )
    edit_scope(
        client,
        item,
        first,
        "all",
        title="Manual block",
        notes="Plan note",
        start_time="2099-03-08T15:00:00Z",
        end_time="2099-03-08T16:30:00Z",
    )
    client.post("/google-calendar/pause")
    traffic = len(google.traffic)
    target = client.get("/scheduled-sessions/" + native[1]["id"]).json()
    plan_count = len([p for p in agenda(client) if p["task_id"] == task["id"]])
    request = {
        "task_id": task["id"],
        "scheduled_session_id": target["id"],
        "expected_projection_revision": target["projection_revision"],
        "start_time": "2000-01-04T14:00:00Z",
        "end_time": "2000-01-04T15:00:00Z",
        "notes": "Actual work note",
    }
    reviewed = client.post("/recorded-work/preview", json=request)
    assert reviewed.status_code == 200, reviewed.text
    request.update(operation_id="manual-overlay", consent_token=reviewed.json()["consent_token"])
    response = client.post("/recorded-work", json=request)
    assert response.status_code == 201, response.text
    work = response.json()
    saved = client.get("/scheduled-sessions/" + work["scheduled_session_id"]).json()
    assert saved["start_time"] == "2099-03-09T15:00:00Z"
    assert saved["end_time"] == "2099-03-09T16:30:00Z"
    assert saved["title"] == "Manual block" and saved["notes"] == "Plan note"
    assert saved["original_start"] == "2099-03-09T13:00:00Z"
    assert saved["original_end"] == "2099-03-09T14:00:00Z"
    assert client.post("/recorded-work", json=request).json()["id"] == work["id"]
    assert len(client.get("/sessions").json()) == 1
    plans = [p for p in agenda(client) if p["task_id"] == task["id"]]
    assert len(plans) == plan_count
    assert len([p for p in plans if not p["is_virtual"]]) == 2
    assert len(google.traffic) == traffic
