"""Opt-in built React -> FastAPI -> real disposable PostgreSQL Preferences proof."""

import os
import re
import socket
import subprocess
import sys
import time

import httpx
import pytest
from test_hosted_preferences_151 import preferences_url as preferences_url
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine


@pytest.fixture
def workspace_process(preferences_url, tmp_path):
    if os.getenv("TIMETRACE_PREFERENCES_BROWSER") != "1":
        pytest.skip("set TIMETRACE_PREFERENCES_BROWSER=1 after building React")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_HOSTED_DATABASE_URL": preferences_url.render_as_string(hide_password=False),
        "TIMETRACE_DB_FILE": str(tmp_path / "unused.sqlite"),
        "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
        "LANGSMITH_TRACING": "false",
    }
    script = (
        "import uvicorn; from timetrace.hosted import create_hosted_app; "
        f"uvicorn.run(create_hosted_app(workspace_ui=True), host='127.0.0.1', port={port})"
    )
    processes = []
    with (tmp_path / "server.log").open("w") as log:

        def launch():
            process = subprocess.Popen([sys.executable, "-P", "-c", script], env=env, stdout=log, stderr=log)
            processes.append(process)
            for _ in range(150):
                assert process.poll() is None, (tmp_path / "server.log").read_text()
                try:
                    if httpx.get(origin + "/health").status_code == 200:
                        return process
                except httpx.ConnectError:
                    pass
                time.sleep(0.1)
            pytest.fail("scratch process failed to become ready")

        current = launch()

        def restart():
            nonlocal current
            current.terminate()
            assert current.wait(timeout=15) == -15
            previous = current.pid
            current = launch()
            assert previous != current.pid

        try:
            yield origin, restart
        finally:
            for process in processes:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=15)
            assert not (tmp_path / "unused.sqlite").exists()


@pytest.fixture
def browser():
    playwright = pytest.importorskip("playwright.sync_api")
    with playwright.sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("TIMETRACE_TEST_CHROME", "/opt/google/chrome/chrome"))
        yield browser
        browser.close()


