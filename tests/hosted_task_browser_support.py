"""Own loopback server and Chromium profile for hosted Tasks workflow probes."""

import os
import socket
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

import httpx
import pytest


def assert_hosted_navigation(page, current):
    permitted = {
        "Calendar": "/calendar-preview",
        "Agenda": "/agenda-preview",
        "Tasks": "/tasks-preview",
        "Statistics": "/stats-preview",
        "Habits": "/habits-preview",
        "Revision": "/revision-preview",
        "Focus & goals": "/timer-settings-preview",
        "Preferences": "/settings-preview",
        "Weekly review": "/weekly-review-preview",
    }
    navigation = page.get_by_role("navigation", name="TimeTrace destinations", exact=True)
    assert navigation.locator('[aria-current="page"]').inner_text() == current
    links = navigation.get_by_role("link").evaluate_all(
        "links => links.map(link => [link.textContent.trim(), link.getAttribute('href')])"
    )
    assert all(href.startswith("/") and not urlsplit(href).netloc for _, href in links)
    assert sorted((label, urlsplit(href).path) for label, href in links) == sorted(
        (label, path) for label, path in permitted.items() if label != current
    )


def focus_wall_clock_preamble(path: Path) -> str:
    """Set only the timer services' wall clock inside an isolated test child."""
    return f"""
from datetime import datetime
from pathlib import Path
from timetrace.services import multiple_timer_service, timer_focus_service
class Clock(datetime):
    @classmethod
    def now(cls, tz=None):
        value = datetime.fromisoformat(Path({str(path)!r}).read_text())
        return value.astimezone(tz) if tz else value.replace(tzinfo=None)
multiple_timer_service.datetime = timer_focus_service.datetime = Clock
"""


@contextmanager
def hosted_task_browser(
    url,
    tmp_path,
    *,
    width=1440,
    has_touch=False,
    timezone_id="UTC",
    preview_stage: Path | None = None,
    focus_wall_clock: Path | None = None,
):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 for the built React browser workflow")
    playwright = pytest.importorskip("playwright.sync_api")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_HOSTED_DATABASE_URL": url.render_as_string(hide_password=False),
        "TIMETRACE_DB_FILE": str(tmp_path / "unused.sqlite"),
        "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
        "LANGSMITH_TRACING": "false",
    }
    app_options = "workspace_ui=True"
    python = sys.executable
    if preview_stage is not None:
        # Real Preview middleware with loopback transport in lieu of Vercel/Neon.
        assets = preview_stage / "deploy/vercel/workspace-assets"
        app_options += f", preview_origin={origin!r}, workspace_assets=Path({str(assets)!r})"
        python = str(preview_stage / ".venv/bin/python")
        env["PYTHONPATH"] = str(preview_stage / "src")
    if focus_wall_clock is not None:
        assert preview_stage is None, "Never inject a test clock into a packaged Preview probe"
        assert focus_wall_clock.is_file() and focus_wall_clock.resolve().is_relative_to(tmp_path.resolve())
    script = (focus_wall_clock_preamble(focus_wall_clock) if focus_wall_clock is not None else "") + (
        "from pathlib import Path; import uvicorn; from timetrace.hosted import create_hosted_app; "
        f"uvicorn.run(create_hosted_app({app_options}), host='127.0.0.1', port={port})"
    )
    processes = []
    log_path = tmp_path / "management-server.log"
    with log_path.open("w") as log:

        def launch():
            process = subprocess.Popen([python, "-P", "-c", script], env=env, stdout=log, stderr=log)
            processes.append(process)
            for _ in range(150):
                assert process.poll() is None, log_path.read_text()
                try:
                    if httpx.get(origin + "/health").status_code == 200:
                        return process
                except httpx.ConnectError:
                    pass
                time.sleep(0.1)
            pytest.fail("own loopback server did not start")

        def restart():
            previous = processes[-1]
            previous.terminate()
            assert previous.wait(timeout=15) == -15
            assert launch().pid != previous.pid

        try:
            launch()
            with playwright.sync_playwright() as pw:
                browser = pw.chromium.launch(
                    executable_path=os.getenv("TIMETRACE_TEST_CHROME", "/opt/google/chrome/chrome")
                )
                context = browser.new_context(
                    timezone_id=timezone_id, viewport={"width": width, "height": 1000}, has_touch=has_touch
                )
                page = context.new_page()

                def only_local(route):
                    assert route.request.url.startswith(origin + "/"), "Unexpected off-origin request"
                    route.continue_()

                page.route("**/*", only_local)
                try:
                    yield page, origin, restart
                except BaseException:
                    (tmp_path / "browser-failure.html").write_text(page.content())
                    page.screenshot(path=str(tmp_path / "browser-failure.png"), full_page=True)
                    raise
                context.close()
                browser.close()
                assert not (tmp_path / "unused.sqlite").exists()
        finally:
            for process in processes:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=15)
