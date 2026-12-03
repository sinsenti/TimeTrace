"""All local React destinations remain reachable without hosted bootstrap.

Page reads are navigation coverage; the explicit fresh-plan tag flow separately verifies saved values.
"""

import json
import os
import socket
import subprocess
import sys
import time

import httpx
import pytest
from test_hosted_full_app_156 import destinations
from test_hosted_preferences_151_browser import browser as browser


def assert_new_plan_tags_do_not_reuse_prior_input(page, origin):
    from playwright.sync_api import expect

    page.goto(origin + "/calendar-preview?date=2090-05-04&view=timeGridDay")
    page.get_by_role("heading", name="Calendar", exact=True).wait_for()
    launcher = page.get_by_role("button", name="Plan session", exact=True)
    if page.viewport_size["width"] < 704:
        page.get_by_role("button", name="Calendar options", exact=True).click()
    dialog = page.get_by_role("dialog", name="Plan session", exact=True)
    launcher.click()
    dialog.get_by_label("Tags", exact=True).fill("#discarded")
    dialog.get_by_role("button", name="Cancel", exact=True).click()
    dialog.get_by_role("button", name="Discard changes", exact=True).click()
    expect(dialog).to_have_count(0)

    saved = []
    for tags in ("#previous", ""):
        launcher.click()
        expect(dialog.get_by_label("Tags", exact=True)).to_have_value("")
        if tags:
            dialog.get_by_label("Tags", exact=True).fill(tags)
        with page.expect_response(
            lambda response: response.request.method == "POST" and response.url == origin + "/scheduled-sessions"
        ) as created:
            dialog.get_by_role("button", name="Add to schedule", exact=True).click()
        assert created.value.status == 201
        row = created.value.json()
        assert row["tags"] == tags
        saved.append(row)
        dialog.get_by_role("button", name="Done", exact=True).click()
        expect(dialog).to_have_count(0)
    assert saved[0]["id"] != saved[1]["id"]
    for row in saved:
        read = page.request.get(origin + f"/scheduled-sessions/{row['id']}")
        assert read.status == 200
        assert read.json()["tags"] == row["tags"]


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone-layout"])
def test_all_ten_sqlite_pages_and_new_plan_tags_keep_local_contract(browser, tmp_path, width):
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
        context = browser.new_context(timezone_id="UTC", viewport={"width": width, "height": 1000})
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
            task = httpx.post(origin + "/api/tasks", json={"title": "SQLite page witness"})
            assert task.status_code == 201, task.text
            context.add_init_script("""localStorage.setItem('timetrace_user_settings',
                JSON.stringify({idleDetectorEnabled: false}));""")
            page = context.new_page()
            requests, errors, failures, visited = [], [], [], []
            page.on("request", lambda request: requests.append(request.url))
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on(
                "response",
                lambda response: failures.append((response.status, response.url)) if response.status >= 400 else None,
            )

            def local_only(route):
                assert route.request.url.startswith(origin + "/"), "Unexpected off-origin SQLite request"
                route.continue_()

            context.route("**/*", local_only)
            for path, heading in destinations(task.json()["id"]):
                response = page.goto(origin + path)
                assert response.status == 200
                page.get_by_role(
                    "heading", name="Preferences" if heading == "Workspace Preferences" else heading, exact=True
                ).wait_for()
                page.wait_for_load_state("networkidle")
                assert page.locator('meta[name="timetrace-workspace"]').count() == 0
                visited.append(path)
            assert_new_plan_tags_do_not_reuse_prior_input(page, origin)
            assert not any("/api/workspace/" in url for url in requests), requests
            assert errors == failures == [], (errors, failures)
            (tmp_path / "local-page-observations.json").write_text(
                json.dumps(
                    {"width": width, "visited": visited, "requests": requests, "errors": errors, "failures": failures}
                )
            )
        finally:
            context.close()
            if process.poll() is None:
                process.terminate()
            process.wait(timeout=15)
