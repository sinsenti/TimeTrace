"""Published native instance changes: daemon HTTP, migrated SQLite, fake Google."""

from copy import deepcopy
from urllib.parse import unquote

import httpx
import pytest
from test_google_calendar_api import google_daemon as google_daemon
from test_google_calendar_series import confirm_series, create_series, expanded_google, prepare
from test_stop_review_67 import clock as clock

pytestmark = pytest.mark.parametrize("google_daemon", [True], indirect=True)

AGENDA = "/agenda?start=2099-03-08T00:00:00Z&end=2099-03-12T00:00:00Z"


def native_instances(client, google):
    source = prepare(client, google)
    task = create_series(client)
    confirm_series(client, source, [task["id"]])
    expanded_google(client, google)
    previous = client.app.state.google_calendar_provider.http
    exceptions = {}

    def handle(request):
        response = previous.send(request)
        if request.method != "GET" or "/events" not in request.url.path or response.status_code != 200:
            return response
        value = response.json()
        if request.url.params.get("singleEvents") == "true":
            value["items"] = [exceptions.get(item["id"], item) for item in value["items"]]
        elif unquote(request.url.path).rsplit("/", 1)[-1] in exceptions:
            value = exceptions[unquote(request.url.path).rsplit("/", 1)[-1]]
        return httpx.Response(200, json=value)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
    assert client.post("/google-calendar/sync").status_code == 200
    master = google.events[source["calendar_id"]][0]
    first = {
        **{key: deepcopy(value) for key, value in master.items() if key != "recurrence"},
        "id": master["id"] + "_20990308T130000Z",
        "recurringEventId": master["id"],
        "originalStartTime": {"dateTime": "2099-03-08T13:00:00Z"},
        "start": {"dateTime": "2099-03-08T13:00:00Z"},
        "end": {"dateTime": "2099-03-08T14:00:00Z"},
    }
    return source, task, master, first, exceptions


@pytest.mark.parametrize("change", ["moved", "cancelled"])
def test_published_native_instance_change_follows_stable_anchor_without_duplicate_or_history(change, google_daemon):
    client, google = google_daemon
    source, task, master, first, exceptions = native_instances(client, google)
    before = client.get(AGENDA).json()["items"]
    assert len(before) == 3 and all(p["is_virtual"] for p in before)
    changed = {**first, "etag": "independent-instance-v2"}
    if change == "moved":
        changed.update(
            summary="Moved block",
            description="Plan note",
            start={"dateTime": "2099-03-10T15:00:00Z"},
            end={"dateTime": "2099-03-10T16:30:00Z"},
        )
    else:
        changed = {key: changed[key] for key in ("id", "recurringEventId", "originalStartTime", "etag")}
        changed["status"] = "cancelled"
    exceptions[first["id"]] = changed
    assert client.post("/google-calendar/sync").status_code == 200
    items = client.get(AGENDA).json()["items"]
    if change == "moved":
        moved = next(p for p in items if p["start_time"] == "2099-03-10T15:00:00Z")
        assert moved["original_start"] == "2099-03-08T13:00:00Z"
        assert moved["original_end"] == "2099-03-08T14:00:00Z"
        assert moved["occurrence_start"] == "2099-03-08T13:00:00Z"
        assert moved["task_id"] == task["id"] and moved["title"] == "Moved block" and moved["notes"] == "Plan note"
        assert len(items) == 3
    else:
        assert len(items) == 2
    unchanged = [p for p in items if p["id"] in {before[1]["id"], before[2]["id"]}]
    assert unchanged == before[1:]
    assert client.post("/google-calendar/sync").status_code == 200
    assert client.get(AGENDA).json()["items"] == items
    assert client.get("/google-calendar/plan-reviews").json() == {"reviews": []}
    assert client.get("/sessions").json() == []
    assert client.get("/api/tasks/" + task["id"]).json()["title"] == "Native series"
    assert google.events[source["calendar_id"]] == [master]
    assert not any(r.method in ("PATCH", "DELETE") for r in google.traffic)


@pytest.mark.parametrize("change", ["moved", "cancelled"])
def test_native_instance_with_recorded_work_requires_fresh_review_without_changing_history(google_daemon, change):
    client, google = google_daemon
    _, task, _, first, exceptions = native_instances(client, google)
    target = client.get(AGENDA).json()["items"][0]
    result = client.post(
        "/recorded-work",
        json={
            "task_id": task["id"],
            "scheduled_session_id": target["id"],
            "expected_projection_revision": target["projection_revision"],
            "start_time": "2000-01-04T14:00:00Z",
            "end_time": "2000-01-04T15:00:00Z",
            "notes": "Keep recorded history",
        },
    )
    assert result.status_code == 201, result.text
    work = client.get("/recorded-work/" + result.json()["id"]).json()
    plan_id = work["scheduled_session_id"]
    before = client.get("/scheduled-sessions/" + plan_id).json()
    changed = {**first, "etag": "independent-v2"}
    if change == "moved":
        changed.update(start={"dateTime": "2099-03-09T15:00:00Z"}, end={"dateTime": "2099-03-09T16:00:00Z"})
    else:
        changed["status"] = "cancelled"
    exceptions[first["id"]] = changed
    assert client.post("/google-calendar/sync").status_code == 200
    reviews = client.get("/google-calendar/plan-reviews").json()["reviews"]
    assert len(reviews) == 1 and reviews[0]["plan_id"] == plan_id
    assert reviews[0]["linked_work"][0]["id"] == work["id"]
    assert client.get("/scheduled-sessions/" + plan_id).json() == before
    assert client.get("/recorded-work/" + work["id"]).json() == work
    path = "/google-calendar/plan-reviews/" + reviews[0]["id"]
    stale_token = reviews[0]["consent_token"]
    exceptions[first["id"]] = {**changed, "etag": "independent-v3", "summary": "New observed title"}
    stale = client.post(path, json={"consent_token": stale_token, "choice": "google", "consent": True})
    assert stale.status_code == 409 and stale.json()["code"] == "google_review_stale"
    assert client.get("/recorded-work/" + work["id"]).json() == work
    assert len(client.get("/sessions").json()) == 1


