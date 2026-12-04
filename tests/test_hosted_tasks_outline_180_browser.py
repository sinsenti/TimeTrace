"""Tasks Outline through built Chromium and disposable SQLite/restricted PostgreSQL."""

import os
from urllib.parse import parse_qs, urlsplit

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_agenda_layout_163_browser import sqlite_agenda_browser
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_hosted_task_management import runtime_url as runtime_url
from test_postgres_spike import pg_engine as pg_engine


@pytest.fixture(params=["sqlite", "postgres"])
def outline_browser(request, tmp_path):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 after building React")
    pytest.importorskip("playwright.sync_api")
    if request.param == "postgres":
        restricted_url = request.getfixturevalue("runtime_url")
        return lambda width: hosted_task_browser(restricted_url, tmp_path, width=width, has_touch=width == 390)
    return lambda width: sqlite_agenda_browser(tmp_path, width)


def create_task(page, origin, title, **fields):
    path = origin + "/api/tasks"
    listing = page.request.get(path + "?status=all")
    assert listing.ok, listing.text()
    revision = listing.headers.get("etag")
    headers = {"If-Match": revision} if revision else {}
    response = page.request.post(path, headers=headers, data={"title": title, **fields})
    assert response.status == 201, response.text()
    return response.json()["id"]


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone"])
def test_outline_reopens_exact_child_with_ancestor_context_and_view_history(outline_browser, width):
    from playwright.sync_api import expect

    with outline_browser(width) as (page, origin, _restart):
        parent = create_task(page, origin, "Synthetic archive")
        child = create_task(page, origin, "Synthetic sketch", parent_id=parent, description="Original sketch")
        create_task(page, origin, "Synthetic spare", parent_id=parent)
        page.goto(origin + "/tasks-preview?view=grouped")
        view = page.get_by_role("combobox", name="View", exact=True)
        search = page.get_by_role("searchbox", name="Search tasks", exact=True)
        hierarchy = page.get_by_role("region", name="Task hierarchy", exact=True)
        inspector = page.get_by_role("complementary", name="Inline task inspector", exact=True)
        heading = inspector.get_by_role("heading", name="Task inspector", exact=True)
        child_row = hierarchy.get_by_role("button", name="Synthetic sketch", exact=True)
        title = inspector.get_by_role("textbox", name="Task title (quick syntax supported)", exact=True)

        expect(view.get_by_role("option", name="Outline", exact=True)).to_be_attached()
        view.select_option("outline")
        child_row.click()
        expect(heading).to_be_focused()
        expect(title).to_have_value("Synthetic sketch")
        expect(child_row).to_have_attribute("aria-current", "true")

        search.fill("Synthetic sketch")
        expect(hierarchy.get_by_role("button", name="Synthetic archive", exact=True)).to_be_visible()
        expect(hierarchy.get_by_text("Parent context", exact=False)).to_be_visible()
        expect(hierarchy.get_by_role("button", name="Synthetic spare", exact=True)).to_have_count(0)
        selected_link = f"{origin}/tasks-preview?view=outline&q=Synthetic+sketch&selected={child}"
        expect(page).to_have_url(selected_link)
        detail = inspector.get_by_role("link", name="Open full Task details (new tab)", exact=True)
        detail_query = parse_qs(urlsplit(detail.get_attribute("href")).query)
        assert detail_query["task"] == [child]
        assert detail_query["return"] == [selected_link.removeprefix(origin)]

        page.reload()
        expect(page).to_have_url(selected_link)
        expect(child_row).to_have_attribute("aria-current", "true")
        expect(title).to_have_value("Synthetic sketch")
        tree_box, panel_box = hierarchy.bounding_box(), inspector.bounding_box()
        if width == 390:
            assert panel_box["y"] >= tree_box["y"] + tree_box["height"]
        else:
            assert panel_box["x"] >= tree_box["x"] + tree_box["width"]
            assert panel_box["y"] == tree_box["y"]
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

        inspector.get_by_role("button", name="Back to hierarchy", exact=True).click()
        expect(child_row).to_be_focused()
        expect(title).to_have_value("Synthetic sketch")
        view.select_option("grouped")
        search.fill("Synthetic spare")
        grouped_link = f"{origin}/tasks-preview?view=grouped&q=Synthetic+spare&selected={child}"
        expect(page).to_have_url(grouped_link)
        expect(inspector).to_be_hidden()
        page.go_back()
        expect(page).to_have_url(selected_link)
        expect(search).to_have_value("Synthetic sketch")
        expect(child_row).to_have_attribute("aria-current", "true")
        expect(title).to_have_value("Synthetic sketch")
        page.go_forward()
        expect(page).to_have_url(grouped_link)
        expect(inspector).to_be_hidden()
        page.go_back()
        expect(page).to_have_url(selected_link)
        expect(title).to_have_value("Synthetic sketch")

        search.fill("Does not match")
        expect(hierarchy.get_by_role("status")).to_contain_text("Its editor is retained")
        expect(title).to_have_value("Synthetic sketch")
        inspector.get_by_role("button", name="Close inspector", exact=True).click()
        expect(hierarchy.get_by_role("heading", name="Task hierarchy", exact=True)).to_be_focused()
        assert "selected=" not in page.url


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone"])
def test_inline_edit_keeps_scoped_drafts_and_persists_only_exact_task(outline_browser, width):
    from playwright.sync_api import expect

    with outline_browser(width) as (page, origin, restart):
        parent = create_task(page, origin, "Synthetic archive", description="Parent unchanged")
        child = create_task(page, origin, "Synthetic sketch", parent_id=parent, description="Original sketch")
        exact = f"{origin}/api/tasks/{child}"
        original = page.request.get(exact)
        link = f"{origin}/tasks-preview?view=outline&selected={child}"
        page.goto(link)
        hierarchy = page.get_by_role("region", name="Task hierarchy", exact=True)
        parent_row = hierarchy.get_by_role("button", name="Synthetic archive", exact=True)
        child_row = hierarchy.get_by_role("button", name="Synthetic sketch", exact=True)
        inspector = page.get_by_role("complementary", name="Inline task inspector", exact=True)
        view = page.get_by_role("combobox", name="View", exact=True)
        props = inspector.get_by_role("region", name="Edit task properties", exact=True)
        description = props.get_by_role("textbox", name="Description", exact=True)
        save = props.get_by_role("button", name="Save task changes", exact=True)
        review = inspector.get_by_role("textbox", name="What went well", exact=True)
        expect(description).to_have_value("Original sketch")
        expect(child_row).to_have_attribute("aria-current", "true")
        writes = []
        page.on(
            "request", lambda req: writes.append((req.method, req.url)) if req.method not in {"GET", "HEAD"} else None
        )

        description.fill("Revised <b>literal</b> sketch")
        review.fill("Independent review draft")
        parent_row.click()
        ask = page.get_by_role("dialog", name="Change task selection?", exact=True)
        expect(ask).to_be_visible()
        ask.get_by_role("button", name="Cancel", exact=True).click()
        expect(page).to_have_url(link)
        expect(description).to_have_value("Revised <b>literal</b> sketch")
        expect(review).to_have_value("Independent review draft")
        view.select_option("grouped")
        expect(inspector).to_be_hidden()
        page.go_back()
        expect(page).to_have_url(link)
        expect(description).to_have_value("Revised <b>literal</b> sketch")
        expect(review).to_have_value("Independent review draft")

        with page.expect_event("dialog") as departure:
            page.once("dialog", lambda dialog: dialog.dismiss())
            page.evaluate("() => { setTimeout(() => location.assign('/calendar-preview'), 0); }")
        assert departure.value.type == "beforeunload"
        expect(page).to_have_url(link)
        expect(description).to_have_value("Revised <b>literal</b> sketch")
        assert writes == []

        with page.expect_response(lambda res: res.url == exact and res.request.method == "PUT") as put:
            save.click()
        assert put.value.ok, put.value.text()
        assert put.value.request.headers.get("if-match") == original.headers.get("etag")
        assert put.value.request.post_data_json == {"description": "Revised <b>literal</b> sketch"}
        expect(save).to_be_disabled()
        expect(review).to_have_value("Independent review draft")

        # Only the review is still dirty. Closing must confirm without replaying the property write.
        close = inspector.get_by_role("button", name="Close inspector", exact=True)
        close.click()
        expect(ask).to_be_visible()
        ask.get_by_role("button", name="Discard changes", exact=True).click()
        expect(child_row).to_be_focused()
        expect(description).to_have_count(0)
        assert writes == [("PUT", exact)]

        restart()
        page.goto(link)
        expect(description).to_have_value("Revised <b>literal</b> sketch")
        expect(review).to_have_value("")
        expect(save).to_be_disabled()
        assert page.request.get(exact).json()["parent_id"] == parent
        assert page.request.get(f"{origin}/api/tasks/{parent}").json()["description"] == "Parent unchanged"
        assert writes == [("PUT", exact)]