def test_built_preferences_save_reload_restart_and_other_client(browser, workspace_process):
    origin, restart = workspace_process
    context = browser.new_context(timezone_id="Asia/Tokyo")
    context.add_init_script("""localStorage.setItem('timetrace_user_settings', JSON.stringify({
        appearance: 'light', reportingTimezone: 'invalid/old-zone', firstDayOfWeek: 1, idleDetectorEnabled: true}));
        sessionStorage.setItem('timetrace_assistant_drawer', JSON.stringify({open: true,
          selected: '00000000-0000-7000-8000-000000000151'}));""")
    page = context.new_page()
    errors, requests, failures = [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda request: requests.append((request.method, request.url)))
    page.on("response", lambda response: failures.append(response.status) if response.status >= 400 else None)

    def local_only(route):
        assert route.request.url.startswith(origin + "/"), "Off-origin request"
        route.continue_()

    context.route("**/*", local_only)
    page.goto(origin + "/settings-preview?category=providers&assistant_chat=00000000-0000-7000-8000-000000000151")
    page.get_by_role("heading", name="Workspace Preferences", exact=True).wait_for()
    for label, value in [
        ("Appearance", "dark"),
        ("Light treatment", "porcelain"),
        ("Dark / automatic task-color palette", "nord"),
        ("Starting Calendar view", "timeGridWeek"),
        ("First day of week", "0"),
        ("Calendar slot / default session duration", "30"),
        ("Calendar density", "56"),
    ]:
        page.get_by_label(label, exact=True).select_option(value)
    page.get_by_label("Reporting timezone (IANA)", exact=True).fill("America/Los_Angeles")
    page.get_by_label("Scroll Calendar to the current hour on load", exact=True).uncheck()
    with page.expect_response(
        lambda response: response.request.method == "PUT" and response.url.endswith("/api/workspace/preferences")
    ) as result:
        page.get_by_role("button", name="Save workspace Preferences", exact=True).click()
    assert result.value.status == 200
    saved = result.value.json()
    page.get_by_text("Workspace Preferences saved.", exact=True).wait_for()
    assert page.locator("html").get_attribute("data-appearance") == "dark"
    assert page.locator("html").get_attribute("data-theme") == "nord"
    assert page.locator("html").get_attribute("data-light-theme") == "porcelain"
    for replace in (False, True):
        if replace:
            restart()
        page.reload()
        page.get_by_role("heading", name="Workspace Preferences", exact=True).wait_for()
        assert page.get_by_label("Appearance", exact=True).input_value() == "dark"
        assert page.get_by_label("First day of week", exact=True).input_value() == "0"
        assert page.get_by_label("Reporting timezone (IANA)", exact=True).input_value() == "America/Los_Angeles"
        assert page.get_by_label("Calendar slot / default session duration", exact=True).input_value() == "30"
        assert page.get_by_label("Calendar density", exact=True).input_value() == "56"
        assert not page.get_by_label("Scroll Calendar to the current hour on load", exact=True).is_checked()
        assert page.request.get(origin + "/api/workspace/preferences").json() == saved
    page.get_by_role("link", name="Tasks", exact=True).click()
    page.get_by_role("heading", name="Tasks", exact=True).wait_for()
    assert page.locator("html").get_attribute("data-appearance") == "dark"
    assert page.locator("html").get_attribute("data-theme") == "nord"
    calendar = page.get_by_role("link", name="Calendar", exact=True)
    assert "view=" not in calendar.get_attribute("href")
    calendar.click()
    page.locator(".fc-timeGridWeek-view").wait_for(timeout=5000)
    page.get_by_label("Local date", exact=True).fill("2090-05-04")
    pytest.importorskip("playwright.sync_api").expect(
        page.locator(".fc-col-header-cell[data-date]").first
    ).to_have_attribute("data-date", "2090-04-30")
    lanes = page.locator(".fc-timegrid-slot-lane[data-time]")
    assert lanes.nth(1).get_attribute("data-time") == "00:30:00"
    assert page.locator("main").evaluate("element => element.style.getPropertyValue('--preview-slot-height')") == "28px"
    assert page.locator("html").get_attribute("data-appearance") == "dark"
    page.reload()
    page.locator(".fc-timeGridWeek-view").wait_for()
    assert page.locator(".fc-col-header-cell[data-date]").first.get_attribute("data-date") == "2090-04-30"
    page.keyboard.press("Control+Shift+A")
    assert page.get_by_role("button", name="Assistant", exact=True).count() == 0
    assert not any(
        re.search(r"/(google-calendar|api/ai|idle|analytics/sql|timer-notifications)(/|$)", url) for _, url in requests
    )
    assert [(method, url) for method, url in requests if method not in {"GET", "HEAD"}] == [
        ("PUT", origin + "/api/workspace/preferences")
    ]
    assert errors == failures == []
    context.close()
    fresh = browser.new_context(viewport={"width": 390, "height": 844}, timezone_id="UTC")
    page = fresh.new_page()
    page.goto(origin + "/settings/ai?category=ai#google-calendar")
    page.get_by_role("heading", name="Workspace Preferences", exact=True).wait_for()
    assert page.get_by_label("Appearance", exact=True).input_value() == "dark"
    assert page.get_by_label("Reporting timezone (IANA)", exact=True).input_value() == "America/Los_Angeles"
    assert page.get_by_role("button", name="Connect", exact=True).count() == 0
    fresh.close()