@pytest.mark.parametrize("change", ["moved", "cancelled"])
def test_private_native_override_is_not_overwritten_and_requires_exact_use_google_preview(google_daemon, change):
    client, google = google_daemon
    _, _, _, first, exceptions = native_instances(client, google)
    target = client.get(AGENDA).json()["items"][0]
    response = client.put(
        "/scheduled-sessions/" + target["id"],
        json={
            "start_time": "2099-03-08T16:00:00Z",
            "end_time": "2099-03-08T17:00:00Z",
            "expected_projection_revision": target["projection_revision"],
        },
    )
    assert response.status_code == 200, response.text
    private = response.json()
    changed = {**first, "etag": "instance-v2", "summary": "Google title"}
    if change == "cancelled":
        changed["status"] = "cancelled"
    exceptions[first["id"]] = changed
    assert client.post("/google-calendar/sync").status_code == 200
    assert client.get("/scheduled-sessions/" + private["id"]).json() == private
    publications = client.get("/google-calendar/publications").json()["publications"]
    occurrence_link = next(p for p in publications if p.get("plan_id") == private["id"])
    assert occurrence_link["state"] == "saved"
    occurrence = client.get(
        "/google-calendar/recurring-plans?start=2099-03-08T00:00:00Z&end=2099-03-12T00:00:00Z"
    ).json()["occurrences"][0]
    assert occurrence["local_only"] and occurrence["native_plan_id"] == private["id"]
    path = "/google-calendar/recurring-plans/" + occurrence["id"]
    preview = client.post(path + "/use-google-preview")
    assert preview.status_code == 200, preview.text
    exceptions[first["id"]] = {**changed, "etag": "instance-v3", "summary": "Newer title"}
    stale = client.post(path + "/use-google", json={"consent_token": preview.json()["consent_token"], "consent": True})
    assert stale.status_code == 409 and stale.json()["code"] == "google_review_stale"
    assert client.get("/scheduled-sessions/" + private["id"]).json() == private
    fresh = client.post(path + "/use-google-preview").json()
    accepted = client.post(path + "/use-google", json={"consent_token": fresh["consent_token"], "consent": True})
    assert accepted.status_code == 200, accepted.text
    if change == "moved":
        assert accepted.json()["original_start"] == "2099-03-08T13:00:00Z"
        assert accepted.json()["start_time"] == "2099-03-08T13:00:00Z"
        assert accepted.json()["title"] == "Newer title"
    else:
        assert accepted.json() == {"removed": True, "plan_id": private["id"]}
        assert len(client.get(AGENDA).json()["items"]) == 2
    assert not any(r.method in ("PATCH", "DELETE") for r in google.traffic)
    assert client.get("/sessions").json() == []


@pytest.mark.parametrize("change", ["moved", "cancelled"])
def test_native_instance_with_unfinished_timer_requires_review_and_refuses_application(google_daemon, clock, change):
    from test_stop_review_67 import post

    client, google = google_daemon
    _, task, _, first, exceptions = native_instances(client, google)
    target = client.get(AGENDA).json()["items"][0]
    started = post(
        client,
        "/timers",
        task_id=task["id"],
        scheduled_session_id=target["id"],
        expected_projection_revision=target["projection_revision"],
    )
    plan_id = started["captured_plan_id"]
    before = client.get("/scheduled-sessions/" + plan_id).json()
    timer = client.get("/timers/" + started["timer"]["id"]).json()
    changed = {**first, "etag": "instance-v2", "summary": "New Google title"}
    if change == "cancelled":
        changed["status"] = "cancelled"
    exceptions[first["id"]] = changed
    assert client.post("/google-calendar/sync").status_code == 200
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert review["unfinished_timers"] and review["plan_id"] == plan_id
    blocked = client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={
            "consent_token": review["consent_token"],
            "choice": "google",
            "consent": True,
        },
    )
    assert blocked.status_code == 409, blocked.text
    assert blocked.json()["code"] == "google_plan_review_required"
    assert client.get("/scheduled-sessions/" + plan_id).json() == before
    assert client.get("/timers/" + started["timer"]["id"]).json() == timer
    assert client.get("/sessions").json() == []


@pytest.mark.parametrize("change", ["moved", "cancelled"])
def test_elapsed_unmaterialized_native_instance_is_visible_read_only_without_capturing_history(
    google_daemon,
    monkeypatch,
    change,
):
    from datetime import UTC, datetime

    import timetrace.services.recurrence_service as recurrence

    client, google = google_daemon
    _, _, _, first, exceptions = native_instances(client, google)

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2099, 3, 8, 15, tzinfo=UTC)

    monkeypatch.setattr(recurrence, "datetime", Clock)
    changed = {**first, "etag": "instance-v2", "summary": "Elapsed occurrence change"}
    if change == "cancelled":
        changed["status"] = "cancelled"
    exceptions[first["id"]] = changed
    assert client.post("/google-calendar/sync").status_code == 200
    observed = client.get(
        "/google-calendar/recurring-plans?start=2099-03-08T00:00:00Z&end=2099-03-12T00:00:00Z"
    ).json()["occurrences"]
    assert len(observed) == 1 and observed[0]["read_only_reason"] == "google_recurrence_native_history"
    assert observed[0]["native_plan_id"] is None
    items = client.get(AGENDA).json()["items"]
    assert len(items) == 2 and all(p["is_virtual"] and not p.get("provider_backed") for p in items)
    assert client.get("/sessions").json() == []


def test_competing_native_instance_moves_require_choice_without_rewriting_originals(google_daemon):
    client, google = google_daemon
    _, _, _, first, exceptions = native_instances(client, google)
    exceptions[first["id"]] = {
        **first,
        "etag": "instance-v2",
        "start": {"dateTime": "2099-03-08T15:00:00Z"},
        "end": {"dateTime": "2099-03-08T16:00:00Z"},
    }
    assert client.post("/google-calendar/sync").status_code == 200
    plan = next(p for p in client.get(AGENDA).json()["items"] if not p["is_virtual"])
    edited = client.put(
        "/scheduled-sessions/" + plan["id"],
        json={
            "start_time": "2099-03-08T16:00:00Z",
            "end_time": "2099-03-08T17:00:00Z",
            "expected_revision": plan["revision"],
        },
    )
    assert edited.status_code == 200, edited.text
    exceptions[first["id"]] = {
        **first,
        "etag": "instance-v3",
        "start": {"dateTime": "2099-03-08T17:00:00Z"},
        "end": {"dateTime": "2099-03-08T18:00:00Z"},
    }
    assert client.post("/google-calendar/sync").status_code == 200
    review = client.get("/google-calendar/plan-reviews").json()["reviews"][0]
    assert review["fields"] == ["time"]
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == edited.json()
    no_consent = client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={
            "consent_token": review["consent_token"],
            "choice": "google",
            "consent": False,
        },
    )
    assert no_consent.status_code == 400
    accepted = client.post(
        "/google-calendar/plan-reviews/" + review["id"],
        json={
            "consent_token": review["consent_token"],
            "choice": "google",
            "consent": True,
        },
    )
    assert accepted.status_code == 200, accepted.text
    saved = client.get("/scheduled-sessions/" + plan["id"]).json()
    assert saved["start_time"] == "2099-03-08T17:00:00Z" and saved["original_start"] == "2099-03-08T13:00:00Z"
    assert len(client.get(AGENDA).json()["items"]) == 3
    assert client.get("/sessions").json() == []
    assert not any(r.method in ("PATCH", "DELETE") for r in google.traffic)


