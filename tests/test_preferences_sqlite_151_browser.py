"""An ordinary unmarked SQLite shell must retain the real local React workspace."""

import os
import socket
import subprocess
import sys
import time

import httpx
import pytest
from test_hosted_preferences_151_browser import browser as browser


def test_unmarked_sqlite_react_tasks_and_preferences_do_not_bootstrap_hosted(browser, tmp_path):
    if os.getenv("TIMETRACE_PREFERENCES_BROWSER") != "1":
        pytest.skip("set TIMETRACE_PREFERENCES_BROWSER=1 after building React")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_DB_FILE": str(tmp_path / "local.sqlite"),
        "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
        "LANGSMITH_TRACING": "false",
    }
    env.pop("TIMETRACE_HOSTED_DATABASE_URL", None)
    script = (
        "import uvicorn; from timetrace.main import create_daemon_app; "
        f"uvicorn.run(create_daemon_app(), host='127.0.0.1', port={port})"
    )
    with (tmp_path / "sqlite-server.log").open("w") as log:
        process = subprocess.Popen([sys.executable, "-P", "-c", script], env=env, stdout=log, stderr=log)
        context = browser.new_context(timezone_id="UTC")
        try:
            for _ in range(150):
                assert process.poll() is None, (tmp_path / "sqlite-server.log").read_text()
                try:
                    if httpx.get(origin + "/health").status_code == 200:
                        break
                except httpx.ConnectError:
                    pass
                time.sleep(0.1)
            else:
                pytest.fail("own SQLite daemon did not become ready")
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
            if process.poll() is None:
                process.terminate()
            process.wait(timeout=15)
