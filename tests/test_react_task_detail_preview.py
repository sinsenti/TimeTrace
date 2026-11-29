"""Task detail preview's route and daemon boundaries, using synthetic records only."""

import pytest


def test_exact_task_preview_falls_back_to_both_current_aliases(client, tmp_path, monkeypatch):
    monkeypatch.setattr("timetrace.interfaces.api.routers.web.STATIC_DIR", str(tmp_path))
    task = client.post("/api/tasks", json={"title": "Exact preview task"}).json()
    task_id = task["id"]
    context = {"task": task_id, "return": "/agenda-preview?date=2001-02-03"}
    unavailable = client.get("/task-detail-preview", params=context)
    assert unavailable.status_code == 503
    assert f'href="/tasks-detail/{task_id}?' in unavailable.text
    for alias in ("tasks-detail", "task-inspector"):
        response = client.get(f"/{alias}/{task_id}")
        assert response.is_success
        assert f'id="inspector_task_id" value="{task_id}"' in response.text

    build = tmp_path / "react-agenda"
    build.mkdir()
    (build / "index.html").write_text('<script type="module" src="/static/react-agenda/index.js"></script>')
    built = client.get("/task-detail-preview", params=context)
    assert built.status_code == 200
    assert built.headers["cache-control"] == "no-cache"
    assert "/static/react-agenda/index.js" in built.text
    assert 'id="inspector_task_id"' in client.get(f"/tasks-detail/{task_id}").text


def make_task(client, title, **fields):
    response = client.post("/api/tasks", json={"title": title, **fields})
    assert response.status_code == 201, response.text
    return response.json()


def make_interval(client, path, task_id, day, notes):
    response = client.post(
        path,
        json={
            "task_id": task_id,
            "start_time": f"{day}T12:00:00Z",
            "end_time": f"{day}T12:30:00Z",
            "notes": notes,
        },
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


@pytest.mark.parametrize(("own", "descendants"), [(True, False), (False, True), (True, True), (False, False)])
def test_completion_receipt_scopes_clear_independently(client, own, descendants):
    root = make_task(client, "Root")
    root_id = root["id"]
    child = make_task(client, "Child", parent_id=root_id)["id"]
    grandchild = make_task(client, "Grandchild", parent_id=child)["id"]
    selected = make_interval(client, "/sessions", root_id, "2099-01-01", "Selectable own session")
    retained = make_interval(client, "/sessions", root_id, "2099-01-02", "Unselected own session")
    downstream = make_interval(client, "/sessions", grandchild, "2099-01-03", "Descendant session")
    plan = make_interval(client, "/scheduled-sessions", root_id, "2099-01-03", "Protected plan")
    work = make_interval(client, "/recorded-work", root_id, "2000-01-03", "Performed history")
    root_path = f"/api/tasks/{root_id}"

    response = client.put(root_path, json={"status": "Done"})
    assert response.status_code == 200, response.text
    receipt = response.json()
    assert (receipt["id"], receipt["status"]) == (root_id, "Done")
    prompt = receipt["completion_policy"]
    assert prompt["task_id"] == root_id
    assert prompt["reason"] == "completed"
    assert {row["id"]: row["kind"] for row in prompt["scheduled_sessions"]} == {
        selected: "legacy_uncertain",
        retained: "legacy_uncertain",
        plan: "scheduled_session",
    }
    assert prompt["subtask_scheduled_count"] == 1
    assert prompt["subtask_protected_plan_count"] == 0
    for row_id in (selected, retained, downstream):
        assert client.get(f"/sessions/{row_id}").is_success  # the task write never clears
    late = make_interval(client, "/sessions", root_id, "2099-01-04", "Arrived after the prompt")

    expected = ({selected} if own else set()) | ({downstream} if descendants else set())
    if own or descendants:
        resolved = client.post(
            f"{root_path}/clear-scheduled-sessions",
            json={"session_ids": [selected] if own else [], "include_subtasks": descendants},
        )
        assert resolved.is_success, resolved.text
        assert set(resolved.json()["deleted_session_ids"]) == expected
    for row_id in (selected, retained, downstream, late):
        assert client.get(f"/sessions/{row_id}").status_code == (404 if row_id in expected else 200)
    assert client.get(f"/recorded-work/{work}").json()["task_id"] == root_id
    assert client.get(f"/scheduled-sessions/{plan}").json()["task_id"] == root_id
    assert client.get(f"/api/tasks/{grandchild}").json()["status"] == "To Do"


def test_rejected_descendant_clear_keeps_selected_legacy_and_protected_plan(client):
    root = make_task(client, "Scheduled root", status="Scheduled")["id"]
    child = make_task(client, "Protected descendant", parent_id=root)["id"]
    selected = make_interval(client, "/sessions", root, "2099-01-01", "Own eligible legacy")
    protected = make_interval(client, "/scheduled-sessions", child, "2099-01-02", "Protected descendant plan")
    path = f"/api/tasks/{root}"
    response = client.put(path, json={"status": "Ongoing"})
    assert response.is_success
    policy = response.json()["completion_policy"]
    assert policy["reason"] == "left_scheduled"
    assert policy["subtask_protected_plan_count"] == 1
    rejected = client.post(
        f"{path}/clear-scheduled-sessions", json={"session_ids": [selected], "include_subtasks": True}
    )
    assert rejected.status_code == 409
    assert client.get(f"/sessions/{selected}").is_success
    assert client.get(f"/scheduled-sessions/{protected}").json()["task_id"] == child
    assert client.get(path).json()["status"] == "Ongoing"


def test_metadata_patch_and_recurring_completion_keep_the_series_anchor_and_work(client):
    task = make_task(
        client,
        "Recurring detail",
        tags="#series",
        is_recurring=True,
        recurrence_rrule="FREQ=WEEKLY;INTERVAL=2",
        recurrence_dtstart="2099-01-01T10:00:00Z",
        recurrence_duration_minutes=25,
        recurrence_timezone="UTC",
        attachments="one retained reference",
        assigned_date="2099-01-01",
    )
    task_id = task["id"]
    work = make_interval(client, "/recorded-work", task_id, "2000-01-02", "Saved work")
    read = client.get(f"/api/tasks/{task_id}/stats").json()
    assert read["is_unbounded"] is True
    assert read["remaining_hours"] is None
    assert read["logged_hours"] == 0.5
    changed = client.put(f"/api/tasks/{task_id}", json={"description": "Metadata only", "status": "Done"})
    assert changed.is_success, changed.text
    receipt = changed.json()
    assert receipt["status"] != "Done"
    assert receipt["completion_policy"] is None
    for field in (
        "recurrence_rrule",
        "recurrence_dtstart",
        "recurrence_timezone",
        "recurrence_duration_minutes",
        "attachments",
        "assigned_date",
    ):
        assert receipt[field] == task[field]
    assert client.get(f"/recorded-work/{work}").json()["notes"] == "Saved work"
