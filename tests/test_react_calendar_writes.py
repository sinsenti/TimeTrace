"""Calendar uses the root daemon's existing write boundaries and recovery receipts."""

from uuid import UUID

import pytest


def interval(day, start, end):
    return {"start_time": f"{day}T{start}:00Z", "end_time": f"{day}T{end}:00Z"}


def send(client, method, path, body, status=200):
    response = getattr(client, method)(path, json=body)
    assert response.status_code == status, response.text
    return response.json()


def agenda(client, start, end):
    response = client.get(
        "/agenda", params={"start": f"{start}T00:00:00Z", "end": f"{end}T00:00:00Z", "legacy_cohort": "start"}
    )
    assert response.status_code == 200, response.text
    return response.json()["items"]


def recurrence(client):
    return send(
        client,
        "post",
        "/api/tasks",
        {
            "title": "Calendar scope test",
            "is_recurring": True,
            "recurrence_rrule": "FREQ=DAILY;COUNT=4",
            "recurrence_dtstart": "2090-02-06T09:00:00Z",
            "recurrence_timezone": "UTC",
            "recurrence_duration_minutes": 30,
            "estimated_minutes": 17,
        },
        201,
    )["id"]


def test_calendar_edit_receives_real_id_and_can_recover_exact_anchor_after_move(client):
    task = recurrence(client)
    row, *_ = agenda(client, "2090-02-06", "2090-02-10")
    anchor = f"virt:{task}:20900206T090000Z"
    assert row["id"] == anchor
    request = {**interval("2090-02-09", "11:00", "11:30"), "expected_projection_revision": row["projection_revision"]}
    path = f"/scheduled-sessions/{anchor}?scope=only_this"
    saved = send(client, "put", path, request)
    assert UUID(saved["id"]).version == 7
    assert saved["original_start"] == "2090-02-06T09:00:00Z"
    assert saved["original_end"] == "2090-02-06T09:30:00Z"
    assert send(client, "put", path, request, 409)["code"] == "projection_stale"
    assert agenda(client, "2090-02-06", "2090-02-07") == []
    assert client.get(f"/agenda/occurrences/{anchor}").json() == saved
    assert client.get(f"/scheduled-sessions/{saved['id']}").json() == saved
    assert client.get("/sessions").json() == []


def test_calendar_extension_receipt_and_removal_preserve_whole_recorded_work(client):
    task = send(client, "post", "/api/tasks", {"title": "Calendar plan and work"}, 201)["id"]
    times = interval("2000-01-04", "09:00", "10:00")
    plan = send(client, "post", "/scheduled-sessions", {**times, "task_id": task}, 201)
    path = f"/scheduled-sessions/{plan['id']}"
    actual = {
        **interval("2000-01-04", "08:45", "10:15"),
        "task_id": task,
        "scheduled_session_id": plan["id"],
        "expected_plan_revision": plan["revision"],
    }
    unlinked = send(client, "post", "/recorded-work", {**times, "task_id": task}, 201)
    preview = send(client, "post", "/recorded-work/preview", actual)
    assert preview["duplicate_warning"]
    work = send(
        client,
        "post",
        "/recorded-work",
        {
            **actual,
            "consent_token": preview["consent_token"],
            "acknowledge_existing_work": True,
            "operation_id": "10000000-0000-4000-8000-000000000111",
        },
        201,
    )
    # Association advances the plan revision; the original read cannot extend it.
    extension = {
        "end_time": "2000-01-04T10:45:00Z",
        "operation_id": "10000000-0000-4000-8000-000000000112",
        "expected_revision": plan["revision"],
    }
    assert send(client, "post", path + "/extend", extension, 409)["code"] == "revision_stale"
    assert client.get(f"/operations/{extension['operation_id']}").status_code == 404
    extension["expected_revision"] = work["linked_plan"]["revision"]
    removal = client.get(path + "/removal-preview").json()
    assert [row["id"] for row in removal["manifest"]["work"]] == [work["id"]]
    assert client.get(path).json()["end_time"] == times["end_time"]  # Viewing/canceling sends no mutation.
    saved = send(client, "post", path + "/extend", extension)
    receipt = client.get(f"/operations/{extension['operation_id']}").json()
    assert receipt["status"] == "finalized" and receipt["result"] == saved
    assert (saved["original_end"], saved["end_time"]) == (times["end_time"], extension["end_time"])
    request = {
        "action": "remove_schedule",
        "consent_token": removal["consent_token"],
        "operation_id": "10000000-0000-4000-8000-000000000113",
    }
    assert send(client, "post", path + "/removal", request, 409)["code"] == "stale_plan_manifest"
    request["consent_token"] = client.get(path + "/removal-preview").json()["consent_token"]
    removed = send(client, "post", path + "/removal", request)
    receipt = client.get(f"/operations/{removed['operation_id']}").json()
    assert receipt["result"] == removed and client.get(path).status_code == 404
    rows = agenda(client, "2000-01-04", "2000-01-05")
    assert {row["id"] for row in rows} == {work["id"], unlinked["id"]}
    saved_work = next(row for row in rows if row["id"] == work["id"])
    assert saved_work["scheduled_session_id"] is None
    assert (saved_work["start_time"], saved_work["end_time"]) == (actual["start_time"], actual["end_time"])