@pytest.mark.parametrize("fault", ["capabilities-failed", "capabilities-missing", "preferences-incomplete"])
def test_built_preferences_bootstrap_fails_closed(browser, workspace_process, fault):
    origin, _ = workspace_process
    context = browser.new_context()
    page = context.new_page()
    requests = []
    page.on("request", lambda request: requests.append((request.method, request.url)))
    if fault == "preferences-incomplete":
        page.route("**/api/workspace/preferences", lambda route: route.fulfill(json={"revision": 1, "preferences": {}}))
    else:
        page.route(
            "**/api/workspace/capabilities",
            lambda route: route.fulfill(
                status=503 if fault == "capabilities-failed" else 200,
                json={"detail": "Unavailable"} if fault == "capabilities-failed" else {"preferences": True},
            ),
        )
    page.goto(
        origin + "/settings-preview?category=ai&assistant_chat=00000000-0000-7000-8000-000000000151#google-calendar"
    )
    page.get_by_role("button", name="Retry workspace", exact=True).wait_for(timeout=5000)
    assert page.get_by_role("button", name="Save workspace Preferences", exact=True).count() == 0
    assert page.get_by_role("button", name="Assistant", exact=True).count() == 0
    assert all(method == "GET" for method, _ in requests)
    assert not any("/api/ai/" in url or "/google-calendar/" in url or "/idle/" in url for _, url in requests)
    page.unroute_all()
    page.get_by_role("button", name="Retry workspace", exact=True).click()
    page.get_by_role("heading", name="Workspace Preferences", exact=True).wait_for()
    context.close()


def test_built_preferences_failed_save_retains_draft_and_stale_save_requires_reload(browser, workspace_process):
    origin, _ = workspace_process
    context = browser.new_context()
    page, other = context.new_page(), context.new_page()
    for tab in (page, other):
        tab.goto(origin + "/settings-preview")
        tab.get_by_role("heading", name="Workspace Preferences", exact=True).wait_for()
    page.get_by_label("Appearance", exact=True).select_option("dark")
    page.route(
        "**/api/workspace/preferences",
        lambda route: (
            route.fulfill(status=503, json={"detail": "Unavailable"})
            if route.request.method == "PUT"
            else route.continue_()
        ),
    )
    page.get_by_role("button", name="Save workspace Preferences", exact=True).click()
    page.get_by_text(re.compile("Save was not confirmed")).wait_for()
    assert page.get_by_label("Appearance", exact=True).input_value() == "dark"
    assert page.request.get(origin + "/api/workspace/preferences").json()["preferences"]["appearance"] == "light"
    page.unroute_all()
    other.get_by_label("Reporting timezone (IANA)", exact=True).fill("Europe/Paris")
    other.get_by_role("button", name="Save workspace Preferences", exact=True).click()
    other.get_by_text("Workspace Preferences saved.", exact=True).wait_for()
    page.get_by_role("button", name="Save workspace Preferences", exact=True).click()
    page.get_by_text(re.compile("Preferences changed elsewhere")).wait_for()
    assert page.get_by_label("Appearance", exact=True).input_value() == "dark"
    assert (
        page.request.get(origin + "/api/workspace/preferences").json()["preferences"]["reportingTimezone"]
        == "Europe/Paris"
    )
    page.get_by_role("button", name="Cancel changes / reload saved values", exact=True).click()
    page.get_by_text("Saved workspace Preferences restored.", exact=True).wait_for()
    assert page.get_by_label("Appearance", exact=True).input_value() == "light"
    assert page.get_by_label("Reporting timezone (IANA)", exact=True).input_value() == "Europe/Paris"
    context.close()


