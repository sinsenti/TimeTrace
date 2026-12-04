"""Opt-in built Statistics canvas workflows, with real loopback SQLite and PostgreSQL servers."""

import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest
from alembic import command
from alembic.config import Config
from sqlmodel import Session
from test_dashboard_starters import NAMES, add_evidence, sqlite_database
from test_hosted_preferences_151_browser import browser as browser
from test_hosted_statistics_152 import statistics_url as statistics_url
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db import hosted_migrate
from timetrace.db.models import Dashboard


@pytest.fixture
def built_workspace(request, tmp_path):
    if os.getenv("TIMETRACE_STARTERS_BROWSER") != "1":
        pytest.skip("set TIMETRACE_STARTERS_BROWSER=1 after building React")
    backend, existing = request.param
    path = tmp_path / "workspace.db"
    env = {
        **os.environ,
        "TIMETRACE_DB_FILE": str(path),
        "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
        "TIMETRACE_SQL_WIDGETS_ENABLED": "false",
        "LANGSMITH_TRACING": "false",
    }
    if backend == "postgres":
        engine = request.getfixturevalue("pg_engine")
        if existing:
            cfg = Config()
            cfg.set_main_option("script_location", str(Path(hosted_migrate.__file__).with_name("hosted_migrations")))
            with engine.begin() as conn:
                cfg.attributes["connection"] = conn
                command.upgrade(cfg, "0007_task_launcher_161")
    else:
        engine = sqlite_database(path, "0034_local_all_day_events" if existing else "head")
        request.addfinalizer(engine.dispose)
    if existing:
        with Session(engine) as db:
            db.add_all(
                [
                    Dashboard(name="My fieldwork", slug="my-fieldwork"),
                    Dashboard(name="My reviews", slug="my-reviews", position=1),
                ]
            )
            db.commit()
    if backend == "postgres":
        runtime = request.getfixturevalue("statistics_url")
        env["TIMETRACE_HOSTED_DATABASE_URL"] = runtime.render_as_string(hide_password=False)
        app = "from timetrace.hosted import create_hosted_app; app = create_hosted_app(workspace_ui=True); "
    else:
        app = "from timetrace.main import create_daemon_app; app = create_daemon_app(); "
    add_evidence(engine)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    script = f"import uvicorn; {app}uvicorn.run(app, host='127.0.0.1', port={port})"
    path_log = tmp_path / "server.log"
    with path_log.open("w") as log:
        process = subprocess.Popen([sys.executable, "-P", "-c", script], env=env, stdout=log, stderr=log)
        try:
            for _ in range(150):
                assert process.poll() is None, path_log.read_text()
                try:
                    if httpx.get(origin + "/health").status_code == 200:
                        break
                except httpx.ConnectError:
                    pass
                time.sleep(0.1)
            else:
                pytest.fail(path_log.read_text())
            yield origin
        finally:
            process.terminate()
            process.wait(timeout=15)


@pytest.fixture
def canvas(built_workspace, browser):
    origin = built_workspace
    context = browser.new_context(timezone_id="UTC", viewport={"width": 1440, "height": 950})
    page = context.new_page()
    errors, failures, requests = [], [], []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on(
        "response",
        lambda response: failures.append((response.url, response.status)) if response.status >= 400 else None,
    )
    page.on("request", lambda request: requests.append(request.url))

    def loopback_only(route):
        if not route.request.url.startswith(origin + "/"):
            route.abort()
        else:
            route.continue_()

    context.route("**/*", loopback_only)
    try:
        page.goto(origin + "/stats")
        yield page, origin
        assert errors == []
        assert failures == []
        assert all(url.startswith(origin + "/") and "/analytics/sql" not in url for url in requests)
    finally:
        context.close()


