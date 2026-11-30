"""#102 split safety: complete enumeration is not an atomic exception-set fence."""

from copy import deepcopy

import httpx
import pytest
from test_google_calendar_api import google_daemon as google_daemon
from test_google_calendar_plan_sync import event, setup_plans
from test_google_calendar_recurrence import capture, recurring
from test_google_calendar_series import expanded_google, native_link


@pytest.mark.parametrize("origin", ["native", "google"])
@pytest.mark.parametrize("concurrent_exception", [None, "moved", "cancelled"])
def test_following_refuses_without_atomic_exception_fence_even_after_complete_clean_scan(
    google_daemon, origin, concurrent_exception
):
    client, google = google_daemon
    if origin == "native":
        source, _, link = native_link(client, google)
        path = "/google-calendar/series/" + link["id"] + "/edit"
        request = {"changes": {"title": "Tail only"}}
    else:
        source = setup_plans(client, google)
        master = event("following-series", recurrence=["RRULE:FREQ=DAILY;COUNT=3"])
        master["start"]["timeZone"] = master["end"]["timeZone"] = "UTC"
        google.events[source["calendar_id"]] = [master]
        expanded_google(client, google)
        expanded = client.app.state.google_calendar_provider.http

        def bounded_cache(outgoing):
            response = expanded.send(outgoing)
            if (
                outgoing.method == "GET"
                and outgoing.url.path.endswith("/events")
                and (outgoing.url.params.get("singleEvents") == "true")
            ):
                value = response.json()
                value["items"] = value["items"][:2]
                return httpx.Response(response.status_code, json=value)
            return response

        client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(bounded_cache))
        assert client.post("/google-calendar/sync").status_code == 200
        item = sorted(recurring(client), key=lambda row: row["occurrence_start"])[1]
        plan = capture(client, item)
        path = "/google-calendar/recurring-plans/" + item["id"] + "/edit"
        request = {
            "edit": {
                "start_time": plan["start_time"],
                "end_time": plan["end_time"],
                "expected_revision": plan["revision"],
                "title": "Tail only",
            }
        }
    master = google.events[source["calendar_id"]][0]
    original_master = deepcopy(master)
    provider = client.app.state.google_calendar_provider
    previous = provider.http
    pages = []
    exception = {
        "id": master["id"] + "_20990310T130000Z",
        "recurringEventId": master["id"],
        "originalStartTime": {"dateTime": "2099-03-10T13:00:00Z"},
        "etag": "independent-instance-v1",
        **(
            {"status": "cancelled"}
            if concurrent_exception == "cancelled"
            else {
                "status": "confirmed",
                "start": {"dateTime": "2100-01-01T13:00:00Z"},
                "end": {"dateTime": "2100-01-01T14:00:00Z"},
            }
        ),
    }

    def complete_scan(outgoing):
        if (
            outgoing.method == "GET"
            and outgoing.url.path.endswith("/events")
            and (outgoing.url.params.get("singleEvents") == "false")
        ):
            google.traffic.append(outgoing)
            assert "timeMin" not in outgoing.url.params and "timeMax" not in outgoing.url.params
            page = outgoing.url.params.get("pageToken")
            pages.append(page)
            if page is None:
                return httpx.Response(200, json={"items": [deepcopy(master)], "nextPageToken": "last"})
            assert page == "last"
            return httpx.Response(200, json={"items": [], "nextSyncToken": "complete-clean-set"})
        return previous.send(outgoing)

    provider.http = httpx.Client(transport=httpx.MockTransport(complete_scan))
    preview = client.post(path + "-preview", json={**request, "scope": "all", "propagation": "both"})
    assert preview.status_code == 200, preview.text
    assert pages == [None, "last"]
    assert master == original_master
    # Google-side edit after the complete consent snapshot, just before the following
    # request. This instance was not in the bounded cache and has its own version.
    if concurrent_exception:
        google.events[source["calendar_id"]].append(exception)
        assert all(row["event_id"] != exception["id"] for row in recurring(client))
        assert master["etag"] == original_master["etag"]
    # The full scan, current master ETag and a valid broad consent token do not grant
    # authority to truncate a series or replace its independently editable instances.
    work = client.post(
        "/recorded-work",
        json={"start_time": "2000-01-01T10:00:00Z", "end_time": "2000-01-01T10:20:00Z"},
    )
    assert work.status_code == 201, work.text
    urls = [
        "/api/tasks?status=all",
        "/sessions",
        "/recorded-work/" + work.json()["id"],
        "/google-calendar/publications",
        "/agenda?start=2099-03-08T00:00:00Z&end=2099-03-11T00:00:00Z",
    ]

    def native_reads():
        result = {}
        for url in urls:
            response = client.get(url)
            assert response.status_code == 200, response.text
            result[url] = response.json()["items"] if url.startswith("/agenda?") else response.json()
        return result

    before = native_reads()
    traffic = len(google.traffic)
    following = {**request, "scope": "following", "propagation": "both"}
    refused_preview = client.post(path + "-preview", json=following)
    refused_confirm = client.post(
        path,
        json={**following, "consent_token": preview.json()["consent_token"], "consent": True},
    )
    for response in (refused_preview, refused_confirm):
        assert response.status_code == 409, response.text
        assert response.json()["code"] == "google_recurrence_split_atomicity_unsupported"
    assert native_reads() == before
    assert master == original_master
    assert len(google.traffic) == traffic  # Refusal needs neither another scan nor any provider write.


