def test_explicit_browser_idle_preference_can_be_repeated_without_inverting_daemon_state(client):
    # The Browser Preferences retry sends a captured desired value, not the legacy empty-body toggle.
    original = client.get("/timer/status").json()["idle_detection_enabled"]
    for enabled in (not original, not original, original):
        response = client.post("/idle/toggle", json={"enabled": enabled})
        assert response.status_code == 200
        assert response.json() == {"idle_detection_enabled": enabled}
        assert client.get("/timer/status").json()["idle_detection_enabled"] is enabled
