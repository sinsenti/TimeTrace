"""Opt-in built Statistics canvas workflows, with real loopback SQLite and PostgreSQL servers."""

import os
import socket
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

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
    original_overview = board_tabs.get_by_role("link", name="Overview", exact=True).get_attribute("href")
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
    page.wait_for_load_state("networkidle")
    reads = []
    page.on("request", lambda req: reads.append(urlsplit(req.url).path))
    page.goto(origin + original_overview)
    page.get_by_text("That saved dashboard is no longer available.", exact=False).wait_for()
    page.wait_for_load_state("networkidle")
    assert page.url == origin + original_overview
    assert [path for path in reads if path.startswith(("/api/dashboards", "/analytics/query"))] == ["/api/dashboards"]


@pytest.mark.parametrize("built_workspace", [("sqlite", False), ("postgres", False)], indirect=True)
def test_explicit_refresh_reads_each_saved_report_once(canvas):
    page, origin = canvas
    report_url = origin + "/analytics/query"
    from playwright.sync_api import expect

    settled = page.locator('.statistics-grid article[aria-busy="false"]')
    expect(settled).to_have_count(7)
    overview = page.get_by_role("navigation", name="Saved dashboards").get_by_role("link", name="Overview", exact=True)
    page.goto(origin + overview.get_attribute("href"))
    expect(settled).to_have_count(7)
    report_posts, responses, held_roster, held_detail, metadata, non_reads = [], [], [], [], [], []

    def observe(request):
        if (request.method, request.url) == ("POST", report_url):
            report_posts.append(request.post_data)
        elif request.method != "GET":
            non_reads.append((request.method, request.url))

    page.on("request", observe)
    page.on("response", lambda res: responses.append(res.status) if res.url == report_url else None)
    # Observe the initial wave from the same built app, not an inferred API request count.
    page.reload()
    expect(settled).to_have_count(7)
    page.wait_for_load_state("networkidle")
    initial = Counter(report_posts)
    assert len(report_posts) == len(initial) == 7
    report_posts.clear()
    responses.clear()
    roster_url = origin + "/api/dashboards"
    page.route(roster_url, lambda route: held_roster.append((route, route.fetch())))
    page.route(roster_url + "/*", lambda route: held_detail.append((route, route.fetch())))
    page.on("request", lambda req: metadata.append(req.url) if req.url.startswith(roster_url) else None)
    click = page.get_by_role("button", name="Refresh", exact=True)
    click.click()
    expect(page.get_by_text("Reading saved reports…", exact=True)).to_be_visible()
    expect(click).to_be_disabled()
    click.evaluate("element => element.click()")
    # Hold the real roster before detail resolution, then hold detail before reports.
    # Assert request order, not elapsed time.
    page.wait_for_timeout(300)
    assert len(held_roster) == 1
    assert metadata == [roster_url]
    assert report_posts == []
    route, roster = held_roster.pop()
    assert roster.ok
    exact_url = roster_url + "/" + roster.json()[0]["id"]
    assert page.url.endswith("dashboard=" + roster.json()[0]["id"])
    with page.expect_response(exact_url) as received:
        route.fulfill(response=roster)
        # The real exact response is held by the second intercept until the assertions finish.
        page.wait_for_timeout(400)
        assert len(held_detail) == 1
        assert metadata == [roster_url, exact_url]
        assert report_posts == []
        route, detail = held_detail.pop()
        assert detail.ok
        route.fulfill(response=detail)
    assert received.value.ok
    expect(click).to_be_enabled()
    expect(settled).to_have_count(7)
    page.wait_for_load_state("networkidle")
    assert len(report_posts) == 7
    assert Counter(report_posts) == initial
    assert responses == [200] * 7
    assert metadata == [roster_url, exact_url]
    assert non_reads == []