@pytest.mark.parametrize("built_workspace", [("sqlite", False), ("postgres", False)], indirect=True)
def test_fresh_canvas_edits_reorders_deletes_last_and_restores(canvas):
    page, origin = canvas
    board_tabs = page.get_by_role("navigation", name="Saved dashboards", exact=True)
    title = page.locator("#statistics-dashboard-title")
    actions = page.get_by_role("button", name="Rename dashboard", exact=True)
    actions.wait_for()
    assert title.inner_text() == "Overview"
    assert board_tabs.get_by_role("link").all_text_contents() == NAMES
    page.get_by_label("More actions for Elapsed recorded time today", exact=True).click()
    page.get_by_role("button", name="Edit Elapsed recorded time today", exact=True).click()
    page.get_by_label("Title", exact=True).fill("Coastal minutes today")
    page.get_by_role("button", name="Save widget", exact=True).click()
    move_later = page.get_by_role("button", name="Move Coastal minutes today later", exact=True)
    menu = page.get_by_label("More actions for Coastal minutes today", exact=True)
    menu.wait_for()
    # The editor restores focus to its launcher if the saved card is still mounted.
    if not move_later.is_visible():
        menu.click()
    move_later.click()
    page.get_by_role("button", name="Move Coastal minutes today earlier", exact=True).wait_for()
    board_tabs.get_by_role("link", name="Focus & Activity", exact=True).click()
    actions.click()
    page.get_by_label("Dashboard name", exact=True).fill("Coastal focus")
    page.get_by_role("dialog").get_by_role("button", name="Rename dashboard", exact=True).click()
    page.get_by_role("button", name="Move dashboard earlier", exact=True).click()
    page.wait_for_function("document.querySelector('.statistics-tabs a').textContent === 'Coastal focus'")
    page.reload()
    page.get_by_role("heading", name="Coastal focus", exact=True).wait_for()
    assert board_tabs.get_by_role("link").all_text_contents() == ["Coastal focus", "Overview", *NAMES[2:]]
    board_tabs.get_by_role("link", name="Overview", exact=True).click()
    page.get_by_role("heading", name="Coastal minutes today", exact=True).wait_for()
    assert (
        page.get_by_role("heading", name="Elapsed recorded time this week", exact=True)
        .locator("xpath=following::h3[1]")
        .inner_text()
        == "Coastal minutes today"
    )
    page.get_by_label("More actions for Coastal minutes today", exact=True).click()
    page.get_by_role("button", name="Remove Coastal minutes today", exact=True).click()
    page.get_by_role("button", name="Remove widget", exact=True).click()
    page.get_by_role("heading", name="Coastal minutes today", exact=True).wait_for(state="detached")
    page.reload()
    page.get_by_role("heading", name="Elapsed recorded time this week", exact=True).wait_for()
    assert page.get_by_role("heading", name="Coastal minutes today", exact=True).count() == 0
    for _ in range(4):
        page.get_by_role("button", name="Delete dashboard", exact=True).click()
        page.get_by_role("dialog").get_by_role("button", name="Delete dashboard", exact=True).click()
        page.get_by_role("dialog").wait_for(state="detached")
    page.get_by_text("No saved dashboards.", exact=True).wait_for()
    page.reload()
    page.get_by_text("No saved dashboards.", exact=True).wait_for()
    assert page.request.get(origin + "/api/dashboards").json() == []
    page.get_by_role("button", name="Restore starter dashboards", exact=True).click()
    page.get_by_role("heading", name="Overview", exact=True).wait_for()
    assert board_tabs.get_by_role("link").all_text_contents() == NAMES
    assert page.get_by_role("button", name="Add starter dashboards", exact=True).count() == 0


@pytest.mark.parametrize("built_workspace", [("sqlite", False), ("postgres", False)], indirect=True)
@pytest.mark.parametrize("width", [1440, 390])
def test_quiet_cards_disclose_accounting_and_saved_definition_independently(built_workspace, browser, width):
    phone = width == 390
    with browser.new_context(timezone_id="UTC", viewport={"width": width, "height": 950}, has_touch=phone) as context:
        page = context.new_page()
        page.goto(built_workspace + "/stats")
        chart = page.get_by_role("article", name="Daily elapsed recorded time", exact=True)
        other = page.get_by_role("article", name="Elapsed recorded time by tag (overlapping)", exact=True)
        details = chart.get_by_text("Details", exact=True)
        definition = chart.get_by_text("Saved definition", exact=True)
        accounting = chart.get_by_text("Elapsed recorded time (clock coverage).", exact=False)
        source = chart.get_by_text("recorded_work / elapsed_recorded_time", exact=True)
        chart.get_by_role("img", name="Daily elapsed recorded time chart.", exact=False).wait_for()
        chart.get_by_text("1.8h", exact=True).wait_for()
        other.get_by_text("Totals overlap.", exact=False).wait_for()
        assert not accounting.is_visible()
        assert not definition.is_visible()
        assert not chart.get_by_role("table").is_visible()
        if phone:
            details.tap()
        else:
            details.focus()
            page.keyboard.press("Enter")
        accounting.wait_for()
        chart.get_by_role("cell", name="1.75", exact=True).wait_for()
        definition.wait_for()
        assert not source.is_visible()
        assert not other.get_by_text("Saved definition", exact=True).is_visible()
        if phone:
            definition.tap()
        else:
            definition.focus()
            page.keyboard.press("Space")
        source.wait_for()
        chart.get_by_text("Resolved range (UTC, end exclusive)", exact=True).wait_for()
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")


@pytest.mark.parametrize("built_workspace", [("sqlite", True), ("postgres", True)], indirect=True)
def test_upgraded_canvas_adds_starters_without_switching_saved_selection(canvas):
    page, origin = canvas
    board_tabs = page.get_by_role("navigation", name="Saved dashboards", exact=True)
    add = page.get_by_role("button", name="Add starter dashboards", exact=True)
    add.wait_for()
    assert board_tabs.get_by_role("link").all_text_contents() == ["My fieldwork", "My reviews"]
    board_tabs.get_by_role("link", name="My reviews", exact=True).click()
    page.get_by_role("heading", name="My reviews", exact=True).wait_for()
    page.goto(origin + "/stats")  # The remembered selection, without an explicit dashboard id.
    page.get_by_role("heading", name="My reviews", exact=True).wait_for()
    add.click()
    board_tabs.get_by_role("link", name="Habits & Reviews", exact=True).wait_for()
    assert board_tabs.get_by_role("link").all_text_contents() == ["My fieldwork", "My reviews", *NAMES]
    page.reload()
    page.get_by_role("heading", name="My reviews", exact=True).wait_for()
    assert add.count() == 0
