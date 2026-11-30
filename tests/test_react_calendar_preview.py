def test_unbuilt_calendar_preview_offers_the_current_calendar_with_context(client, tmp_path, monkeypatch):
    monkeypatch.setattr("timetrace.interfaces.api.routers.web.STATIC_DIR", str(tmp_path))
    context = "date=2026-11-01&view=timeGridThreeDay&tag=%23reading"

    response = client.get(f"/calendar-preview?{context}")
    assert response.status_code == 503
    assert f'href="/dashboard?{context.replace("&", "&amp;")}"' in response.text
    assert client.get(f"/dashboard?{context}").is_success


def test_built_calendar_preview_uses_the_shared_bundle_without_replacing_either_default(client, tmp_path, monkeypatch):
    monkeypatch.setattr("timetrace.interfaces.api.routers.web.STATIC_DIR", str(tmp_path))
    build = tmp_path / "react-agenda"
    build.mkdir()
    (build / "index.html").write_text('<script type="module" src="/static/react-agenda/index.js"></script>')

    calendar_preview = client.get("/calendar-preview?date=2026-11-01&view=dayGridMonth")
    agenda_preview = client.get("/agenda-preview")
    assert agenda_preview.status_code == calendar_preview.status_code == 200
    assert agenda_preview.text == calendar_preview.text
    assert "/static/react-agenda/index.js" in calendar_preview.text
    assert calendar_preview.headers["cache-control"] == "no-cache"
    assert 'id="calendar"' in client.get("/dashboard").text
    assert 'href="/agenda-preview"' in client.get("/agenda-view").text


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
