def test_board_task_update_receipt_returns_policy_without_clearing_sessions(client):
    statuses = client.get("/api/tasks/statuses").json()
    done = next(row for row in statuses if row["name"] == "Done")
    parent = client.post("/api/tasks", json={"title": "Field notes [45m] #field !high", "status": "Scheduled"}).json()
    child = client.post("/api/tasks", json={"title": "Index cards", "parent_id": parent["id"]}).json()
    scheduled = {"start_time": "2099-01-04T14:00:00Z", "end_time": "2099-01-04T15:00:00Z"}
    own_path = f"/api/tasks/{parent['id']}"
    legacy = client.post("/sessions", json={**scheduled, "task_id": parent["id"]}).json()
    plan = client.post("/scheduled-sessions", json={**scheduled, "task_id": parent["id"]}).json()
    child_session = client.post("/sessions", json={**scheduled, "task_id": child["id"]}).json()

    result = client.put(own_path, json={"status": done["name"]})
    assert result.status_code == 200, result.text
    receipt = result.json()
    assert (receipt["id"], receipt["status_id"], receipt["title"], receipt["estimated_minutes"]) == (
        parent["id"],
        done["id"],
        "Field notes",
        45,
    )
    assert receipt["priority"] == "high"
    assert receipt["tags"] == child["tags"] == "#field"
    policy = receipt["completion_policy"]
    assert (policy["task_id"], policy["reason"], policy["subtask_scheduled_count"]) == (parent["id"], "completed", 1)
    assert {(row["id"], row["kind"]) for row in policy["scheduled_sessions"]} == {
        (legacy["id"], "legacy_uncertain"),
        (plan["id"], "scheduled_session"),
    }
    assert client.get(f"/sessions/{legacy['id']}").is_success
    assert client.get(f"/sessions/{child_session['id']}").is_success
    assert client.get(f"/scheduled-sessions/{plan['id']}").json() == plan

    # An independently selected subtree is not masked by an empty own subset.
    clear = client.post(f"{own_path}/clear-scheduled-sessions", json={"session_ids": [], "include_subtasks": True})
    assert clear.is_success, clear.text
    assert clear.json()["deleted_session_ids"] == [child_session["id"]]
    assert client.get(f"/sessions/{legacy['id']}").is_success
    assert client.get(f"/scheduled-sessions/{plan['id']}").json() == plan
