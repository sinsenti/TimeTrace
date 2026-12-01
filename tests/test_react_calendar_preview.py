def test_calendar_range_keeps_current_overlap_and_start_cohorts_separate(client):
    bounds = {"start": "2000-10-29T04:00:00Z", "end": "2000-10-30T05:00:00Z"}
    carry_in = {"start_time": "2000-10-29T03:45:00Z", "end_time": "2000-10-29T05:15:00Z"}
    starts_inside = {"start_time": "2000-10-30T04:45:00Z", "end_time": "2000-10-30T05:15:00Z"}
    plan = client.post("/scheduled-sessions", json=carry_in).json()
    work = client.post("/recorded-work", json=carry_in).json()
    legacy = client.post("/sessions", json=starts_inside).json()
    client.post("/scheduled-sessions", json={"start_time": bounds["end"], "end_time": starts_inside["end_time"]})

    calendar = client.get("/agenda", params={**bounds, "legacy_cohort": "start", "include_task_titles": True})
    assert calendar.is_success
    rows = calendar.json()["items"]
    assert [(row["id"], row["kind"], row["start_time"], row["end_time"]) for row in rows] == [
        (plan["id"], "scheduled_session", carry_in["start_time"], carry_in["end_time"]),
        (legacy["id"], "legacy_uncertain", starts_inside["start_time"], starts_inside["end_time"]),
    ]
    agenda = client.get("/agenda", params=bounds).json()
    assert {row["id"] for row in agenda["items"]} == {plan["id"], work["id"], legacy["id"]}