def test_native_instance_after_accepted_master_move_maps_back_to_raw_native_anchor(google_daemon):
    client, google = google_daemon
    source, _, _, first, exceptions = native_instances(client, google)
    link = client.get("/google-calendar/publications").json()["publications"][0]
    path = "/google-calendar/series/" + link["id"] + "/edit"
    request = {
        "scope": "all",
        "propagation": "both",
        "changes": {
            "start_time": "2099-03-08T15:00:00Z",
            "end_time": "2099-03-08T16:00:00Z",
            "title": "Master baseline",
        },
    }
    preview = client.post(path + "-preview", json=request)
    assert preview.status_code == 200, preview.text
    confirmed = client.post(path, json={**request, "consent_token": preview.json()["consent_token"], "consent": True})
    assert confirmed.status_code == 200, confirmed.text
    assert client.post("/google-calendar/sync").status_code == 200
    master = google.events[source["calendar_id"]][0]
    # The provider's originalStartTime follows its accepted master, not the native Original slot.
    identity = master["id"] + "_20990309T150000Z"
    exceptions[identity] = {
        **first,
        "id": identity,
        "originalStartTime": {"dateTime": "2099-03-09T15:00:00Z"},
        "summary": "Isolated change",
        "etag": "independent-v2",
        "start": {"dateTime": "2099-03-10T18:00:00Z"},
        "end": {"dateTime": "2099-03-10T19:00:00Z"},
    }
    assert client.post("/google-calendar/sync").status_code == 200
    items = client.get(AGENDA).json()["items"]
    saved = next(p for p in items if not p["is_virtual"])
    assert saved["occurrence_start"] == "2099-03-09T13:00:00Z"
    assert saved["original_start"] == "2099-03-09T13:00:00Z"
    assert saved["start_time"] == "2099-03-10T18:00:00Z" and saved["title"] == "Isolated change"
    assert len(items) == 3
    assert [p["start_time"] for p in items if p["is_virtual"]] == ["2099-03-08T15:00:00Z", "2099-03-10T15:00:00Z"]


@pytest.mark.parametrize(
    "operation,expected_error",
    [("edit", "Invalid master preview."), ("review", "Invalid master review preview.")],
)
def test_native_master_malformed_consent_keeps_operation_specific_error(google_daemon, operation, expected_error):
    client, google = google_daemon
    source = prepare(client, google)
    task = create_series(client)
    confirm_series(client, source, [task["id"]])
    # Malformed consent must fail before master/instance lookup. Use the actual
    # publication identity without assuming an HTTP 200 sync has finished publishing.
    (link,) = client.get("/google-calendar/publications").json()["publications"]
    assert link["series_task_id"] == task["id"]
    payload = {"consent_token": "not-a-digest-and-cutoff", "consent": True}
    if operation == "edit":
        payload.update(scope="all", propagation="both", changes={"title": "Not consented"})
    response = client.post("/google-calendar/series/" + link["id"] + "/" + operation, json=payload)
    assert response.status_code == 409
    assert response.json()["code"] == "google_review_stale"
    assert response.json()["detail"] == expected_error


def bounded_native_provider(client, google, exceptions, *, failed_page=False):
    """Google filters by current display geometry; unexpanded exceptions are separately paged."""
    from datetime import UTC, datetime

    google.now = datetime(2099, 3, 8, 12, tzinfo=UTC)
    google.window = ("2099-02-06T12:00:00Z", "2099-06-06T12:00:00Z")
    previous = client.app.state.google_calendar_provider.http

    def handle(request):
        response = previous.send(request)
        if request.method != "GET" or not request.url.path.endswith("/events") or response.status_code != 200:
            return response
        value = response.json()
        if request.url.params.get("singleEvents") == "true":
            start = datetime.fromisoformat(request.url.params["timeMin"])
            end = datetime.fromisoformat(request.url.params["timeMax"])
            value["items"] = [
                item
                for item in value["items"]
                if item.get("status") != "cancelled"
                and datetime.fromisoformat(item["start"]["dateTime"]) < end
                and datetime.fromisoformat(item["end"]["dateTime"]) > start
            ]
        elif request.url.params.get("pageToken"):
            if failed_page:
                return httpx.Response(503, json={"error": "synthetic incomplete exception page"})
            value = {"items": list(exceptions.values()), "nextSyncToken": "complete-exceptions"}
        else:
            value = {"items": value["items"], "nextPageToken": "independent-exceptions"}
        return httpx.Response(200, json=value)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))


def test_native_exception_moved_outside_expansion_corrects_original_slot(google_daemon):
    client, google = google_daemon
    source, _, _, first, exceptions = native_instances(client, google)
    bounded_native_provider(client, google, exceptions)
    exceptions[first["id"]] = {
        **first,
        "etag": "outside-v2",
        "summary": "Outside display window",
        "start": {"dateTime": "2099-09-08T15:00:00Z"},
        "end": {"dateTime": "2099-09-08T16:00:00Z"},
    }
    assert client.post("/google-calendar/sync").status_code == 200
    remaining = client.get(AGENDA).json()["items"]
    assert len(remaining) == 2
    outside = client.get("/agenda?start=2099-09-08T00:00:00Z&end=2099-09-09T00:00:00Z").json()["items"]
    assert len(outside) == 1 and outside[0]["original_start"] == "2099-03-08T13:00:00Z"
    assert outside[0]["occurrence_start"] == "2099-03-08T13:00:00Z"
    assert client.get("/sessions").json() == []
    scans = [r for r in google.traffic if r.url.params.get("singleEvents") == "false"]
    assert scans and all(source["calendar_id"] in unquote(r.url.path) for r in scans)
    exceptions[first["id"]].update(
        etag="reentered-v3",
        start={"dateTime": "2099-03-08T14:00:00Z"},
        end={"dateTime": "2099-03-08T15:00:00Z"},
    )
    assert client.post("/google-calendar/sync").status_code == 200
    reentered = client.get(AGENDA).json()["items"]
    assert len(reentered) == 3 and reentered[0]["id"] == outside[0]["id"]
    assert reentered[0]["original_start"] == "2099-03-08T13:00:00Z"
    assert reentered[0]["start_time"] == "2099-03-08T14:00:00Z"
    assert client.get("/agenda?start=2099-09-08T00:00:00Z&end=2099-09-09T00:00:00Z").json()["items"] == []
    assert not any(r.method in ("PATCH", "DELETE") for r in google.traffic)


