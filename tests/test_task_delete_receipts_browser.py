"""Task deletion acknowledgment and read-only recovery at the built editor seams."""

import os
import re

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_agenda_layout_163_browser import sqlite_agenda_browser
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_hosted_task_detail_179_browser import create_task
from test_hosted_task_management import runtime_url as runtime_url
from test_postgres_spike import pg_engine as pg_engine


@pytest.mark.parametrize("backend", ["sqlite", "postgres"])
@pytest.mark.parametrize("surface", ["board", "inspector"])
@pytest.mark.parametrize("lost", [False, True], ids=["204", "lost-ack"])
def test_delete_receipt_clears_exact_task_without_replaying(request, tmp_path, backend, surface, lost):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 after building React")
    expect = pytest.importorskip("playwright.sync_api").expect
    browser = (
        hosted_task_browser(request.getfixturevalue("runtime_url"), tmp_path)
        if backend == "postgres"
        else sqlite_agenda_browser(tmp_path, 1440)
    )
    with browser as (page, origin, _restart):
        page.set_default_timeout(10000)
        task = create_task(page, origin, "Disposable sketch")
        neighbor = create_task(page, origin, "Keep this sketch")
        exact = f"{origin}/api/tasks/{task}"
        revision = page.request.get(exact).headers.get("etag")
        selection = f"?view=outline&selected={task}" if surface == "inspector" else "?view=kanban"
        page.goto(origin + "/tasks-preview" + selection)
        if surface == "board":
            card = page.get_by_role("button", name="Edit Disposable sketch", exact=True)
            card.click()
            owner = page.get_by_role("dialog", name="Edit task", exact=True)
        else:
            card = page.get_by_role("button", name="Disposable sketch", exact=True)
            owner = page.get_by_role("complementary", name="Inline task inspector", exact=True)
        owner.get_by_role("button", name="Delete task", exact=True).click()
        confirmation = page.get_by_role("dialog", name="Delete task?", exact=True)
        writes, reads = [], []

        def boundary(route):
            if route.request.method == "DELETE":
                actual = route.fetch(max_retries=0)
                writes.append((actual.status, route.request.headers.get("if-match"), actual.headers.get("etag")))
                route.abort("failed")
            elif route.request.method == "GET":
                if not reads:
                    reads.append(503)
                    route.fulfill(status=503, json={"detail": "Synthetic read failure"})
                else:
                    actual = route.fetch(max_retries=0)
                    reads.append(actual.status)
                    route.fulfill(response=actual)
            else:
                route.continue_()

        submit = confirmation.get_by_role(
            "button", name="Confirm delete" if surface == "board" else "Delete task", exact=True
        )
        if lost:
            page.route(exact, boundary)
            submit.click()
            check = page.get_by_role("button", name="Check saved task", exact=True)
            check.click()
            expect(page.get_by_text(re.compile("(Refresh|read) unavailable", re.I))).to_be_visible()
            if surface == "inspector":
                expect(page).to_have_url(re.compile(task))
                expect(owner.get_by_role("heading", name="Disposable sketch", exact=True)).to_be_visible()
            check.click()
            expect(page.get_by_role("status").filter(has_text="No write was repeated.")).to_be_visible()
            assert reads == [503, 404]
        else:
            with page.expect_response(lambda res: res.url == exact and res.request.method == "DELETE") as deleted:
                submit.click()
            writes.append(
                (deleted.value.status, deleted.value.request.headers.get("if-match"), deleted.value.headers.get("etag"))
            )
            message = "Task deleted." if surface == "board" else "Task deleted. Saved history was not erased."
            expect(page.get_by_text(message, exact=True)).to_be_visible()
        expect(confirmation).not_to_be_visible()
        expect(page).not_to_have_url(re.compile(task))
        expect(card).to_have_count(0)
        assert len(writes) == 1
        status, sent_revision, received_revision = writes[0]
        assert status == 204
        if backend == "postgres":
            assert sent_revision == revision and received_revision and received_revision != revision
        else:
            assert sent_revision is None
        assert page.request.get(exact).status == 404
        assert page.request.get(f"{origin}/api/tasks/{neighbor}").json()["title"] == "Keep this sketch"
