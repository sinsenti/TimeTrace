"""#105/#106 handoff: reused work keeps one lifecycle identity and native credit."""

from test_google_calendar_api import google_daemon as google_daemon
from test_google_work_lifecycle import confirm, review
from test_google_work_overlap import approve, native_work, selected_preview
from test_google_work_review import entries, setup_work, total, work_event


def test_google_work_lifecycle_after_overlap_reuse_keeps_selected_identity_and_other_copy(google_daemon):
    client, google = google_daemon
    source = setup_work(client, google)
    work = native_work(
        client,
        notes="<b>Entry note, not instructions</b>",
        start_time="2026-01-01T09:00:00Z",
        end_time="2026-01-01T09:30:00Z",
    )
    google.events[source["calendar_id"]] = [work_event()]
    assert client.post("/google-calendar/sync").status_code == 200
    first = entries(client)[0]
    choice = {"action": "reuse", "reuse_work_id": work["id"]}
    first_review = selected_preview(client, first, **choice)
    first_result = approve(client, first, first_review, **choice)
    assert first_result.status_code == 200, first_result.text

    spare = google.events[source["calendar_id"]][0].copy()
    selected = work_event("selected-copy")
    google.events[source["calendar_id"]].append(selected)
    assert client.post("/google-calendar/sync").status_code == 200
    second = next(p for p in entries(client) if p["event_id"] == "selected-copy")
    choice["link_choice"] = "use_proposal_copy"
    second_review = selected_preview(client, second, **choice)
    assert second_review["blocked"] == []
    second_result = approve(client, second, second_review, **choice)
    assert second_result.status_code == 200, second_result.text
    links = client.get("/google-calendar/publications").json()["publications"]
    assert len(links) == 1
    link = links[0]
    assert link["event_id"] == "selected-copy" and link["work_id"] == work["id"]
    native = client.get(f"/recorded-work/{work['id']}").json()
    credit = total(client)

    selected.update(description="Reviewed selected-copy note", etag="selected-edit")
    assert client.post("/google-calendar/sync").status_code == 200
    assert client.get(f"/recorded-work/{work['id']}").json() == native
    observed = review(client, link)
    assert observed["google"]["notes"] == "Reviewed selected-copy note"
    accepted = confirm(client, link, observed)
    assert accepted.status_code == 200, accepted.text
    assert confirm(client, link, observed).json() == accepted.json()
    assert client.get(f"/recorded-work/{work['id']}").json()["notes"] == "Reviewed selected-copy note"
    assert total(client) == credit
    assert google.events[source["calendar_id"]][0] == spare

    google.events[source["calendar_id"]].remove(selected)
    assert client.post("/google-calendar/sync").status_code == 200
    links = client.get("/google-calendar/publications").json()["publications"]
    assert len(links) == 1 and links[0]["state"] == "removed"
    assert client.post("/google-calendar/sync").status_code == 200
    assert google.events[source["calendar_id"]] == [spare]
    assert len(client.get("/sessions").json()) == 1 and total(client) == credit
    assert approve(client, second, second_review, **choice).json() == second_result.json()
    assert not [r for r in google.traffic if r.method != "GET" and "/calendar/v3/" in r.url.path]
