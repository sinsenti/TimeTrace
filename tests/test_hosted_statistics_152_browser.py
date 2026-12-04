"""Built React Statistics -> real FastAPI/PostgreSQL, with replacement process."""

import json
import re

import pytest
from test_hosted_preferences_151_browser import browser as browser
from test_hosted_preferences_151_browser import workspace_process as workspace_process
from test_hosted_statistics_152 import statistics_url as statistics_url
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine


@pytest.fixture
def preferences_url(statistics_url, pg_engine):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.workspace_preferences TO {statistics_url.username}")
    from datetime import datetime

    from sqlmodel import Session

    from timetrace.db.models import Session as StoredSession

    with Session(pg_engine) as db:
        db.add_all(
            [
                StoredSession(
                    start_time=datetime(2000, 1, 4, 8, 30), end_time=datetime(2000, 1, 4, 9, 30), duration_seconds=3600
                ),
                StoredSession(
                    start_time=datetime(2000, 1, 3, 8, 30), end_time=datetime(2000, 1, 3, 9), duration_seconds=1800
                ),
            ]
        )
        db.commit()
    return statistics_url


@pytest.mark.parametrize("width", [1280, 390])
def test_statistics_saved_widget_export_reload_and_restart(browser, workspace_process, tmp_path, width):
    origin, restart = workspace_process
    context = browser.new_context(
        timezone_id="Asia/Tokyo", accept_downloads=True, viewport={"width": width, "height": 900}
    )
    page = context.new_page()
    errors, failures, requests = [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on(
        "response",
        lambda response: failures.append((response.url, response.status)) if response.status >= 400 else None,
    )
    page.on("request", lambda request: requests.append(request.url))

    def loopback_only(route):
        assert route.request.url.startswith(origin + "/")
        route.continue_()

    context.route("**/*", loopback_only)
    page.goto(origin + "/settings-preview")
    page.get_by_label("Reporting timezone (IANA)", exact=True).fill("America/Los_Angeles")
    page.get_by_label("First day of week", exact=True).select_option("0")
    page.get_by_role("button", name="Save workspace Preferences", exact=True).click()
    page.get_by_text("Workspace Preferences saved.", exact=True).wait_for()
    if width == 390:
        page.get_by_role("button", name="More", exact=True).click()
    page.get_by_role("link", name="Statistics", exact=True).click()
    if width == 390:
        page.get_by_text("Actions", exact=True).click()
    page.get_by_role("button", name="New dashboard", exact=True).click()
    page.get_by_label("Dashboard name", exact=True).fill("Synthetic field report")
    page.get_by_role("button", name="Create dashboard", exact=True).click()
    page.get_by_role("heading", name="Synthetic field report", exact=True).wait_for()
    page.get_by_role("button", name="Performed time preset", exact=True).click()
    page.get_by_label("Title", exact=True).fill("Saved performed comparison")
    page.get_by_role("combobox", name=re.compile("^Date range")).select_option("custom")
    page.get_by_label("Range start (local date)", exact=True).fill("2000-01-04")
    page.get_by_label("Range end (inclusive)", exact=True).fill("2000-01-04")
    page.get_by_role("button", name="Add widget", exact=True).last.click()
    page.get_by_role("heading", name="Saved performed comparison", exact=True).wait_for()
    if width == 390:
        page.get_by_text("Actions", exact=True).click()
    page.get_by_label("More actions for Saved performed comparison", exact=True).click()
    page.get_by_role("button", name="Edit Saved performed comparison", exact=True).click()
    page.get_by_label("Title", exact=True).fill("Reopened comparison")
    page.get_by_role("button", name="Save widget", exact=True).click()
    page.get_by_role("heading", name="Reopened comparison", exact=True).wait_for()
    saved_url = page.url
    for replace in (False, True):
        if replace:
            restart()
        page.reload()
        page.get_by_role("heading", name="Reopened comparison", exact=True).wait_for()
        page.get_by_text(
            "Requested timezone: America/Los_Angeles. Week starts Sunday. Session buckets use the local start day.",
            exact=True,
        ).wait_for()
        assert page.url == saved_url
    report = page.get_by_role("article", name="Reopened comparison", exact=True)
    report.get_by_role("img").wait_for()
    report.get_by_text(re.compile(r"vs Previous period.*Jan 3, 2000")).wait_for()
    report.get_by_text("Details", exact=True).click()
    assert not report.get_by_text("Baseline range (UTC, end exclusive)", exact=True).is_visible()
    report.get_by_text("Saved definition", exact=True).click()
    report.get_by_text("America/Los_Angeles; week starts Sunday", exact=True).wait_for()
    report.get_by_text(re.compile(r"2000-01-03T08:00:00.*2000-01-04T08:00:00")).wait_for()
    actions = page.get_by_label("More actions for Reopened comparison", exact=True)
    export = page.get_by_role("button", name="Export complete Reopened comparison", exact=True)
    assert not export.is_visible()
    if width == 390:
        actions.click()
    else:
        actions.focus()
        page.keyboard.press("Enter")
        page.keyboard.press("Tab")
        assert export.evaluate("element => element === document.activeElement")
    with page.expect_download() as downloaded:
        page.get_by_role("button", name="Export complete Reopened comparison", exact=True).click()
    target = tmp_path / "report.json"
    downloaded.value.save_as(target)
    exported = json.loads(target.read_text())
    assert exported["context"] == {"timezone": "America/Los_Angeles", "first_day_of_week": 0}
    assert exported["query"]["comparison"]["mode"] == "previous_period"
    assert exported["result"]["row_count"] == 1
    assert exported["result"]["rows"][0]["value"] == 1
    assert exported["result"]["rows"][0]["comparison_value"] == 0.5
    assert exported["result"]["rows"][0]["delta"] == 0.5
    assert exported["baseline"]["row_count"] == 1
    assert exported["baseline"]["rows"][0]["value"] == 0.5
    assert exported["result"]["meta"]["truncated"] is False
    assert exported["baseline"]["meta"]["truncated"] is False
    if width == 390:
        page.get_by_text("Actions", exact=True).click()
    page.get_by_role("button", name="Add widget", exact=True).click()
    page.get_by_label("Title", exact=True).wait_for()
    assert page.get_by_role("button", name="SQL", exact=True).count() == 0
    page.get_by_role("button", name="Cancel", exact=True).click()
    assert not errors
    assert not failures, failures
    assert not any("/analytics/sql" in url or "/api/ai/" in url or "/google-calendar/" in url for url in requests)
    context.close()


def test_oversized_export_and_retained_sql_do_not_download_or_execute(browser, workspace_process, pg_engine):
    from sqlmodel import Session

    from timetrace.db.models import Dashboard, DashboardWidget, Task
    from timetrace.interfaces.api.schemas import SqlWidgetQuery, SqlWidgetSpec

    origin, _ = workspace_process
    with Session(pg_engine) as db:
        db.add_all([Task(title=f"Export fixture {i}", category=f"group-{i:04}") for i in range(2001)])
        board = Dashboard(name="Retained history", slug="retained-history")
        db.add(board)
        db.flush()
        db.add(
            DashboardWidget(
                dashboard_id=board.id,
                title="Retained SQL",
                spec_json=SqlWidgetSpec(sql=SqlWidgetQuery(sql="SELECT 1 AS value")).model_dump_json(),
            )
        )
        db.commit()
        retained_id = board.id
    context = browser.new_context(accept_downloads=True)
    page = context.new_page()
    downloads, requests, errors = [], [], []
    page.on("download", lambda download: downloads.append(download))
    page.on("request", lambda request: requests.append(request.url))
    page.on("pageerror", lambda error: errors.append(str(error)))
    board = page.request.post(origin + "/api/dashboards", data={"name": "Oversized fixture"}).json()
    widget = page.request.post(
        origin + f"/api/dashboards/{board['id']}/widgets",
        data={
            "title": "Oversized categories",
            "spec": {
                "mode": "structured",
                "query": {
                    "source": "tasks",
                    "measure": "task_count",
                    "group_by": ["category"],
                    "limit": 1,
                },
            },
        },
    )
    assert widget.status == 201, widget.text()
    page.goto(origin + f"/stats-preview?dashboard={board['id']}")
    page.get_by_text("Showing the first 1 rows.", exact=True).wait_for()
    page.get_by_label("More actions for Oversized categories", exact=True).click()
    page.get_by_role("button", name="Export complete Oversized categories", exact=True).click()
    page.get_by_role("alert").filter(has_text="Complete export exceeds 2000 rows").wait_for()
    assert downloads == []
    page.goto(origin + f"/stats-preview?dashboard={retained_id}")
    page.get_by_text("This saved SQL widget is retained, but raw SQL is unavailable on hosted.", exact=True).wait_for()
    page.get_by_label("More actions for Retained SQL", exact=True).click()
    assert not page.get_by_role("button", name="Export complete Retained SQL", exact=True).is_visible()
    page.get_by_role("button", name="Edit Retained SQL", exact=True).click()
    page.get_by_text(
        "This saved SQL widget is retained, but SQL widgets are unavailable in this workspace.", exact=True
    ).wait_for()
    assert page.get_by_role("button", name="Save widget", exact=True).is_disabled()
    assert not any("/analytics/sql" in url for url in requests)
    assert errors == []
    assert downloads == []
    context.close()


@pytest.mark.parametrize("width", [1280, 390])
def test_overview_inspection_clicks_use_chart_zone_and_read_only_evidence(browser, workspace_process, pg_engine, width):
    from datetime import datetime

    from sqlmodel import Session

    from timetrace.db.models import Dashboard, DashboardStarterState, Task
    from timetrace.db.models import Session as StoredSession

    origin, _ = workspace_process
    with Session(pg_engine) as db:
        board = Dashboard(name="Overview", slug="overview", is_seeded=True)
        board_id = board.id
        db.add_all([board, DashboardStarterState()])
        task = Task(title="Inspection fieldwork", estimated_minutes=60)
        db.add(task)
        db.flush()
        for stamp, seconds, notes, tags, task_id in [
            ("2024-03-10T07:30:00", 7200, "Whole interval before LA midnight", "#midnight", None),
            ("2024-03-10T08:30:00", 3600, "Before spring gap", "#fieldwork", task.id),
            ("2024-03-10T10:30:00", 7200, "After spring gap", "#gap", None),
        ]:
            db.add(
                StoredSession(
                    task_id=task_id,
                    start_time=datetime.fromisoformat(stamp),
                    duration_seconds=seconds,
                    tags=tags,
                    notes=notes,
                )
            )
        db.commit()
    context = browser.new_context(timezone_id="Asia/Tokyo", viewport={"width": width, "height": 900})
    page = context.new_page()
    errors, failures, requests = [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on(
        "response",
        lambda response: failures.append((response.url, response.status)) if response.status >= 400 else None,
    )
    page.on("request", lambda request: requests.append((request.method, request.url, request.post_data)))

    def loopback_only(route):
        assert route.request.url.startswith(origin + "/")
        route.continue_()

    context.route("**/*", loopback_only)
    page.goto(origin + "/settings-preview")
    page.get_by_label("Reporting timezone (IANA)", exact=True).fill("America/Los_Angeles")
    page.get_by_role("button", name="Save workspace Preferences", exact=True).click()
    page.get_by_text("Workspace Preferences saved.", exact=True).wait_for()
    # These inspection cases belong to the legacy default widgets, retained on upgraded workspaces.
    saved = page.request.post(origin + f"/api/dashboards/{board_id}/reset").json()
    board = saved
    widgets = {widget["seed_key"]: widget for widget in saved["widgets"]}
    daily = widgets["daily_trend"]
    daily["spec"]["query"]["date_range"] = {"preset": "custom", "start_date": "2024-03-09", "end_date": "2024-03-10"}
    changed = page.request.put(
        origin + f"/api/dashboards/{board['id']}/widgets/{daily['id']}", data={"spec": daily["spec"]}
    )
    assert changed.status == 200, changed.text()
    inspection_start = len(requests)
    page.goto(origin + f"/stats-preview?dashboard={board['id']}")
    page.get_by_role("heading", name="Overview", exact=True).wait_for()
    trend = page.locator(f"#widget_{daily['id']}").get_by_role("img")
    trend.wait_for()
    bounds = trend.bounding_box()
    # The first of the two fixed-range bars (Mar 9) is two hours high; click its interior.
    position = {"x": bounds["width"] * 0.30, "y": bounds["height"] * 0.70}
    trend.click(position=position)
    page.get_by_role("heading", name="Report inspection", exact=True).wait_for()
    page.get_by_text("1 matching stored sessions totaling 2 hours", exact=True).wait_for()
    page.get_by_role("link", name="Close inspection", exact=True).click()
    for seed, label, expected in [
        ("tags_breakdown", "#fieldwork", "1 matching stored sessions"),
        ("estimation_breakdown", "accurate", "1 matching tasks"),
        ("daily_trend", "Mar 9", "1 matching stored sessions totaling 2 hours"),
        ("daily_trend", "Mar 10", "2 matching stored sessions totaling 3 hours"),
    ]:
        card = page.locator(f"#widget_{widgets[seed]['id']}")
        card.get_by_text("Details", exact=True).click()
        # Label spelling is supplied by the existing chart, not a synthetic target URL.
        link = card.get_by_role("link", name=re.compile("^Inspect " + re.escape(label)))
        link.click()
        page.get_by_role("heading", name="Report inspection", exact=True).wait_for()
        page.get_by_text(expected, exact=True).wait_for(timeout=10000)
        if seed == "estimation_breakdown":
            page.get_by_role("link", name="Inspection fieldwork", exact=True).wait_for()
        if label == "Mar 9":
            page.get_by_text("Whole interval before LA midnight", exact=True).wait_for()
        page.get_by_role("link", name="Close inspection", exact=True).click()
    assert errors == []
    assert failures == [], failures
    assert not any("/sessions" in url or "/analytics/sql" in url for _, url, _ in requests)
    inspections = [json.loads(body) for method, url, body in requests if url.endswith("/analytics/inspection")]
    assert {body["kind"] for body in inspections} == {"tag", "estimation", "day"}
    assert all(body["timezone"] == "America/Los_Angeles" for body in inspections)
    assert all(
        method == "GET" or method == "POST" and url in {origin + "/analytics/query", origin + "/analytics/inspection"}
        for method, url, _ in requests[inspection_start:]
    )
    context.close()