def test_built_preferences_late_reload_and_save_keep_newer_edits(browser, workspace_process):
    origin, _ = workspace_process
    context = browser.new_context()
    page = context.new_page()
    page.goto(origin + "/settings-preview")
    page.get_by_role("heading", name="Workspace Preferences", exact=True).wait_for()
    held = []

    def hold(route):
        response = route.fetch()  # Real PostgreSQL read/write; only its acknowledgement is delayed.
        held.append((route, response))

    def release():
        deadline = time.monotonic() + 5
        while not held and time.monotonic() < deadline:
            page.wait_for_timeout(10)
        assert len(held) == 1
        route, response = held.pop()
        assert response.status == 200
        route.fulfill(response=response)

    page.get_by_label("Appearance", exact=True).select_option("dark")
    page.route("**/api/workspace/preferences", hold)
    page.get_by_role("button", name="Cancel changes / reload saved values", exact=True).click()
    page.get_by_label("Reporting timezone (IANA)", exact=True).fill("Europe/Paris")
    release()
    page.get_by_text("Saved workspace Preferences restored.", exact=True).wait_for()
    assert page.get_by_label("Reporting timezone (IANA)", exact=True).input_value() == "Europe/Paris"
    page.get_by_role("button", name="Save workspace Preferences", exact=True).click()
    page.get_by_label("Reporting timezone (IANA)", exact=True).fill("Asia/Tokyo")
    release()
    page.get_by_text("Workspace Preferences saved.", exact=True).wait_for()
    assert page.get_by_label("Reporting timezone (IANA)", exact=True).input_value() == "Asia/Tokyo"
    assert page.get_by_text("Unsaved form changes", exact=True).is_visible()
    assert (
        page.request.get(origin + "/api/workspace/preferences").json()["preferences"]["reportingTimezone"]
        == "Europe/Paris"
    )
    page.unroute_all()
    context.close()


@pytest.mark.parametrize("width", [1280, 390])
def test_built_calendar_auto_remembers_explicit_view_without_workspace_write(browser, workspace_process, width):
    origin, _ = workspace_process
    context = browser.new_context(viewport={"width": width, "height": 844}, timezone_id="UTC")
    page = context.new_page()
    requests, errors = [], []
    page.on("request", lambda request: requests.append((request.method, request.url)))
    page.on("pageerror", lambda error: errors.append(str(error)))
    expect = pytest.importorskip("playwright.sync_api").expect
    try:
        page.goto(origin + "/settings-preview")
        page.get_by_role("heading", name="Workspace Preferences", exact=True).wait_for()
        assert page.get_by_label("Starting Calendar view", exact=True).input_value() == "auto"
        saved = page.request.get(origin + "/api/workspace/preferences").json()
        calendar = page.get_by_role("link", name="Calendar", exact=True)
        assert "view=" not in calendar.get_attribute("href")
        calendar.click()
        if width == 390:
            page.get_by_role("button", name="Calendar options", exact=True).click()
        page.get_by_role("button", name="Month", exact=True).click()
        page.locator(".fc-dayGridMonth-view").wait_for()
        page.get_by_role("link", name="Tasks", exact=True).click()
        page.get_by_role("heading", name="Tasks", exact=True).wait_for()
        page.get_by_role("link", name="Calendar", exact=True).click()
        if width == 390:
            page.get_by_role("button", name="Calendar options", exact=True).click()
        expect(page.get_by_role("button", name="Month", exact=True)).to_have_attribute("aria-pressed", "true")
        if width == 390:
            page.get_by_role("button", name="Close Calendar options", exact=True).click()
        page.locator(".fc-dayGridMonth-view").wait_for()
        page.reload()
        page.locator(".fc-dayGridMonth-view").wait_for()
        assert (
            page.evaluate("JSON.parse(localStorage.getItem('timetrace_user_settings')).lastSelectedView")
            == "dayGridMonth"
        )
        # Date-specific handoffs override the saved default without replacing the remembered choice.
        page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
        page.locator(".fc-timeGridDay-view").wait_for()
        page.get_by_role("link", name="Tasks", exact=True).click()
        page.get_by_role("heading", name="Tasks", exact=True).wait_for()
        page.get_by_role("link", name="Calendar", exact=True).click()
        page.locator(".fc-dayGridMonth-view").wait_for()
        assert page.request.get(origin + "/api/workspace/preferences").json() == saved
        assert [(method, url) for method, url in requests if method not in {"GET", "HEAD"}] == []
        assert errors == []
    finally:
        context.close()
