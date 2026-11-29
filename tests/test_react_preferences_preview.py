def test_unbuilt_preferences_offers_same_origin_browser_settings(client, tmp_path, monkeypatch):
    monkeypatch.setattr("timetrace.interfaces.api.routers.web.STATIC_DIR", str(tmp_path))

    response = client.get("/settings-preview?category=browser")
    assert response.status_code == 503
    assert 'href="/settings?category=browser"' in response.text


def test_preferences_preview_uses_the_shared_build_without_replacing_settings(client, tmp_path, monkeypatch):
    monkeypatch.setattr("timetrace.interfaces.api.routers.web.STATIC_DIR", str(tmp_path))
    build = tmp_path / "react-agenda"
    build.mkdir()
    (build / "index.html").write_text('<script type="module" src="/static/react-agenda/index.js"></script>')

    response = client.get("/settings-preview")
    assert response.status_code == 200
    assert response.text == client.get("/agenda-preview").text
    assert response.headers["cache-control"] == "no-cache"
    for path, category in (
        ("/settings", "browser"),
        ("/settings?category=providers", "browser"),  # Existing JS selects the providers category.
        ("/settings/ai", "ai"),
    ):
        assert f'data-settings-category="{category}"' in client.get(path).text


def test_explicit_browser_idle_preference_can_be_repeated_without_inverting_daemon_state(client):
    # The Browser Preferences retry sends a captured desired value, not the legacy empty-body toggle.
    original = client.get("/timer/status").json()["idle_detection_enabled"]
    for enabled in (not original, not original, original):
        response = client.post("/idle/toggle", json={"enabled": enabled})
        assert response.status_code == 200
        assert response.json() == {"idle_detection_enabled": enabled}
        assert client.get("/timer/status").json()["idle_detection_enabled"] is enabled
