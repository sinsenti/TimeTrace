"""Opt-in built, committed Preview stage -> real ASGI -> restricted loopback PostgreSQL."""

import os
import re
import subprocess
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest
from hosted_task_browser_support import hosted_task_browser
from sqlalchemy.engine import make_url
from test_hosted_exclusion_guards_154_browser import assert_deferred_controls_absent, excluded_request
from test_hosted_full_app_156 import destinations


@pytest.fixture
def full_preview_stage():
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1" or not os.getenv("TIMETRACE_FULL_PREVIEW_LOCAL_STAGE"):
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 and TIMETRACE_FULL_PREVIEW_LOCAL_STAGE to a built stage")
    stage = Path(os.environ["TIMETRACE_FULL_PREVIEW_LOCAL_STAGE"]).resolve()
    assert (stage / ".venv/bin/python").is_file()
    assert (stage / "deploy/vercel/workspace-assets/workspace-manifest.json").is_file()
    return stage


@pytest.fixture
def full_preview_runtime():
    runtime = make_url(os.environ["TIMETRACE_FULL_PREVIEW_LOCAL_TEST_URL"])
    assert (runtime.drivername, runtime.host, runtime.database, runtime.username) == (
        "postgresql+psycopg",
        "127.0.0.1",
        "timetrace_full_preview",
        "timetrace_full_runtime",
    )
    assert runtime.port and not runtime.query
    return runtime


