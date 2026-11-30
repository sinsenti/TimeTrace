import time

import pytest

from timetrace.core import timezones


def test_weekly_preview_keeps_current_report_and_preserves_unbuilt_fallback_context(client, tmp_path, monkeypatch):
    monkeypatch.setattr("timetrace.interfaces.api.routers.web.STATIC_DIR", str(tmp_path))
    query = "week_start=2000-01-03&view=C&context_revision=2"
    preview = client.get(f"/weekly-review-preview?{query}")
    assert preview.status_code == 503
    assert f'href="/weekly-review-view?{query.replace("&", "&amp;")}"' in preview.text
    current = client.get(f"/weekly-review-view?{query}")
    assert current.is_success
    assert "data-weekly-review" in current.text

    bundle = tmp_path / "react-agenda"
    bundle.mkdir()
    (bundle / "index.html").write_text("<title>Built TimeTrace preview</title>")
    built = client.get(f"/weekly-review-preview?{query}")
    assert built.is_success and built.text == client.get("/agenda-preview").text
    assert built.headers["cache-control"] == "no-cache"
    assert client.get(f"/weekly-review-view?{query}").text == current.text


@pytest.fixture
def new_york_daemon(monkeypatch):
    with monkeypatch.context() as env:
        env.setenv("TZ", "America/New_York")
        time.tzset()
        timezones._reset_caches()
        try:
            yield
        finally:
            env.undo()
            time.tzset()
            timezones._reset_caches()


def test_selected_week_and_assignment_receipt_preserve_associated_work_and_active_timer(client, new_york_daemon):
    def create(path, payload, status=201):
        response = client.post(path, json=payload)
        assert response.status_code == status, response.text
        return response.json()

    task = create("/api/tasks", {"title": "Weekly exact destination"})

    # 2000-04-02 was a 23-hour local Sunday. The Sunday week ends just before 2000-04-09 04:00 UTC.
    def save(start, end, **extras):
        return create("/recorded-work", {"start_time": start, "end_time": end, **extras})

    taskless = save("2000-04-02T05:00:00Z", "2000-04-02T07:00:00Z", notes="Keep this note", tags="#private-fixture")
    associated = save("2000-04-02T06:00:00Z", "2000-04-02T08:00:00Z", task_id=task["id"])
    outside = save("2000-04-09T04:00:00Z", "2000-04-09T05:00:00Z")
    timer = create("/timers", {"operation_id": "weekly-parallel", "task_id": task["id"]}, status=200)["timer"]

    def get(path, **params):
        response = client.get(path, params=params)
        assert response.is_success, response.text
        return response.json()

    def read(row):
        return get(f"/recorded-work/{row['id']}")

    def week():
        return get("/weekly-review", week_start="2000-04-03", first_day_of_week=0, timezone="America/New_York")

    before_work = read(taskless)
    before_associated = read(associated)
    before_outside = read(outside)
    before_timer = get(f"/timers/{timer['id']}")
    before = week()
    assert (before["week_start"], before["week_end"]) == ("2000-04-02", "2000-04-08")
    assert before["daily"]["meta"]["range_start_utc"].startswith("2000-04-02T05:00:00")
    assert before["daily"]["meta"]["range_end_utc"].startswith("2000-04-09T04:00:00")
    assert [
        before[key]["total"]
        for key in (
            "summed_recorded_work",
            "elapsed_recorded_time",
            "recorded_task_time",
            "taskless_summed_recorded_work",
        )
    ] == [4, 3, 2, 2]

    payload = {
        "operation_id": "weekly-exact-assignment",
        "works": [{"id": taskless["id"], "expected_revision": taskless["revision"]}],
        "destination": {"kind": "existing", "task_id": task["id"]},
    }
    result = create("/recorded-work/assignment", payload, status=200)
    receipt = get("/operations/weekly-exact-assignment")
    assert receipt["status"] == "finalized" and receipt["result"] == result
    assert create("/recorded-work/assignment", payload, status=200) == result
    assert read(taskless) == {**before_work, "task_id": task["id"], "revision": before_work["revision"] + 1}
    assert read(associated) == before_associated and read(outside) == before_outside
    after = week()
    assert [
        after[key]["total"]
        for key in (
            "summed_recorded_work",
            "elapsed_recorded_time",
            "recorded_task_time",
            "taskless_summed_recorded_work",
        )
    ] == [4, 3, 3, 0]
    assert [(row["keys"], row["value"]) for row in after["tasks"]["rows"]] == [([task["id"]], 4)]
    after_timer = get(f"/timers/{timer['id']}")
    for field in ("id", "task_id", "state", "revision", "running_start", "running_segment_id", "segments", "notes"):
        assert after_timer[field] == before_timer[field]
