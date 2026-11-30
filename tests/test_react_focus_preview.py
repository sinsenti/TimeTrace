"""Focus preview boundaries through the root daemon HTTP interface."""

from urllib.parse import urlencode


def test_unbuilt_focus_preview_keeps_exact_current_destination(client, tmp_path, monkeypatch):
    from timetrace.interfaces.api.routers import web

    monkeypatch.setattr(web, "STATIC_DIR", tmp_path)
    query = urlencode({"tab": "focus", "scope": "timer", "timer": "example"})
    page = client.get(f"/timer-settings-preview?{query}")
    assert page.status_code == 503
    assert f'href="/timer-settings?{query.replace("&", "&amp;")}"' in page.text
    assert client.get(f"/timer-settings?{query}").status_code == 200
    assert "/timer-settings-preview" not in client.get("/openapi.json").json()["paths"]


def test_focus_default_and_selected_receipts_leave_independent_timer_untouched(client):
    def start(operation_id):
        response = client.post("/timers", json={"operation_id": operation_id})
        assert response.status_code == 200, response.text
        return response.json()["timer"]

    selected, bystander = start("focus-target"), start("focus-bystander")
    selected_url = f"/timers/{selected['id']}"
    bystander_url = f"/timers/{bystander['id']}"
    untouched = client.get(bystander_url).json()
    defaults_url = "/timer-focus/defaults"
    defaults = client.get(defaults_url).json()
    default_intent = {
        "operation_id": "focus-preview-defaults",
        "expected_revision": defaults["revision"],
        "enabled": True,
        "work_minutes": 32,
        "break_minutes": 7,
        "behavior": "notify_only",
        "sound_enabled": True,
    }
    ack = client.post(defaults_url, json=default_intent)
    assert ack.status_code == 200, ack.text
    assert client.get(defaults_url).json() == ack.json()["focus_defaults"]
    assert client.get(selected_url).json()["focus"]["settings"]["work_minutes"] == defaults["work_minutes"]
    assert client.get("/operations/focus-preview-defaults").json()["result"] == ack.json()
    assert client.post(defaults_url, json=default_intent).json() == ack.json()

    selected_intent = {
        "operation_id": "focus-preview-selected",
        "expected_revision": selected["revision"],
        "enabled": True,
        "work_minutes": 18,
        "break_minutes": 4,
        "behavior": "automatic_break",
    }
    ack = client.post(f"{selected_url}/focus-settings", json=selected_intent)
    assert ack.status_code == 200, ack.text
    assert client.get("/operations/focus-preview-selected").json()["result"] == ack.json()
    assert client.post(f"{selected_url}/focus-settings", json=selected_intent).json() == ack.json()
    moved = client.post(f"{bystander_url}/focus-settings", json=selected_intent)
    assert moved.status_code == 409
    current = client.get(selected_url).json()
    assert current["focus"]["settings"]["work_minutes"] == 18
    assert current["revision"] == selected["revision"] + 1
    assert current["state"] == "running"
    after = client.get(bystander_url).json()
    assert (after["id"], after["revision"], after["state"], after["focus"]["settings"]) == (
        untouched["id"],
        untouched["revision"],
        untouched["state"],
        untouched["focus"]["settings"],
    )
    assert client.get(defaults_url).json()["work_minutes"] == 32
    assert start("future-timer")["focus"]["settings"]["work_minutes"] == 32