@pytest.mark.parametrize("failed_page", [False, True])
def test_native_exception_complete_pages_required_before_cancel_or_move(google_daemon, failed_page):
    client, google = google_daemon
    _, _, _, first, exceptions = native_instances(client, google)
    bounded_native_provider(client, google, exceptions, failed_page=failed_page)
    exceptions[first["id"]] = {
        "id": first["id"],
        "recurringEventId": first["recurringEventId"],
        "originalStartTime": first["originalStartTime"],
        "etag": "cancel-v2",
        "status": "cancelled",
    }
    before = client.get(AGENDA).json()["items"]
    assert client.post("/google-calendar/sync").status_code == 200
    if failed_page:
        assert client.get(AGENDA).json()["items"] == before
        status = client.get("/google-calendar/roles").json()
        assert status["destinations"][0]["error_code"]
    else:
        assert len(client.get(AGENDA).json()["items"]) == 2
        # Omission from a later complete scan is not a tombstone and cannot resurrect a skip.
        exceptions.clear()
        assert client.post("/google-calendar/sync").status_code == 200
        assert len(client.get(AGENDA).json()["items"]) == 2
    assert client.get("/sessions").json() == []
    assert not any(r.method in ("PATCH", "DELETE") for r in google.traffic)


def native_anchor_request(target, *, scope="only_this", propagation="both"):
    return {
        "scope": scope,
        "propagation": propagation,
        "edit": {
            "start_time": "2099-03-08T16:00:00Z",
            "end_time": "2099-03-08T17:30:00Z",
            "expected_projection_revision": target["projection_revision"],
            "title": "Chosen occurrence",
        },
    }


def on_demand_instances(client, google, first):
    previous = client.app.state.google_calendar_provider.http

    def handle(request):
        if request.method == "GET" and request.url.path.endswith("/instances"):
            google.traffic.append(request)
            assert request.url.params["originalStart"] == first["originalStartTime"]["dateTime"]
            assert "timeMin" not in request.url.params and "timeMax" not in request.url.params
            return httpx.Response(200, json={"items": [first]})
        # The fake accepts a conditional instance patch, preserving the actual instance identity.
        if request.method == "PATCH" and unquote(request.url.path).endswith("/" + first["id"]):
            import json

            google.traffic.append(request)
            assert request.headers["if-match"] == first["etag"]
            first.update(json.loads(request.content), etag="instance-edited")
            return httpx.Response(200, json=first)
        return previous.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))


def test_unchanged_native_anchor_preview_and_exact_single_remote_move_without_eager_capture(google_daemon):
    client, google = google_daemon
    _, _, _, first, exceptions = native_instances(client, google)
    on_demand_instances(client, google, first)
    target = client.get(AGENDA).json()["items"][0]
    path = "/google-calendar/native-occurrences/" + target["id"] + "/edit"
    request = native_anchor_request(target)
    before = client.get(AGENDA).json()["items"]
    publications = client.get("/google-calendar/publications").json()
    preview = client.post(path + "-preview", json=request)
    assert preview.status_code == 200, preview.text
    assert client.get(AGENDA).json()["items"] == before
    assert client.get("/google-calendar/publications").json() == publications
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    accepted = client.post(path, json={**request, "consent_token": preview.json()["consent_token"], "consent": True})
    assert accepted.status_code == 200, accepted.text
    saved = accepted.json()
    assert saved["original_start"] == "2099-03-08T13:00:00Z"
    assert saved["start_time"] == "2099-03-08T16:00:00Z" and not saved["is_virtual"]
    inbox = client.get("/google-calendar/actions").json()
    pending = [item for group in inbox["groups"] for item in group["items"] if item["state"] == "pending"]
    assert len(pending) == 1 and pending[0]["kind"] == "publication"
    assert "Chosen occurrence" not in str(inbox)
    exceptions[first["id"]] = first
    assert client.post("/google-calendar/sync").status_code == 200
    assert client.post("/google-calendar/sync").status_code == 200
    patches = [r for r in google.traffic if r.method == "PATCH"]
    assert len(patches) == 1 and unquote(patches[0].url.path).endswith("/" + first["id"])
    assert first["start"]["dateTime"] == "2099-03-08T16:00:00+00:00"
    assert len(client.get(AGENDA).json()["items"]) == 3
    assert client.get("/sessions").json() == []


def test_unchanged_native_following_local_only_under_pause_never_captures_or_calls_google(google_daemon):
    client, google = google_daemon
    _, _, _, _, _ = native_instances(client, google)
    before = client.get(AGENDA).json()["items"]
    target = before[1]
    assert client.post("/google-calendar/pause").status_code == 200
    count = len(google.traffic)
    path = "/google-calendar/native-occurrences/" + target["id"] + "/edit"
    request = native_anchor_request(target, scope="following", propagation="local_only")
    request["edit"].update(start_time="2099-03-09T16:00:00Z", end_time="2099-03-09T17:30:00Z")
    preview = client.post(path + "-preview", json=request)
    assert preview.status_code == 200, preview.text
    assert client.get(AGENDA).json()["items"] == before
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    accepted = client.post(path, json={**request, "consent_token": preview.json()["consent_token"], "consent": True})
    assert accepted.status_code == 200, accepted.text
    after = client.get(AGENDA).json()["items"]
    assert {k: v for k, v in after[0].items() if k != "projection_revision"} == {
        k: v for k, v in before[0].items() if k != "projection_revision"
    }
    assert all(p["is_virtual"] for p in after)
    assert [p["start_time"] for p in after[1:]] == ["2099-03-09T16:00:00Z", "2099-03-10T16:00:00Z"]
    assert [p["original_start"] for p in after] == [p["original_start"] for p in before]
    assert all(p["title"] == "Chosen occurrence" for p in after[1:])
    assert len(google.traffic) == count
    assert len(client.get("/google-calendar/publications").json()["publications"]) == 1
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    assert client.get("/sessions").json() == []