def test_google_performed_split_reviews_predecessor_and_keeps_successor_taskless_without_lineage(google_daemon):
    from test_google_calendar_series import create_series

    client, google = google_daemon
    source = setup_plans(client, google)
    master = event("predecessor", recurrence=["RRULE:FREQ=DAILY;COUNT=3"])
    master["start"]["timeZone"] = master["end"]["timeZone"] = "UTC"
    google.events[source["calendar_id"]] = [master]
    expanded_google(client, google)
    expanded = client.app.state.google_calendar_provider.http
    delivered = set()

    def split_feed(request):
        response = expanded.send(request)
        if (
            request.method == "GET"
            and request.url.path.endswith("/events")
            and request.url.params.get("singleEvents") == "true"
        ):
            value = response.json()
            current = {item["id"] for item in value["items"]}
            value["items"].extend({"id": identity, "status": "cancelled"} for identity in sorted(delivered - current))
            delivered.clear()
            delivered.update(current)
            return httpx.Response(response.status_code, json=value)
        return response

    client.app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(split_feed))
    assert client.post("/google-calendar/sync").status_code == 200
    items = sorted(recurring(client), key=lambda row: row["occurrence_start"])
    task = create_series(client)
    agenda = client.get("/agenda?start=2099-03-08T00:00:00Z&end=2099-03-11T00:00:00Z").json()["items"]
    projection = next(item for item in agenda if item.get("task_id") == task["id"])
    native = capture(
        client,
        items[0],
        native_occurrence_id=projection["id"],
        expected_projection_revision=projection["projection_revision"],
    )
    captured = capture(client, items[1])
    history = client.post(
        "/sessions",
        json={"task_id": task["id"], "start_time": "2000-01-01T10:00:00Z", "end_time": "2000-01-01T10:10:00Z"},
    )
    assert history.status_code == 201, history.text
    work = client.post(
        "/recorded-work",
        json={"task_id": task["id"], "start_time": "2000-01-01T11:00:00Z", "end_time": "2000-01-01T11:20:00Z"},
    )
    assert work.status_code == 201, work.text
    preserved_urls = [
        "/api/tasks?status=all",
        "/sessions",
        "/recorded-work/" + work.json()["id"],
        "/api/tasks/" + task["id"] + "/stats",
        "/scheduled-sessions/" + native["id"],
    ]
    preserved = {url: client.get(url).json() for url in preserved_urls}
    traffic = len(google.traffic)
    # Google truncates the predecessor and creates an unrelated resource. The daemon
    # must not infer a task/series link from their matching text or adjacent anchors.
    master.update(recurrence=["RRULE:FREQ=DAILY;COUNT=2"], summary="Reviewed predecessor", etag="split-v2")
    successor = event(
        "successor",
        recurrence=["RRULE:FREQ=DAILY;COUNT=1"],
        summary="Reviewed predecessor",
        start={"dateTime": "2099-03-10T16:00:00Z", "timeZone": "UTC"},
        end={"dateTime": "2099-03-10T17:00:00Z", "timeZone": "UTC"},
    )
    google.events[source["calendar_id"]].append(successor)
    assert client.post("/google-calendar/sync").status_code == 200
    reviews = client.get("/google-calendar/plan-reviews").json()["reviews"]
    assert any(review["plan_id"] == captured["id"] for review in reviews), reviews
    assert client.get("/scheduled-sessions/" + captured["id"]).json() == captured
    observed = recurring(client)
    assert {item["event_id"] for item in observed} == {
        "predecessor_20990308T130000Z",
        "predecessor_20990309T130000Z",
        "successor_20990310T160000Z",
    }
    tail = next(item for item in observed if item["master_id"] == "successor")
    assert tail["task_id"] is None and tail["native_plan_id"] is None and tail["read_only_reason"] is None
    assert tail["start_time"] == "2099-03-10T16:00:00Z"
    displayed = client.get("/agenda?start=2099-03-10T00:00:00Z&end=2099-03-11T00:00:00Z").json()["items"]
    successor_plan = next(item for item in displayed if item["id"] == "gplan:" + tail["id"])
    assert successor_plan["provider_backed"] is True and successor_plan["task_id"] is None
    assert successor_plan["capture_occurrence_id"] == tail["id"]
    path = "/google-calendar/recurring-plans/" + items[1]["id"] + "/master-review"
    preview = client.post(path + "-preview")
    assert preview.status_code == 200, preview.text
    assert preview.json()["master"]["recurrence"] == ["RRULE:FREQ=DAILY;COUNT=2"]
    assert preview.json()["changes"] == {"title": "Reviewed predecessor"}
    assert {item["row"]["id"] for item in preview.json()["affected"]} == {items[1]["id"]}
    accepted = client.post(path, json={"consent_token": preview.json()["consent_token"], "consent": True})
    assert accepted.status_code == 200, accepted.text
    changed = client.get("/scheduled-sessions/" + captured["id"]).json()
    assert changed["title"] == "Reviewed predecessor" and changed["task_id"] is None
    assert changed["start_time"] == changed["original_start"] == "2099-03-09T13:00:00Z"
    assert {url: client.get(url).json() for url in preserved_urls} == preserved
    assert next(item for item in recurring(client) if item["master_id"] == "successor") == tail
    # The native override remains private; broad consent must not resolve its
    # separate review by silently replacing its fields or transfer its task.
    assert {review["plan_id"] for review in client.get("/google-calendar/plan-reviews").json()["reviews"]} == {
        native["id"]
    }
    assert not any(request.method in ("POST", "PATCH", "DELETE") for request in google.traffic[traffic:])