@pytest.mark.parametrize("built_workspace", [("sqlite", False)], indirect=True)
def test_refresh_failure_retains_the_old_context_and_retry_uses_the_latest(canvas):
    from playwright.sync_api import expect

    page, origin = canvas
    requests, held = [], []
    page.on(
        "request", lambda req: requests.append(req.post_data_json) if req.url == origin + "/analytics/query" else None
    )
    settled = page.locator('.statistics-grid article[aria-busy="false"]')
    expect(settled).to_have_count(7)
    requests.clear()
    page.route(origin + "/api/dashboards/*", lambda route: held.append((route, route.fetch())))
    page.get_by_role("button", name="Refresh", exact=True).click()
    expect(page.get_by_text("Reading saved reports…", exact=True)).to_be_visible()
    # Model the settings event another daemon tab sends while detail is pending.
    page.evaluate("""() => {
      const key = 'timetrace_user_settings';
      const current = JSON.parse(localStorage.getItem(key) || '{}');
      localStorage.setItem(key, JSON.stringify({...current, firstDayOfWeek: 0}));
      dispatchEvent(new StorageEvent('storage', {key}));
    }""")
    page.wait_for_timeout(300)
    assert len(held) == 1
    route, detail = held.pop()
    assert detail.ok
    route.abort()
    expect(page.get_by_role("alert").filter(has_text="Could not refresh saved reports.")).to_be_visible()
    expect(page.get_by_text("Week starts Monday.", exact=False).first).to_be_visible()
    expect(settled).to_have_count(7)
    assert requests == []

    with page.expect_request(lambda req: req.url.startswith(origin + "/api/dashboards/")):
        page.get_by_role("button", name="Refresh saved reports", exact=True).click()
    expect(page.get_by_text("Reading saved reports…", exact=True)).to_be_visible()
    expect(page.get_by_role("alert").filter(has_text="Could not refresh saved reports.")).to_have_count(0)
    assert len(held) == 1
    route, detail = held.pop()
    assert detail.ok
    route.fulfill(response=detail)
    expect(page.get_by_text("Week starts Sunday.", exact=False).first).to_be_visible()
    expect(settled).to_have_count(7)
    page.wait_for_load_state("networkidle")
    assert len(requests) == 7
    assert {body["first_day_of_week"] for body in requests} == {0}


@pytest.mark.parametrize("built_workspace", [("sqlite", False), ("postgres", False)], indirect=True)
@pytest.mark.parametrize("fail_first", [False, True], ids=["switch-then-fail", "fail-then-switch"])
def test_failed_refresh_from_previous_dashboard_does_not_block_current_editor(canvas, fail_first):
    from playwright.sync_api import expect

    page, origin = canvas
    board_tabs = page.get_by_role("navigation", name="Saved dashboards", exact=True)
    overview = board_tabs.get_by_role("link", name="Overview", exact=True)
    board_id = overview.get_attribute("href").split("dashboard=")[1]
    url = f"{origin}/api/dashboards/{board_id}"
    settled = page.locator('.statistics-grid article[aria-busy="false"]')
    expect(settled).to_have_count(7)
    held = []
    page.route(url, lambda route: held.append((route, route.fetch())))
    refresh = page.get_by_role("button", name="Refresh", exact=True)
    with page.expect_request(url):
        refresh.click()
    for _ in range(50):
        if held:
            break
        page.wait_for_timeout(20)
    failure = page.get_by_role("alert").filter(has_text="Could not refresh saved reports.")
    rename = page.get_by_role("button", name="Rename dashboard", exact=True)

    def fail_overview_read():
        assert len(held) == 1
        route, response = held[0]
        assert response.ok
        route.abort()

    if fail_first:
        fail_overview_read()
        expect(failure).to_be_visible()
        expect(page.get_by_role("button", name="Refresh saved reports", exact=True)).to_be_enabled()
    board_tabs.get_by_role("link", name="Focus & Activity", exact=True).click()
    expect(page.get_by_role("heading", name="Focus & Activity", exact=True)).to_be_visible()
    expect(settled).to_have_count(5)
    if not fail_first:
        expect(refresh).to_be_disabled()
        fail_overview_read()

    expect(refresh).to_be_enabled()
    expect(failure).to_have_count(0)
    expect(rename).to_be_enabled()
    rename.click()
    expect(page.get_by_label("Dashboard name", exact=True)).to_have_value("Focus & Activity")
    page.get_by_role("button", name="Cancel", exact=True).click()

    page.unroute(url)
    overview.click()
    expect(settled).to_have_count(7)
    expect(failure).to_have_count(0)
    expect(rename).to_be_enabled()


