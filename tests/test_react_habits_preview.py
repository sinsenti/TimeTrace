def test_unbuilt_habits_preview_links_to_the_unchanged_current_page(client, tmp_path, monkeypatch):
    monkeypatch.setattr("timetrace.interfaces.api.routers.web.STATIC_DIR", str(tmp_path))

    preview = client.get("/habits-preview")
    assert preview.status_code == 503
    assert 'href="/habits-view"' in preview.text
    assert 'id="habit_cards"' in client.get("/habits-view").text


def test_built_habits_preview_serves_the_shared_entry_without_replacing_the_current_page(client, tmp_path, monkeypatch):
    monkeypatch.setattr("timetrace.interfaces.api.routers.web.STATIC_DIR", str(tmp_path))
    bundle = tmp_path / "react-agenda"
    bundle.mkdir()
    entry = '<script type="module" src="/static/react-agenda/index.js"></script>'
    (bundle / "index.html").write_text(entry)

    preview = client.get("/habits-preview")
    assert preview.status_code == 200
    assert preview.text == entry
    assert preview.headers["cache-control"] == "no-cache"
    assert 'id="habit_cards"' in client.get("/habits-view").text


def test_habit_log_receipts_keep_exact_old_day_identity_outside_the_list_window(client):
    created = client.post("/habits", json={"name": "Historical habit", "habit_type": "numeric", "target_value": 5})
    assert created.status_code == 201
    habit_id = created.json()["id"]
    endpoint = f"/habits/{habit_id}/log"
    old_day = "2000-02-29"
    prior_day = "2000-02-28"
    client.post(endpoint, json={"date_str": prior_day, "set_value": 7}).raise_for_status()
    created_log = client.post(endpoint, json={"date_str": old_day, "set_value": 2.5})
    created_log.raise_for_status()
    updated = client.post(endpoint, json={"date_str": old_day, "set_value": 0})
    updated.raise_for_status()
    assert updated.json()["id"] == created_log.json()["id"]
    assert updated.json()["status"] == "pending"
    assert updated.json()["value"] == 0.0
    assert updated.json()["date_str"] == old_day
    assert updated.json()["habit_id"] == habit_id
    listed = next(row for row in client.get("/habits").json() if row["id"] == habit_id)
    assert listed["logs"] == {}

    cleared = client.post(endpoint, json={"date_str": old_day, "status": "erase"})
    cleared.raise_for_status()
    assert cleared.json() == {"date_str": old_day, "status": "erased"}
    stats = client.get(f"/habits/{habit_id}/stats").json()
    assert stats["history"] == [{"date": prior_day, "value": 7.0, "status": "completed"}]
    assert stats["summary"] == {"completed": 1, "failed": 0, "skipped": 0, "total_logs": 1}


def test_habit_definition_acknowledges_identity_and_preserves_old_log_outcome(client):
    created = client.post(
        "/habits",
        json={
            "name": "Original",
            "habit_type": "numeric",
            "target_value": 10,
            "unit": "pages",
            "frequency": "Custom",
            "reminder_time": None,
            "color": "#abc",
        },
    )
    created.raise_for_status()
    habit_id = created.json()["id"]
    endpoint = f"/habits/{habit_id}"
    client.post(f"{endpoint}/log", json={"date_str": "2000-02-29", "set_value": 4}).raise_for_status()
    saved = client.put(endpoint, json={"name": "Corrected", "target_value": 3})
    saved.raise_for_status()
    assert saved.json() == {**created.json(), "name": "Corrected", "target_value": 3}
    listed = next(row for row in client.get("/habits").json() if row["id"] == habit_id)
    assert listed == {**saved.json(), "logs": {}}
    stats = client.get(f"{endpoint}/stats").json()
    assert stats["history"] == [{"date": "2000-02-29", "value": 4.0, "status": "in_progress"}]
    assert stats["goal_history"][-1]["target_value"] == 3.0
    assert client.delete(endpoint).status_code == 204
    assert all(row["id"] != habit_id for row in client.get("/habits").json())
    assert client.get(f"{endpoint}/stats").status_code == 404