@pytest.mark.parametrize("change", ["google_version", "native_rule"])
def test_native_anchor_confirmation_rejects_stale_preview_without_capture(google_daemon, change):
    client, google = google_daemon
    _, task, _, first, _ = native_instances(client, google)
    on_demand_instances(client, google, first)
    target = client.get(AGENDA).json()["items"][0]
    path = "/google-calendar/native-occurrences/" + target["id"] + "/edit"
    request = native_anchor_request(target)
    preview = client.post(path + "-preview", json=request)
    assert preview.status_code == 200, preview.text
    if change == "google_version":
        first["etag"] = "independent-new-version"
    else:
        response = client.put("/api/tasks/" + task["id"], json={"recurrence_rrule": "FREQ=DAILY;COUNT=4"})
        assert response.status_code == 200, response.text
    before = client.get(AGENDA).json()["items"]
    response = client.post(path, json={**request, "consent_token": preview.json()["consent_token"], "consent": True})
    assert response.status_code == 409, response.text
    assert client.get(AGENDA).json()["items"] == before
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    assert len(client.get("/google-calendar/publications").json()["publications"]) == 1
    assert not any(r.method == "PATCH" for r in google.traffic)


@pytest.mark.parametrize("mode", ["ambiguous", "cancelled", "wrong_anchor", "failed_page"])
def test_native_anchor_instance_evidence_fails_closed_without_capturing(google_daemon, mode):
    client, google = google_daemon
    _, _, _, first, _ = native_instances(client, google)
    previous = client.app.state.google_calendar_provider.http

    def handle(request):
        if request.method == "GET" and request.url.path.endswith("/instances"):
            google.traffic.append(request)
            if mode == "failed_page":
                if request.url.params.get("pageToken"):
                    return httpx.Response(503, json={"error": "Incomplete instances"})
                return httpx.Response(200, json={"items": [first], "nextPageToken": "more"})
            candidate = dict(first)
            if mode == "cancelled":
                candidate["status"] = "cancelled"
            elif mode == "wrong_anchor":
                candidate["originalStartTime"] = {"dateTime": "2099-03-09T13:00:00Z"}
            return httpx.Response(200, json={"items": [candidate, candidate] if mode == "ambiguous" else [candidate]})
        return previous.send(request)

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
    target = client.get(AGENDA).json()["items"][0]
    before = client.get(AGENDA).json()["items"]
    response = client.post(
        "/google-calendar/native-occurrences/" + target["id"] + "/edit-preview", json=native_anchor_request(target)
    )
    assert response.status_code == (502 if mode == "failed_page" else 409), response.text
    assert client.get(AGENDA).json()["items"] == before
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    assert len(client.get("/google-calendar/publications").json()["publications"]) == 1


@pytest.mark.parametrize("scope,propagation", [("only_this", "both"), ("following", "local_only")])
def test_native_anchor_preview_protects_work_and_existing_native_overrides(google_daemon, scope, propagation):
    client, google = google_daemon
    _, task, _, first, _ = native_instances(client, google)
    on_demand_instances(client, google, first)
    target = client.get(AGENDA).json()["items"][0]
    work = client.post(
        "/recorded-work",
        json={
            "task_id": task["id"],
            "scheduled_session_id": target["id"],
            "expected_projection_revision": target["projection_revision"],
            "start_time": "2000-01-04T14:00:00Z",
            "end_time": "2000-01-04T15:00:00Z",
            "notes": "Keep history",
        },
    )
    assert work.status_code == 201, work.text
    work = client.get("/recorded-work/" + work.json()["id"]).json()
    before = client.get(AGENDA).json()["items"]
    response = client.post(
        "/google-calendar/native-occurrences/" + target["id"] + "/edit-preview",
        json=native_anchor_request(target, scope=scope, propagation=propagation),
    )
    assert response.status_code in (404, 409), response.text
    assert client.get("/recorded-work/" + work["id"]).json() == work
    assert client.get(AGENDA).json()["items"] == before
    assert len(client.get("/google-calendar/publications").json()["publications"]) == 1


def test_native_complete_scan_refuses_unbounded_exception_capture(google_daemon):
    client, google = google_daemon
    _, _, _, first, exceptions = native_instances(client, google)
    bounded_native_provider(client, google, exceptions)
    exceptions.update(
        {
            "exception-" + str(index): {**first, "id": "exception-" + str(index), "summary": "Independent edit"}
            for index in range(501)
        }
    )
    before = client.get(AGENDA).json()["items"]
    assert client.post("/google-calendar/sync").status_code == 200
    assert client.get(AGENDA).json()["items"] == before
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    assert client.get("/google-calendar/roles").json()["destinations"][0]["error_code"] == "google_recurrence_limit"


def test_native_following_preserves_existing_work_override_and_refuses_stale_local_consent(google_daemon):
    client, google = google_daemon
    _, task, _, _, _ = native_instances(client, google)
    before = client.get(AGENDA).json()["items"]
    first, _, third = before
    work = client.post(
        "/recorded-work",
        json={
            "task_id": task["id"],
            "scheduled_session_id": third["id"],
            "expected_projection_revision": third["projection_revision"],
            "start_time": "2000-01-04T14:00:00Z",
            "end_time": "2000-01-04T15:00:00Z",
            "notes": "Existing history",
        },
    )
    assert work.status_code == 201, work.text
    work = client.get("/recorded-work/" + work.json()["id"]).json()
    protected = client.get("/scheduled-sessions/" + work["scheduled_session_id"]).json()
    first = client.get("/scheduled-sessions/" + first["id"]).json()
    assert client.post("/google-calendar/pause").status_code == 200
    traffic = len(google.traffic)
    path = "/google-calendar/native-occurrences/" + first["id"] + "/edit"
    request = native_anchor_request(first, scope="following", propagation="local_only")
    preview = client.post(path + "-preview", json=request)
    assert preview.status_code == 200, preview.text
    # A newly chosen native override invalidates the reviewed dependency set.
    second = client.get(AGENDA).json()["items"][1]
    override = client.put(
        "/scheduled-sessions/" + second["id"],
        json={
            "start_time": "2099-03-09T18:00:00Z",
            "end_time": "2099-03-09T19:00:00Z",
            "expected_projection_revision": second["projection_revision"],
        },
    )
    assert override.status_code == 200, override.text
    stale = client.post(path, json={**request, "consent_token": preview.json()["consent_token"], "consent": True})
    assert stale.status_code == 409, stale.text
    first = client.get("/scheduled-sessions/" + first["id"]).json()
    request = native_anchor_request(first, scope="following", propagation="local_only")
    preview = client.post(path + "-preview", json=request)
    assert preview.status_code == 200, preview.text
    accepted = client.post(path, json={**request, "consent_token": preview.json()["consent_token"], "consent": True})
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["is_virtual"] and accepted.json()["start_time"] == "2099-03-08T16:00:00Z"
    assert client.get("/scheduled-sessions/" + protected["id"]).json() == protected
    assert client.get("/scheduled-sessions/" + override.json()["id"]).json() == override.json()
    assert client.get("/recorded-work/" + work["id"]).json() == work
    assert len(google.traffic) == traffic


