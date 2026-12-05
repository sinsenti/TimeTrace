"""An ordinary unmarked SQLite shell must retain the real local React workspace."""

import os

import pytest
from sqlite_daemon_browser_support import sqlite_browser_daemon
from test_hosted_preferences_151_browser import browser as browser


def test_unmarked_sqlite_react_tasks_and_preferences_do_not_bootstrap_hosted(browser, tmp_path):
    if os.getenv("TIMETRACE_PREFERENCES_BROWSER") != "1":
        pytest.skip("set TIMETRACE_PREFERENCES_BROWSER=1 after building React")
    with sqlite_browser_daemon(tmp_path / "local.sqlite") as origin:
        context = browser.new_context(timezone_id="UTC")
        try:
            context.add_init_script("""localStorage.setItem('timetrace_user_settings',
                JSON.stringify({idleDetectorEnabled: false}));""")
            page = context.new_page()
            requests, errors = [], []
            page.on("request", lambda request: requests.append(request.url))
            page.on("pageerror", lambda error: errors.append(str(error)))

            def local_only(route):
                assert route.request.url.startswith(origin + "/"), "Unexpected off-origin SQLite request"
                route.continue_()

            context.route("**/*", local_only)
            page.goto(origin + "/tasks-preview")
            assert page.locator('meta[name="timetrace-workspace"]').count() == 0
            assert not any("/api/workspace/" in url for url in requests), requests
            page.get_by_role("button", name="Create task", exact=True).wait_for(timeout=5000)
            page.get_by_role("link", name="Preferences", exact=True).click()
            page.get_by_role("button", name="Save browser preferences", exact=True).wait_for(timeout=5000)
            assert page.get_by_role("button", name="Save workspace Preferences", exact=True).count() == 0
            assert not any("/api/workspace/" in url for url in requests), requests
            assert errors == []
        finally:
            context.close()
