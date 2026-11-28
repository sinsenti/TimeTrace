def test_daemon_read_contracts_include_typed_launcher_and_timer_data(client):
    task = client.post("/api/tasks", json={"title": "Preview test task", "priority": "high"}).json()
    started = client.post("/timers", json={"task_id": task["id"], "operation_id": "preview-test-start"})
    assert started.status_code == 200

    schema = client.get("/openapi.json").json()
    for path, model in (("/timers", "ActiveTimerListRead"), ("/api/tasks/launcher", "TaskLauncherRead")):
        response = schema["paths"][path]["get"]["responses"]["200"]["content"]["application/json"]["schema"]
        assert response["$ref"] == f"#/components/schemas/{model}"

    status = client.get("/timers").json()
    assert status["observed_at"]
    (timer,) = status["timers"]
    assert timer["task_title"] == "Preview test task"
    assert timer["state"] == "running"
    assert timer["elapsed_seconds"] >= 0
    assert timer["segments"] == []  # Shared legacy writer still receives its existing response.
    assert "stop_review" not in timer

    reviewed = client.post(
        f"/timers/{timer['id']}/stop-review",
        json={"operation_id": "preview-test-review", "expected_revision": timer["revision"]},
    )
    assert reviewed.is_success
    (paused,) = client.get("/timers").json()["timers"]
    assert paused["state"] == "paused"
    assert paused["stop_review"] == reviewed.json()["timer"]["stop_review"]
    assert paused["stop_review"]["timer_revision"] == paused["revision"]

    launcher = client.get("/api/tasks/launcher", params={"q": "Preview", "view": "priority", "limit": 1}).json()
    (result,) = launcher["suggestions"]
    assert result["id"] == task["id"]
    assert result["match_kind"] == "prefix"
    assert "scheduled_session_id" not in result


def test_day_reads_include_titles_only_for_tasks_in_the_day(client):
    title = "Day work title"
    task = client.post("/api/tasks", json={"title": title}).json()
    client.post("/api/tasks", json={"title": "Not on this day"})
    recorded = client.post(
        "/recorded-work",
        json={"task_id": task["id"], "start_time": "2026-11-01T03:30:00Z", "end_time": "2026-11-01T04:30:00Z"},
    )
    assert recorded.is_success
    day = client.get(
        "/agenda", params={"start": "2026-11-01T04:00:00Z", "end": "2026-11-02T05:00:00Z", "include_task_titles": True}
    ).json()
    (work,) = day["items"]
    assert work["id"] == recorded.json()["id"]
    assert work["start_time"] == "2026-11-01T03:30:00Z"
    assert day["task_titles"] == {task["id"]: title}


def test_preview_without_a_build_links_back_to_current_agenda(client, tmp_path, monkeypatch):
    monkeypatch.setattr("timetrace.interfaces.api.routers.web.STATIC_DIR", str(tmp_path))
    current = client.get("/agenda-view")
    assert current.status_code == 200
    assert 'href="/agenda-preview"' in current.text

    preview = client.get("/agenda-preview")
    assert preview.status_code == 503
    assert 'href="/agenda-view"' in preview.text
    assert "npm run build" in preview.text


def test_preview_serves_optional_build_on_the_daemon_origin(client, tmp_path, monkeypatch):
    monkeypatch.setattr("timetrace.interfaces.api.routers.web.STATIC_DIR", str(tmp_path))
    build = tmp_path / "react-agenda"
    build.mkdir()
    (build / "index.html").write_text('<script type="module" src="/static/react-agenda/index.js"></script>')
    (build / "index.js").write_text('console.log("preview asset");')

    assert "/static/react-agenda/index.js" in client.get("/agenda-preview").text
    assert client.get("/static/react-agenda/index.js").text == 'console.log("preview asset");'