@pytest.mark.parametrize("trusted", [True, False], ids=["ready", "missing-git-ref"])
def test_git_preview_starts_without_assistant_graph(full_preview_stage, full_preview_runtime, tmp_path, trusted):
    # The stage has no editable project or dev/test dependencies. A new interpreter also
    # avoids pytest collection's local daemon and Assistant imports masking the startup cost.
    env = {
        "HOME": str(tmp_path),
        "PATH": os.environ["PATH"],
        "PYTHONPATH": str(full_preview_stage / "src"),
        "TIMETRACE_DB_FILE": str(tmp_path / "unused.sqlite"),
        "LANGSMITH_TRACING": "false",
        "VERCEL": "1",
        "VERCEL_ENV": "preview",
        "VERCEL_TARGET_ENV": "preview",
        "VERCEL_URL": "timetrace-synthetic.vercel.app",
        "VERCEL_GIT_PROVIDER": "github",
        "VERCEL_GIT_REPO_OWNER": "sinsenti",
        "VERCEL_GIT_REPO_SLUG": "TimeTrace",
        "VERCEL_GIT_COMMIT_SHA": "a" * 40,
        "TIMETRACE_FULL_PREVIEW_ENABLED": "1",
        "TIMETRACE_FULL_PREVIEW_DATABASE_URL": (
            "postgresql://timetrace_full_runtime:fake@ep-synthetic-pooler.us-east-2.aws.neon.tech/"
            "timetrace_full_preview?sslmode=verify-full&channel_binding=require"
        ),
        "TIMETRACE_HOSTED_CORRECTION_SECRET": "synthetic-test-signing-secret-not-for-deploy",
        "TIMETRACE_FULL_PREVIEW_LOCAL_TEST_URL": full_preview_runtime.render_as_string(hide_password=False),
    }
    if trusted:
        env["VERCEL_GIT_COMMIT_REF"] = "dev"
    result = subprocess.run(
        [
            str(full_preview_stage / ".venv/bin/python"),
            "-P",
            str(Path(__file__).with_name("preview_git_startup_probe.py")),
        ],
        cwd=full_preview_stage,
        env=env,
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert not (tmp_path / "unused.sqlite").exists()


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone-layout"])
def test_private_preview_package_routes_writes_and_receipt_after_restart(
    full_preview_stage, full_preview_runtime, tmp_path, width
):
    expect = pytest.importorskip("playwright.sync_api").expect
    with hosted_task_browser(
        full_preview_runtime, tmp_path, width=width, has_touch=width == 390, preview_stage=full_preview_stage
    ) as (
        page,
        origin,
        restart,
    ):
        errors, failures, requests = [], [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("response", lambda res: failures.append((res.status, res.url)) if res.status >= 400 else None)
        page.on("request", lambda req: requests.append(req.url))
        page.set_default_timeout(10_000)
        page.goto(origin + "/")
        assert page.url == origin + "/agenda-preview"
        page.get_by_role("heading", name="Agenda", exact=True).wait_for()
        page.get_by_role("button", name="Start unassigned", exact=True).click()
        expect(page.get_by_role("button", name="Stop & record", exact=True)).to_be_enabled()

        title = f"Synthetic Preview task {uuid4().hex[:8]}"
        page.goto(origin + "/tasks?view=grouped")
        page.get_by_role("button", name="Create task", exact=True).click()
        editor = page.get_by_role("dialog", name="Create task", exact=True)
        editor.get_by_label("Task title", exact=True).fill(title)
        with page.expect_response(lambda res: res.request.method == "POST" and res.url.endswith("/api/tasks")) as saved:
            editor.get_by_role("button", name="Save task", exact=True).click()
        assert saved.value.status == 201
        task_id = saved.value.json()["id"]
        expect(editor).to_have_count(0)

        for path, heading in destinations(task_id):
            response = page.goto(origin + path)
            assert response.status == 200 and response.headers["cache-control"] == "no-store"
            page.get_by_role("heading", name=heading, exact=True).wait_for()
            page.wait_for_load_state("networkidle")
            assert_deferred_controls_absent(page)

        page.goto(origin + "/agenda-preview")
        page.get_by_role("button", name="Stop & record", exact=True).click()
        review = page.get_by_role("dialog", name="Review Stop", exact=True)
        with page.expect_response(lambda res: res.url.endswith("/stop-commit")) as stopped:
            review.get_by_role("button", name="Save actual time", exact=True).click()
        assert stopped.value.status == 200
        result = stopped.value.json()
        request = stopped.value.request
        operation_id = request.post_data_json["operation_id"]
        (work_id,) = result["recorded_work_ids"]
        restart()
        receipt = page.request.get(origin + f"/operations/{operation_id}").json()
        assert receipt["result"] == result
        retry = page.evaluate(
            """async ({url, body}) => {
                const response = await fetch(url, {
                    method: 'POST', headers: {'Content-Type': 'application/json'}, body,
                });
                return [response.status, await response.json()];
            }""",
            {"url": request.url, "body": request.post_data},
        )
        assert retry == [200, result]
        assert page.request.get(origin + f"/recorded-work/{work_id}").json()["id"] == work_id
        assert page.request.get(origin + "/timers").json()["timers"] == []

        page.goto(origin + "/tasks?view=grouped")
        card = page.get_by_role("article", name=title, exact=True)
        expect(card).to_be_visible()
        edit = card.get_by_role("button", name=f"Edit {title}", exact=True)
        if not edit.is_visible():
            card.get_by_role("button", name=f"More about {title}", exact=True).click()
        edit.click()
        page.get_by_role("dialog", name="Edit task", exact=True).get_by_role(
            "button", name="Delete task", exact=True
        ).filter(visible=True).click()
        with page.expect_response(lambda res: res.request.method == "DELETE" and res.url.endswith(task_id)) as deleted:
            page.get_by_role("dialog", name="Delete task?", exact=True).get_by_role(
                "button", name="Confirm delete", exact=True
            ).click()
        assert deleted.value.status == 204 and deleted.value.request.post_data is None
        page.reload()
        page.get_by_role("heading", name="Tasks", exact=True).wait_for()
        assert page.request.get(origin + f"/api/tasks/{task_id}").status == 404
        assert not [url for url in requests if excluded_request(url)]
        assert errors == failures == [], (errors, failures)


def test_exact_task_details_with_mixed_preview_etags(full_preview_stage, full_preview_runtime, tmp_path):
    expect = pytest.importorskip("playwright.sync_api").expect
    with hosted_task_browser(full_preview_runtime, tmp_path, preview_stage=full_preview_stage) as (
        page,
        origin,
        _restart,
    ):
        title = f"Synthetic mixed revisions {uuid4().hex[:8]}"
        created = page.request.post(
            origin + "/api/tasks", data={"title": title, "description": "Before"}, headers={"Origin": origin}
        )
        assert created.status == 201
        task_id = created.json()["id"]
        exact = f"{origin}/api/tasks/{task_id}"
        revision = created.headers["etag"]
        assert re.fullmatch(r'"[a-f0-9]{64}"', revision)
        catalog = {"/api/tasks/statuses", "/api/tasks"}
        reads = set()
        weaken_exact = False
        diverge = False

        def preview_etag(route):
            path = urlsplit(route.request.url).path
            if route.request.method != "GET" or (path not in catalog and not weaken_exact):
                route.fallback()
                return
            response = route.fetch()
            assert response.status == 200
            headers = response.headers
            assert not headers["etag"].startswith("W/")
            reads.add(path)
            # Replay the edge rewrite over real ASGI/PostgreSQL payloads.
            # A different (valid-shaped) revision must still block the workspace.
            if diverge and path in catalog:
                headers["etag"] = 'W/"' + "0" * 64 + '"'
            else:
                headers["etag"] = "W/" + headers["etag"]
            route.fulfill(response=response, headers=headers)

        page.route(lambda url: urlsplit(url).path in catalog or url == exact, preview_etag)
        page.goto(origin + "/tasks-preview")
        page.get_by_role("link", name=title, exact=True).click()
        unavailable = page.get_by_role("alert").filter(has_text="This exact task is unavailable or was deleted.")
        summary = page.get_by_role("heading", name=title, exact=True)
        properties = page.get_by_role("region", name="Edit task properties", exact=True)
        description = properties.get_by_role("textbox", name="Description", exact=True)
        expect(summary).to_be_visible(timeout=5000)
        assert reads == catalog and parse_qs(urlsplit(page.url).query)["task"] == [task_id]
        expect(page.get_by_role("heading", name="Own session history", exact=True)).to_be_visible()
        expect(page.get_by_role("heading", name="Task post-mortem", exact=True)).to_be_visible()
        # Also cover a compressed exact read: an edit may only send the original strong token.
        weaken_exact = True
        page.reload()
        expect(description).to_have_value("Before")
        assert urlsplit(exact).path in reads
        description.fill("Saved with a strong precondition")
        with page.expect_response(lambda res: res.url == exact and res.request.method == "PUT") as saved:
            properties.get_by_role("button", name="Save task changes", exact=True).click()
        assert saved.value.status == 200 and saved.value.request.headers["if-match"] == revision
        assert page.request.get(exact).json()["description"] == "Saved with a strong precondition"

        diverge = True
        page.reload()
        expect(unavailable).to_be_visible()
        expect(properties).to_have_count(0)
        diverge = False
        missing_id = uuid4()
        with page.expect_response(lambda res: res.url == f"{origin}/api/tasks/{missing_id}") as missing:
            page.goto(f"{origin}/task-detail-preview?task={missing_id}")
        assert missing.value.status == 404
        expect(unavailable).to_be_visible()
        expect(properties).to_have_count(0)


@pytest.mark.parametrize(
    "etag",
    ['"not-a-workspace-digest"', '"' + "a" * 63 + '"', 'W/"not-a-workspace-digest"', None],
    ids=["opaque-strong", "truncated-digest", "opaque-weak", "absent"],
)
def test_exact_task_details_reject_unrecognized_revision_metadata(
    full_preview_stage, full_preview_runtime, tmp_path, etag
):
    expect = pytest.importorskip("playwright.sync_api").expect
    with hosted_task_browser(full_preview_runtime, tmp_path, preview_stage=full_preview_stage) as (
        page,
        origin,
        _restart,
    ):
        title = f"Synthetic revision metadata {uuid4().hex[:8]}"
        created = page.request.post(origin + "/api/tasks", data={"title": title}, headers={"Origin": origin})
        assert created.status == 201
        task_id = created.json()["id"]
        task_path = f"/api/tasks/{task_id}"
        reads = {task_path, "/api/tasks", "/api/tasks/statuses"}
        writes = []
        page.on(
            "request", lambda req: writes.append(req.method) if req.method not in {"GET", "HEAD", "OPTIONS"} else None
        )

        def replace_revision(route):
            if route.request.method != "GET":
                route.fallback()
                return
            response = route.fetch()
            assert response.status == 200
            headers = response.headers
            del headers["etag"]
            if etag is not None:
                headers["etag"] = etag
            route.fulfill(response=response, headers=headers)

        # All three successful reads can carry the same invalid revision. Agreement alone is insufficient.
        page.route(lambda url: urlsplit(url).path in reads, replace_revision)
        page.goto(f"{origin}/task-detail-preview?task={task_id}")
        unavailable = page.get_by_role("alert").filter(has_text="This exact task is unavailable or was deleted.")
        expect(unavailable).to_be_visible(timeout=5000)
        expect(page.get_by_role("region", name="Edit task properties", exact=True)).to_have_count(0)
        expect(page.get_by_role("button", name="Save task changes", exact=True)).to_have_count(0)
        assert not writes