@pytest.mark.parametrize(("scope", "expected"), [("only_this", [6, 7, 8, 9]), ("following", [6, 7]), ("all", [])])
def test_calendar_legacy_delete_scopes_do_not_convert_or_erase_recorded_history(client, scope, expected):
    task = recurrence(client)
    # A separate legacy session on the recurring task. The old endpoint is
    # scoped from its exact start, not a title match or the next projected row.
    legacy = send(client, "post", "/sessions", {**interval("2090-02-07", "12:00", "12:30"), "task_id": task}, 201)
    work = send(client, "post", "/recorded-work", {**interval("2000-01-04", "09:00", "10:00"), "task_id": task}, 201)
    assert client.delete(f"/sessions/{legacy['id']}?scope={scope}").status_code == 204
    assert client.get(f"/sessions/{legacy['id']}").status_code == 404
    assert [int(row["start_time"][8:10]) for row in agenda(client, "2090-02-06", "2090-02-10")] == expected
    assert client.get(f"/recorded-work/{work['id']}").json()["start_time"] == work["start_time"]
    assert client.get(f"/api/tasks/{task}").json()["estimated_minutes"] == 17


def test_calendar_planning_search_status_and_slot_status_write_keep_existing_contract(client):
    task = send(
        client,
        "post",
        "/api/tasks",
        {"title": "Inline notes [25m] #calendar", "attachments": "references/notes.md"},
        201,
    )
    finished = send(client, "post", "/api/tasks", {"title": "Finished task", "status": "Done"}, 201)
    assert (task["title"], task["tags"], task["estimated_minutes"], task["status"]) == (
        "Inline notes",
        "#calendar",
        25,
        "To Do",
    )
    assert agenda(client, "2090-02-06", "2090-02-07") == []
    for status, expected in [("all", {task["id"], finished["id"]}), ("hide_completed", {task["id"]})]:
        rows = client.get("/api/tasks", params={"status": status, "sort": "smart_gap_filler"}).json()
        assert {row["id"] for row in rows} == expected
    plan = send(
        client,
        "post",
        "/scheduled-sessions",
        {**interval("2090-02-06", "09:05", "09:30"), "task_id": task["id"], "tags": task["tags"], "notes": ""},
        201,
    )
    path = f"/api/tasks/{task['id']}"
    assert client.get(path).json()["status"] == "To Do"  # Plan creation is independently committed.
    saved = send(client, "put", path, {"status": "Scheduled"})
    assert saved["completion_policy"] is None
    assert saved["attachments"] == "references/notes.md"
    assert saved["estimated_minutes"] == 25 and saved["tags"] == "#calendar"
    assert [row["id"] for row in client.get("/api/tasks", params={"status": "Scheduled"}).json()] == [task["id"]]
    assert agenda(client, "2090-02-06", "2090-02-07") == [plan]
    assert client.get("/sessions").json() == []