@pytest.mark.parametrize(
    ("rule", "reason"),
    [
        ("FREQ=DAILY;COUNT=4", "google_recurrence_anchor_mapping_unsupported"),
        ("FREQ=DAILY;INTERVAL=2;COUNT=2", "google_recurrence_anchor_mapping_unsupported"),
        ("FREQ=HOURLY;COUNT=2", "google_recurrence_rule_unsupported"),
    ],
)
def test_google_master_review_does_not_treat_other_rule_changes_as_count_reduction(google_daemon, rule, reason):
    client, google = google_daemon
    source = setup_plans(client, google)
    master = event("predecessor", recurrence=["RRULE:FREQ=DAILY;COUNT=3"])
    master["start"]["timeZone"] = master["end"]["timeZone"] = "UTC"
    google.events[source["calendar_id"]] = [master]
    expanded_google(client, google)
    assert client.post("/google-calendar/sync").status_code == 200
    item = min(recurring(client), key=lambda row: row["occurrence_start"])
    plan = capture(client, item)
    master.update(recurrence=["RRULE:" + rule], summary="Changed rule", etag="rule-v2")
    before = len(google.traffic)
    assert client.post("/google-calendar/sync").status_code == 200
    observed = next(row for row in recurring(client) if row["id"] == item["id"])
    if rule.startswith("FREQ=HOURLY"):
        assert observed["read_only_reason"] == "google_recurrence_rule_unsupported"
    preview = client.post("/google-calendar/recurring-plans/" + item["id"] + "/master-review-preview")
    assert preview.status_code == 409 and preview.json()["code"] == reason, preview.text
    assert client.get("/scheduled-sessions/" + plan["id"]).json() == plan
    assert any(
        review["plan_id"] == plan["id"] for review in client.get("/google-calendar/plan-reviews").json()["reviews"]
    )
    assert not any(request.method in ("POST", "PATCH", "DELETE") for request in google.traffic[before:])
