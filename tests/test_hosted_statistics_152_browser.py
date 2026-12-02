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
    page.get_by_role("button", name="Export complete Oversized categories", exact=True).click()
    page.get_by_role("alert").filter(has_text="Complete export exceeds 2000 rows").wait_for()
    assert downloads == []
    page.goto(origin + f"/stats-preview?dashboard={retained_id}")
    page.get_by_text("This saved SQL widget is retained, but raw SQL is unavailable on hosted.", exact=True).wait_for()
    page.get_by_role("button", name="Edit Retained SQL", exact=True).click()
    page.get_by_text(
        "This saved SQL widget is retained, but SQL widgets are unavailable in this workspace.", exact=True
    ).wait_for()
    assert page.get_by_role("button", name="Save widget", exact=True).is_disabled()
    assert not any("/analytics/sql" in url for url in requests)
    assert errors == []
    assert downloads == []
    context.close()