@pytest.mark.parametrize("built_workspace", [("sqlite", False), ("postgres", False)], indirect=True)
def test_unconfirmed_write_keeps_its_recovery_lock_after_selection_changes(canvas):
    from playwright.sync_api import expect

    page, origin = canvas
    board_tabs = page.get_by_role("navigation", name="Saved dashboards", exact=True)
    settled = page.locator('.statistics-grid article[aria-busy="false"]')
    expect(settled).to_have_count(7)
    writes = []

    def lose_write_response(route):
        writes.append(route.request.method)
        route.abort()

    # The browser cannot infer whether a dropped response means the write ran.
    # Abort at the boundary here so the fixture does not need a real mutation.
    page.route(origin + "/api/dashboards/reorder", lose_write_response)
    page.get_by_role("button", name="Move dashboard later", exact=True).click()
    uncertain = page.get_by_role("alert").filter(has_text="Change not acknowledged.")
    expect(uncertain).to_be_visible()
    board_tabs.get_by_role("link", name="Focus & Activity", exact=True).click()
    expect(page.get_by_role("heading", name="Focus & Activity", exact=True)).to_be_visible()
    expect(settled).to_have_count(5)
    expect(uncertain).to_be_visible()
    rename = page.get_by_role("button", name="Rename dashboard", exact=True)
    expect(rename).to_be_disabled()
    page.get_by_role("button", name="Refresh saved reports", exact=True).click()
    expect(page.get_by_text("Saved reports refreshed. Review the saved dashboard", exact=False)).to_be_visible()
    expect(rename).to_be_enabled()
    assert writes == ["POST"]


@pytest.mark.parametrize("built_workspace", [("postgres", False)], indirect=True)
def test_refresh_reads_saved_changes_and_cannot_replace_a_newer_selection(canvas):
    from playwright.sync_api import expect

    page, origin = canvas
    board_tabs = page.get_by_role("navigation", name="Saved dashboards", exact=True)
    overview = board_tabs.get_by_role("link", name="Overview", exact=True)
    focus = board_tabs.get_by_role("link", name="Focus & Activity", exact=True)
    board_id = overview.get_attribute("href").split("dashboard=")[1]
    url = f"{origin}/api/dashboards/{board_id}"
    settled = page.locator('.statistics-grid article[aria-busy="false"]')
    expect(settled).to_have_count(7)
    old_widget = page.request.get(url).json()["widgets"][0]
    widget_url = f"{url}/widgets/{old_widget['id']}"
    new_title = "Newly saved unassigned time"
    new_query = {**old_widget["spec"]["query"], "measure": "unassigned_recorded_time"}

    def external_save(title, query):
        assert page.request.put(widget_url, data={"title": title, "spec": {"mode": "structured", "query": query}}).ok

    # Only another client's explicit save changes the fixture. The browser's
    # automatic refresh must read that definition and never replay a write.
    external_save(new_title, new_query)
    failed = []
    requests = []
    page.on("request", lambda req: requests.append((req.method, urlsplit(req.url).path, req.post_data_json)))

    def drop_one_report_response(route):
        query = route.request.post_data_json["query"]
        if query == new_query and not failed:
            assert route.fetch().ok
            failed.append(query)
            route.abort()
        else:
            route.continue_()

    page.route(origin + "/analytics/query", drop_one_report_response)
    refresh = page.get_by_role("button", name="Refresh", exact=True)
    refresh.click()
    error = page.get_by_role("button", name=f"Retry {new_title}", exact=True)
    expect(error).to_be_visible()
    expect(settled).to_have_count(7)
    assert len(failed) == 1
    assert Counter(method for method, path, _ in requests if path == "/analytics/query") == {"POST": 7}
    assert [body["query"] for _, path, body in requests if path == "/analytics/query"].count(new_query) == 1
    requests.clear()
    error.click()
    expect(error).to_have_count(0)
    expect(settled).to_have_count(7)
    assert [body["query"] for _, path, body in requests if path == "/analytics/query"] == [new_query]
    page.unroute(origin + "/analytics/query")

    # Hold a real response with that saved definition while the user leaves
    # and returns to Overview. The new selection reads a newer saved definition.
    late = []
    page.route(url, lambda route: late.append((route, route.fetch())) if not late else route.continue_())
    refresh.click()
    expect(page.get_by_text("Reading saved reports…", exact=True)).to_be_visible()
    # Wait until the exact response has actually been captured, rather than
    # racing the external edit with its snapshot.
    for _ in range(50):
        if late:
            break
        page.wait_for_timeout(20)
    assert len(late) == 1
    focus.click()
    expect(page.get_by_role("article", name="Elapsed recorded time by start hour")).to_be_visible()
    latest_title = "Latest saved elapsed time"
    external_save(latest_title, old_widget["spec"]["query"])
    overview.click()
    expect(page.get_by_role("article", name=latest_title)).to_be_visible()
    expect(settled).to_have_count(7)
    route, response = late[0]
    assert response.json()["widgets"][0]["title"] == new_title
    requests.clear()
    route.fulfill(response=response)
    expect(refresh).to_be_enabled()
    expect(page.get_by_role("article", name=latest_title)).to_be_visible()
    page.wait_for_load_state("networkidle")
    assert all(method == "GET" for method, _, _ in requests)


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