def test_native_anchor_following_both_is_explicit_zero_write_refusal(google_daemon):
    client, google = google_daemon
    native_instances(client, google)
    target = client.get(AGENDA).json()["items"][0]
    before = client.get(AGENDA).json()["items"]
    traffic = len(google.traffic)
    path = "/google-calendar/native-occurrences/" + target["id"] + "/edit"
    request = native_anchor_request(target, scope="following", propagation="both")
    response = client.post(path + "-preview", json=request)
    assert response.status_code == 409
    assert response.json()["code"] == "google_recurrence_split_atomicity_unsupported"
    response = client.post(path, json={**request, "consent_token": "no-authority", "consent": True})
    assert response.status_code == 409
    assert response.json()["code"] == "google_recurrence_split_atomicity_unsupported"
    assert client.get(AGENDA).json()["items"] == before
    assert len(google.traffic) == traffic


@pytest.mark.parametrize("scope", ["only_this", "following", "all"])
def test_unchanged_native_following_can_resume_google_at_same_virtual_anchor(google_daemon, scope):
    client, google = google_daemon
    source, _, master, first, exceptions = native_instances(client, google)
    on_demand_instances(client, google, first)
    before = client.get(AGENDA).json()["items"]
    target = before[0]
    path = "/google-calendar/native-occurrences/" + target["id"]
    assert client.post("/google-calendar/pause").status_code == 200
    traffic = len(google.traffic)
    request = native_anchor_request(target, scope="following", propagation="local_only")
    preview = client.post(path + "/edit-preview", json=request)
    assert preview.status_code == 200, preview.text
    assert client.get(AGENDA).json()["items"] == before
    accepted = client.post(
        path + "/edit", json={**request, "consent_token": preview.json()["consent_token"], "consent": True}
    )
    assert accepted.status_code == 200, accepted.text
    local = client.get(AGENDA).json()["items"]
    assert all(p["is_virtual"] and p["title"] == "Chosen occurrence" for p in local)
    assert len(google.traffic) == traffic
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    publications = client.get("/google-calendar/publications").json()
    paused = client.post(path + "/use-google-preview?scope=" + scope)
    assert paused.status_code == 409, paused.text
    assert len(google.traffic) == traffic
    assert client.post("/google-calendar/resume").status_code == 200
    assert client.post("/google-calendar/sync").status_code == 200
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    preview = client.post(path + "/use-google-preview?scope=" + scope)
    assert preview.status_code == 200, preview.text
    assert preview.json()["google"]["time"] == ["2099-03-08T13:00:00+00:00", "2099-03-08T14:00:00+00:00"]
    assert client.get(AGENDA).json()["items"] == local
    assert client.get("/google-calendar/publications").json() == publications
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    consent = {"scope": scope, "consent_token": preview.json()["consent_token"], "consent": True}
    restored = client.post(path + "/use-google", json=consent)
    assert restored.status_code == 200, restored.text
    assert restored.json()["is_virtual"] and restored.json()["start_time"] == "2099-03-08T13:00:00Z"
    after = client.get(AGENDA).json()["items"]
    expected = [before[0], *local[1:]] if scope == "only_this" else before
    assert [{k: v for k, v in p.items() if k != "projection_revision"} for p in after] == [
        {k: v for k, v in p.items() if k != "projection_revision"} for p in expected
    ]
    assert client.post(path + "/use-google", json=consent).status_code == 409
    assert google.events[source["calendar_id"]] == [master]
    assert not any(r.method in ("PATCH", "DELETE") for r in google.traffic)
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    request = native_anchor_request(after[0])
    preview = client.post(path + "/edit-preview", json=request)
    assert preview.status_code == 200, preview.text
    edited = client.post(
        path + "/edit", json={**request, "consent_token": preview.json()["consent_token"], "consent": True}
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["original_start"] == "2099-03-08T13:00:00Z"
    exceptions[first["id"]] = first
    assert client.post("/google-calendar/sync").status_code == 200
    assert len([r for r in google.traffic if r.method == "PATCH"]) == 1
    assert first["start"]["dateTime"] == "2099-03-08T16:00:00+00:00"
    assert client.get("/sessions").json() == []


def paused_native_following(client, target, **changes):
    assert client.post("/google-calendar/pause").status_code == 200
    path = "/google-calendar/native-occurrences/" + target["id"]
    request = native_anchor_request(target, scope="following", propagation="local_only")
    request["edit"].update(changes)
    preview = client.post(path + "/edit-preview", json=request)
    assert preview.status_code == 200, preview.text
    applied = client.post(
        path + "/edit", json={**request, "consent_token": preview.json()["consent_token"], "consent": True}
    )
    assert applied.status_code == 200, applied.text
    return path


def test_native_anchor_reset_preserves_outside_policy_and_captured_originals_and_work(google_daemon):
    client, google = google_daemon
    _, task, _, first, _ = native_instances(client, google)
    before = client.get(AGENDA).json()["items"]
    paused_native_following(client, before[0], title="Earlier private range")
    second = client.get("/scheduled-sessions/" + before[1]["id"]).json()
    path = paused_native_following(
        client,
        second,
        title="Later private range",
        start_time="2099-03-09T18:00:00Z",
        end_time="2099-03-09T19:00:00Z",
    )
    third = client.get("/scheduled-sessions/" + before[2]["id"]).json()
    recorded = client.post(
        "/recorded-work",
        json={
            "task_id": task["id"],
            "scheduled_session_id": third["id"],
            "expected_projection_revision": third["projection_revision"],
            "start_time": "2000-01-04T14:00:00Z",
            "end_time": "2000-01-04T15:00:00Z",
            "notes": "Keep work",
        },
    )
    assert recorded.status_code == 201, recorded.text
    work = client.get("/recorded-work/" + recorded.json()["id"]).json()
    captured = client.get("/scheduled-sessions/" + work["scheduled_session_id"]).json()
    assert captured["start_time"] == "2099-03-10T18:00:00Z"
    assert captured["original_start"] == "2099-03-10T13:00:00Z"
    first.update(
        id=first["id"].replace("20990308", "20990309"),
        originalStartTime={"dateTime": "2099-03-09T13:00:00Z"},
        start={"dateTime": "2099-03-09T13:00:00Z"},
        end={"dateTime": "2099-03-09T14:00:00Z"},
    )
    on_demand_instances(client, google, first)
    assert client.post("/google-calendar/resume").status_code == 200
    assert client.post("/google-calendar/sync").status_code == 200
    local = client.get(AGENDA).json()["items"]
    preview = client.post(path + "/use-google-preview?scope=following")
    assert preview.status_code == 200, preview.text
    assert preview.json()["native_scope"]["preserved_exceptions"]
    assert client.get(AGENDA).json()["items"] == local
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    response = client.post(
        path + "/use-google",
        json={
            "scope": "following",
            "consent_token": preview.json()["consent_token"],
            "consent": True,
        },
    )
    assert response.status_code == 200, response.text
    assert response.json()["start_time"] == "2099-03-09T13:00:00Z"
    earlier = client.get("/scheduled-sessions/" + before[0]["id"]).json()
    assert earlier["title"] == "Earlier private range" and earlier["start_time"] == "2099-03-08T16:00:00Z"
    assert client.get("/scheduled-sessions/" + captured["id"]).json() == captured
    assert client.get("/recorded-work/" + work["id"]).json() == work
    assert not any(r.method in ("PATCH", "DELETE") for r in google.traffic)


@pytest.mark.parametrize(
    "change",
    [
        "instance_version",
        "instance_identity",
        "master_version",
        "master_change",
        "native_rule",
        "private_overlay",
        "capture_work",
        "timer",
        "disable",
        "replace",
        "disconnect",
        "account",
        "ownership",
        "scope",
        "consent",
    ],
)
def test_native_anchor_reset_revalidates_exact_versions_authority_and_protected_dependencies(
    google_daemon, clock, change
):
    client, google = google_daemon
    source, task, master, first, _ = native_instances(client, google)
    on_demand_instances(client, google, first)
    target = client.get(AGENDA).json()["items"][0]
    path = paused_native_following(client, target)
    assert client.post("/google-calendar/resume").status_code == 200
    assert client.post("/google-calendar/sync").status_code == 200
    preview = client.post(path + "/use-google-preview?scope=following")
    assert preview.status_code == 200, preview.text
    consent = {"scope": "following", "consent_token": preview.json()["consent_token"], "consent": True}
    if change == "instance_version":
        first["etag"] = "newer-instance"
    elif change == "instance_identity":
        first["id"] = "different-instance"
    elif change == "master_version":
        master["etag"] = "newer-master"
    elif change == "master_change":
        master.update(etag="changed-master", summary="Needs master review")
    elif change == "native_rule":
        assert (
            client.put("/api/tasks/" + task["id"], json={"recurrence_rrule": "FREQ=DAILY;COUNT=4"}).status_code == 200
        )
    elif change == "private_overlay":
        current = client.get("/scheduled-sessions/" + target["id"]).json()
        paused_native_following(client, current, title="New private choice")
        assert client.post("/google-calendar/resume").status_code == 200
        assert client.post("/google-calendar/sync").status_code == 200
    elif change == "capture_work":
        current = client.get("/scheduled-sessions/" + target["id"]).json()
        result = client.post(
            "/recorded-work",
            json={
                "task_id": task["id"],
                "scheduled_session_id": target["id"],
                "expected_projection_revision": current["projection_revision"],
                "start_time": "2000-01-04T14:00:00Z",
                "end_time": "2000-01-04T15:00:00Z",
            },
        )
        assert result.status_code == 201, result.text
    elif change == "timer":
        from test_stop_review_67 import post

        post(client, "/timers", task_id=task["id"])
    elif change == "disable":
        assert client.delete("/google-calendar/roles/plans").status_code == 200
    elif change == "replace":
        confirm_series(client, source, [])
    elif change == "disconnect":
        assert client.post("/google-calendar/disconnect").status_code == 200
    elif change == "account":
        from test_google_calendar_api import connect

        assert client.post("/google-calendar/disconnect").status_code == 200
        previous = client.app.state.google_calendar_provider.http

        def handle(request):
            if request.url.path == "/v1/userinfo":
                google.traffic.append(request)
                return httpx.Response(200, json={"sub": "different-account", "email": "other@example.test"})
            return previous.send(request)

        client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
        connect(client)
    elif change == "ownership":
        next(c for c in google.calendars if c["id"] == source["calendar_id"])["accessRole"] = "reader"
    elif change == "scope":
        consent["scope"] = "all"
    else:
        consent["consent"] = False
    before = client.get(AGENDA).json()["items"]
    history = client.get("/sessions").json()
    publications = client.get("/google-calendar/publications").json()
    timers = client.get("/timers").json()
    response = client.post(path + "/use-google", json=consent)
    expected_status = {"consent": 400, "ownership": 502, "capture_work": 404}.get(change, 409)
    assert response.status_code == expected_status, response.text
    if change == "capture_work":
        # Recording captures a real plan/override, so the reviewed virtual identity no longer exists.
        assert response.json() == {"detail": "Occurrence #" + target["id"] + " not found."}
    assert client.get(AGENDA).json()["items"] == before
    assert client.get("/sessions").json() == history
    assert client.get("/timers").json() == timers
    assert client.get("/google-calendar/publications").json() == publications
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    assert not any(r.method in ("PATCH", "DELETE") for r in google.traffic)


@pytest.mark.parametrize("mode", ["wrong_master_identity", "missing_master_version", "read_only", "wrong_anchor"])
def test_native_anchor_reset_preview_refuses_unverifiable_google_identity_or_shape(google_daemon, mode):
    client, google = google_daemon
    _, _, master, first, _ = native_instances(client, google)
    target = client.get(AGENDA).json()["items"][0]
    path = paused_native_following(client, target)
    on_demand_instances(client, google, first)
    assert client.post("/google-calendar/resume").status_code == 200
    assert client.post("/google-calendar/sync").status_code == 200
    previous = client.app.state.google_calendar_provider.http

    def handle(request):
        response = previous.send(request)
        if request.method == "GET" and unquote(request.url.path).endswith("/" + master["id"]):
            value = response.json()
            if mode == "wrong_master_identity":
                value["id"] = "other-master"
            elif mode == "missing_master_version":
                value.pop("etag", None)
            return httpx.Response(200, json=value)
        if request.method == "GET" and request.url.path.endswith("/instances"):
            value = response.json()
            if mode == "read_only":
                value["items"][0].update(start={"date": "2099-03-08"}, end={"date": "2099-03-09"})
            elif mode == "wrong_anchor":
                value["items"][0]["originalStartTime"] = {"dateTime": "2099-03-09T13:00:00Z"}
            return httpx.Response(200, json=value)
        return response

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
    before = client.get(AGENDA).json()["items"]
    preview = client.post(path + "/use-google-preview?scope=following")
    assert preview.status_code == 409, preview.text
    assert client.get(AGENDA).json()["items"] == before
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    assert not any(r.method in ("PATCH", "DELETE") for r in google.traffic)


def test_native_anchor_reset_waits_for_accepted_saved_correction_before_replacing_policy(google_daemon):
    from sqlalchemy import event
    from sqlalchemy.exc import OperationalError

    import timetrace.db.session as storage

    client, google = google_daemon
    _, task, _, first, _ = native_instances(client, google)
    target = client.get(AGENDA).json()["items"][0]
    path = paused_native_following(client, target)
    on_demand_instances(client, google, first)
    work = client.post(
        "/recorded-work",
        json={
            "task_id": task["id"],
            "start_time": "2000-01-04T14:00:00Z",
            "end_time": "2000-01-04T15:00:00Z",
            "notes": "Keep correction intent",
        },
    )
    assert work.status_code == 201, work.text
    work = client.get("/recorded-work/" + work.json()["id"]).json()
    assert client.post("/timers/correction-initialize", json={"operation_id": "init-reset"}).status_code == 200
    assert client.post("/google-calendar/resume").status_code == 200
    assert client.post("/google-calendar/sync").status_code == 200
    observed = client.post(path + "/use-google-preview?scope=following")
    assert observed.status_code == 200, observed.text
    correction_path = "/recorded-work/" + work["id"] + "/correction"
    correction = client.post(
        correction_path + "-preview",
        json={
            "target": {"kind": "saved", "work_id": work["id"], "expected_revision": work["revision"]},
            "change": {"kind": "step_start", "credited_delta_seconds": 300},
        },
    )
    assert correction.status_code == 200, correction.text
    payload = {"operation_id": "correct-before-reset", "preview": correction.json()}

    def disk_failure(connection):
        raise OperationalError("synthetic SQLite commit failure", {}, Exception("disk unavailable"))

    event.listen(storage.engine, "commit", disk_failure)
    try:
        failed = client.post(correction_path, json=payload)
        assert failed.status_code == 409, failed.text
    finally:
        event.remove(storage.engine, "commit", disk_failure)
    assert client.get("/operations/correct-before-reset").json()["status"] == "pending_reconciliation"
    before = client.get(AGENDA).json()["items"]
    publications = client.get("/google-calendar/publications").json()
    refused = client.post(
        path + "/use-google",
        json={"scope": "following", "consent_token": observed.json()["consent_token"], "consent": True},
    )
    assert refused.status_code == 409, refused.text
    assert refused.json()["code"] == "correction_pending"
    assert client.get(AGENDA).json()["items"] == before
    assert client.get("/recorded-work/" + work["id"]).json() == work
    assert client.get("/google-calendar/publications").json() == publications
    assert client.get("/google-calendar/recurring-plans").json() == {"occurrences": []}
    assert not any(r.method in ("PATCH", "DELETE") for r in google.traffic)
    recovered = client.post(correction_path, json=payload)
    assert recovered.status_code == 200, recovered.text
    corrected = client.get("/recorded-work/" + work["id"]).json()
    assert corrected["start_time"] == "2000-01-04T13:55:00Z"
    observed = client.post(path + "/use-google-preview?scope=following")
    assert observed.status_code == 200, observed.text
    restored = client.post(
        path + "/use-google",
        json={"scope": "following", "consent_token": observed.json()["consent_token"], "consent": True},
    )
    assert restored.status_code == 200, restored.text
    assert restored.json()["is_virtual"] and restored.json()["start_time"] == target["original_start"]
    assert client.get("/recorded-work/" + work["id"]).json() == corrected


def test_unchanged_native_anchor_local_policy_and_google_reset_survive_interpreter_restarts(tmp_path, google_daemon):
    from process_test_support import environment, run

    env = {**environment(tmp_path), "TIMETRACE_IDLE_DETECTION_ENABLED": "true"}
    setup = """
import sys, json
sys.path.insert(0, 'tests')
from datetime import UTC, datetime
import httpx
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime
from test_google_calendar_plan_sync import fake_writes
from test_google_calendar_native_instances import (
    AGENDA, native_instances, paused_native_following, on_demand_instances, native_anchor_request)
from test_google_calendar_series import expanded_google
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
    run(
        setup
        + """
with client:
    source, task, master, first, _ = native_instances(client, fake)
    before = client.get(AGENDA).json()['items']
    path = paused_native_following(client, before[0])
    local = client.get(AGENDA).json()['items']
    (root / 'provider.json').write_text(json.dumps(fake.events))
    (root / 'expected.json').write_text(json.dumps({
        'before': before, 'local': local, 'path': path, 'first': first}))
""",
        env,
    )
    run(
        setup
        + """
expected = json.loads((root / 'expected.json').read_text())
fake.events = json.loads((root / 'provider.json').read_text())
fake_writes(client, fake)
expanded_google(client, fake)
on_demand_instances(client, fake, expected['first'])
with client:
    assert client.get('/google-calendar/status').json()['paused']
    assert client.get(AGENDA).json()['items'] == expected['local']
    assert fake.traffic == []
    assert client.post('/google-calendar/resume').status_code == 200
    assert client.post('/google-calendar/sync').status_code == 200
    path = expected['path']
    preview = client.post(path + '/use-google-preview?scope=following')
    assert preview.status_code == 200, preview.text
    assert client.get(AGENDA).json()['items'] == expected['local']
    result = client.post(path + '/use-google', json={
        'scope': 'following', 'consent_token': preview.json()['consent_token'], 'consent': True})
    assert result.status_code == 200, result.text
    assert result.json()['is_virtual']
    after = client.get(AGENDA).json()['items']
    assert [p['start_time'] for p in after] == [p['start_time'] for p in expected['before']]
    assert client.get('/google-calendar/recurring-plans').json() == {'occurrences': []}
    assert not any(r.method in ('POST', 'PATCH', 'DELETE') and '/events' in r.url.path for r in fake.traffic)
    assert client.post('/google-calendar/pause').status_code == 200
    (root / 'restored.json').write_text(json.dumps(after))
""",
        env,
    )
    run(
        setup
        + """
with client:
    assert client.get('/google-calendar/status').json()['paused']
    assert client.get(AGENDA).json()['items'] == json.loads((root / 'restored.json').read_text())
    assert client.get('/google-calendar/recurring-plans').json() == {'occurrences': []}
    assert client.get('/sessions').json() == []
    assert fake.traffic == []
""",
        env,
    )
