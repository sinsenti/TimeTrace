"""Revision preview at the actual daemon's browser/API boundaries."""


def test_unbuilt_revision_preview_hands_off_exact_day_and_entry(client, tmp_path, monkeypatch):
    monkeypatch.setattr("timetrace.interfaces.api.routers.web.STATIC_DIR", str(tmp_path))
    query = "date=2026-10-25&tab=sessions&session=01900000-0000-7000-8000-000000000001"

    response = client.get(f"/revision-preview?{query}")
    assert response.status_code == 503
    assert f'href="/revision?{query.replace("&", "&amp;")}"' in response.text
    assert 'id="day_review_date_input"' in client.get(f"/revision?{query}").text


def test_day_review_and_rating_retry_keep_independent_local_date_identities(client):
    first, second = "2000-10-28", "2000-10-29"
    scale = client.post(
        "/rating-definitions", json={"name": "Retrospective quality", "target_type": "day", "max_score": 5}
    ).json()
    for date, notes, score in [(first, "Other day", 1), (second, "Selected day", 4)]:
        assert client.post("/revision/day-review", json={"date_str": date, "notes": notes}).is_success
        result = client.post(
            "/rating-entries",
            json={"target_type": "day", "target_id": date, "rating_definition_id": scale["id"], "score": score},
        )
        assert result.is_success
    query = {"date_str": second}
    before = client.get("/revision/day-summary", params=query).json()
    original_day = before["day_review"]["id"]
    original_rating = before["custom_ratings"][0]["id"]
    dismissed = client.post(
        "/revision/day-review", json={"date_str": second, "notes": "Selected day edited", "review_skipped": True}
    ).json()
    assert dismissed["id"] == original_day
    base = {"target_type": "day", "target_id": second, "rating_definition_id": scale["id"]}
    assert client.post("/rating-entries", json={**base, "score": 6}).status_code == 400
    assert client.post("/rating-entries", json={**base, "score": 5}).json()["id"] == original_rating
    after = client.get("/revision/day-summary", params=query).json()
    assert (after["day_review"]["notes"], after["day_review"]["review_skipped"]) == ("Selected day edited", True)
    assert [(entry["id"], entry["score"]) for entry in after["custom_ratings"]] == [(original_rating, 5)]
    unaffected = client.get("/revision/day-summary", params={"date_str": first}).json()
    assert unaffected["day_review"]["notes"] == "Other day"
    assert [entry["score"] for entry in unaffected["custom_ratings"]] == [1]


def test_revision_preserves_typed_work_ownership_when_loading_linked_notes(client):
    task = client.post("/api/tasks", json={"title": "Synthetic linked task"}).json()
    interval = {"start_time": "2000-10-29T11:00:00Z", "end_time": "2000-10-29T11:30:00Z"}
    plan = client.post("/scheduled-sessions", json={**interval, "task_id": task["id"]}).json()
    work = client.post(
        "/recorded-work",
        json={
            **interval,
            "task_id": task["id"],
            "scheduled_session_id": plan["id"],
            "expected_plan_revision": plan["revision"],
            "notes": "Typed work note",
        },
    ).json()
    read = client.get(f"/recorded-work/{work['id']}").json()
    assert (read["task_id"], read["scheduled_session_id"], read["notes"]) == (task["id"], plan["id"], "Typed work note")
    response = client.put(f"/sessions/{work['id']}", json={"notes": "Wrong owner", "review_skipped": True})
    assert (response.status_code, response.json()["code"]) == (409, "typed_session_unsupported")
    assert client.get(f"/recorded-work/{work['id']}").json() == read
