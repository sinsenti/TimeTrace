"""Built Weekly Review -> PostgreSQL, existing review edits and real Markdown download."""

import re

import pytest
from test_hosted_preferences_151_browser import browser as browser
from test_hosted_preferences_151_browser import workspace_process as workspace_process
from test_hosted_reviews_148 import review_runtime_url as review_runtime_url
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_hosted_weekly_export_153 import weekly_fixture as weekly_fixture
from test_postgres_spike import pg_engine as pg_engine


@pytest.fixture
def preferences_url(weekly_fixture, pg_engine):
    url, _ = weekly_fixture
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.workspace_preferences TO {url.username}")
    return url


@pytest.mark.parametrize("width", [1280, 390])
def test_weekly_exact_context_review_reload_restart_and_markdown(
    browser, workspace_process, weekly_fixture, tmp_path, width
):
    origin, restart = workspace_process
    _, task_id = weekly_fixture
    context = browser.new_context(
        timezone_id="Asia/Tokyo", accept_downloads=True, viewport={"width": width, "height": 950}
    )
    page = context.new_page()
    errors, failures, requests = [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on(
        "response",
        lambda response: failures.append((response.url, response.status)) if response.status >= 400 else None,
    )
    page.on("request", lambda request: requests.append((request.method, request.url)))

    def loopback_only(route):
        assert route.request.url.startswith(origin + "/")
        route.continue_()

    context.route("**/*", loopback_only)
    page.goto(origin + "/settings-preview")
    page.get_by_label("Reporting timezone (IANA)", exact=True).fill("America/New_York")
    page.get_by_label("First day of week", exact=True).select_option("0")
    page.get_by_role("button", name="Save workspace Preferences", exact=True).click()
    page.get_by_text("Workspace Preferences saved.", exact=True).wait_for()
    if width == 390:
        page.get_by_role("button", name="More", exact=True).click()
    page.get_by_role("link", name="Weekly review", exact=True).click()
    page.get_by_role("heading", name="Your week, in perspective.", exact=True).wait_for()
    saved_evidence_url = origin + "/agenda?start=2000-04-02T05:00:00Z&end=2000-04-09T04:00:00Z"
    before = page.request.get(saved_evidence_url).json()["items"]
    page.goto(origin + "/weekly-review-preview?week_start=2000-04-03&view=C&context_revision=1")
    page.get_by_text("2000-04-02 – 2000-04-08", exact=True).wait_for(timeout=10000)
    totals = page.get_by_role("definition")
    assert totals.all_text_contents()[:4] == ["4.00h", "3.00h", "2.00h", "2.00h"]
    day = page.locator(".weekly-comparison").get_by_role("link").first
    assert "date=2000-04-02" in day.get_attribute("href")
    task = page.get_by_role("link", name="Weekly field evidence", exact=True).first
    assert f"task={task_id}" in task.get_attribute("href")
    assert "return=" in task.get_attribute("href")
    weekly_url = page.url
    assert "context_revision=1" in weekly_url
    page.get_by_role("button", name="Back to overview", exact=True).click()
    page.get_by_role("button", name="Review this week", exact=True).click()
    assert page.url == weekly_url
    page.goto(origin + day.get_attribute("href"))
    page.get_by_label("Notes", exact=True).first.fill("Weekly reflection in existing day review")
    page.get_by_role("button", name="Save day review", exact=True).first.click()
    page.get_by_text("Saved submitted values.", exact=True).first.wait_for()
    review_url = page.url
    for replace in (False, True):
        if replace:
            restart()
        page.goto(review_url)
        try:
            page.get_by_role("button", name="Save day review", exact=True).first.wait_for(timeout=5000)
        except Exception:
            pytest.fail(str((errors, failures, page.locator("body").inner_text())))
        assert page.get_by_label(re.compile("^Notes")).first.input_value() == "Weekly reflection in existing day review"
        page.goto(weekly_url)
        page.get_by_text("2000-04-02 – 2000-04-08", exact=True).wait_for()
        assert totals.all_text_contents()[:4] == ["4.00h", "3.00h", "2.00h", "2.00h"]
    page.goto(origin + "/calendar-preview?date=2000-04-02&view=timeGridDay")
    page.get_by_role("button", name="Export Markdown", exact=True).click()
    page.get_by_label(re.compile("^Scope")).select_option("all_date_range")
    page.get_by_label("Start date (UTC)", exact=True).fill("2000-04-02")
    page.get_by_label("End date (UTC)", exact=True).fill("2000-04-02")
    preview = page.get_by_role("textbox", name=re.compile("^Generated Markdown preview"))
    preview.wait_for()
    page.wait_for_function("document.querySelector('textarea')?.value.includes('Sessions Log (2 entries)')")
    original = preview.input_value()
    assert original.count("Exact saved evidence") == 2
    with page.expect_download() as downloaded:
        page.get_by_role("button", name="Download (.md) · Ctrl+Enter", exact=True).click()
    path = tmp_path / "actual.md"
    downloaded.value.save_as(path)
    assert path.read_text() == original
    assert page.request.get(saved_evidence_url).json()["items"] == before
    assert not errors, errors
    assert not failures, failures
    assert not any("/google-calendar/" in url or "/api/ai/" in url or "/analytics/sql" in url for _, url in requests)
    context.close()
