"""Hosted timer controls through public API and the built, shared React workspace."""

import pytest
from fastapi.testclient import TestClient
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine
from test_postgres_spike import work_count

from timetrace.hosted import create_hosted_app


@pytest.fixture
def timer_runtime_url(pg_engine, task_runtime_url):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(f"GRANT INSERT, UPDATE ON {schema}.mutation_operation TO {task_runtime_url.username}")
        conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.hosted_timer_state TO {task_runtime_url.username}")
        conn.exec_driver_sql(f"GRANT INSERT ON {schema}.session TO {task_runtime_url.username}")
    return task_runtime_url


def test_task_timer_pause_resume_exact_readback_and_replacement(timer_runtime_url):
    with TestClient(create_hosted_app(timer_runtime_url, workspace_ui=True)) as app:
        task = app.post("/api/tasks", json={"title": "Coast survey"}).json()
        started = app.post("/timers", json={"operation_id": "start", "task_id": task["id"]})
        assert started.status_code == 200, started.text
        timer = started.json()["timer"]
        path = f"/timers/{timer['id']}"
        paused = app.post(path + "/pause", json={"operation_id": "pause", "expected_revision": 1})
        assert paused.status_code == 200, paused.text
        saved = paused.json()["timer"]
        assert saved["task_id"] == task["id"]
        assert saved["state"] == "paused"
        assert saved["revision"] == 2
        assert saved["running_start"] is None
        assert len(saved["segments"]) == 1
        segment = saved["segments"][0]
        assert segment["start_time"] == timer["running_start"]
        assert segment["task_id"] == task["id"]
        assert app.get("/operations/pause").json()["result"] == paused.json()
        assert app.post(path + "/pause", json={"operation_id": "pause", "expected_revision": 1}).json() == paused.json()
        selected = app.post("/timers", json={"operation_id": "select", "task_id": task["id"]}).json()
        assert selected["selected_existing"] is True
        assert selected["timer"] == saved  # Start selects; it never resumes a paused timer.
    with TestClient(create_hosted_app(timer_runtime_url, workspace_ui=True)) as replacement:
        read = replacement.get(path).json()
        assert {key: read[key] for key in saved if key != "focus"} == {
            key: value for key, value in saved.items() if key != "focus"
        }  # Focus display adds computed countdown fields; durable timer context stays exact.
        stale = replacement.post(path + "/resume", json={"operation_id": "stale", "expected_revision": 1})
        assert stale.status_code == 409
        assert stale.json()["code"] == "revision_stale"
        assert replacement.get("/operations/stale").status_code == 404
        resumed = replacement.post(path + "/resume", json={"operation_id": "resume", "expected_revision": 2})
        assert resumed.status_code == 200, resumed.text
        running = resumed.json()["timer"]
        assert (running["id"], running["task_id"], running["state"], running["revision"]) == (
            timer["id"],
            task["id"],
            "running",
            3,
        )
        assert running["segments"] == [segment]
        assert running["running_start"] >= segment["end_time"]
        assert running["running_segment_id"] != timer["running_segment_id"]
        assert replacement.get("/operations/resume").json()["result"] == resumed.json()
        for action in ("pause", "resume"):
            rejected = replacement.post(path + "/" + action, json={"operation_id": "missing-revision"})
            assert rejected.status_code == 400
        assert replacement.get(path).json()["revision"] == 3
        # No completed work is manufactured by pause, selection, resume or stale writes.
        assert work_count(replacement) == 0


def test_two_built_clients_select_pause_resume_and_restart(timer_runtime_url, tmp_path):
    import os
    import re
    import socket
    import subprocess
    import sys
    import time

    import httpx

    if os.getenv("TIMETRACE_TIMER_BROWSER") != "1":
        pytest.skip("opt in with TIMETRACE_TIMER_BROWSER=1")
    playwright = pytest.importorskip("playwright.sync_api")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_HOSTED_DATABASE_URL": timer_runtime_url.render_as_string(hide_password=False),
        "TIMETRACE_DB_FILE": str(tmp_path / "unused.sqlite"),
        "TIMETRACE_TIMER_STATE_FILE": str(tmp_path / "unused-timer.json"),
        "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
        "LANGSMITH_TRACING": "false",
    }
    script = (
        "import uvicorn; from timetrace.hosted import create_hosted_app; "
        f"uvicorn.run(create_hosted_app(workspace_ui=True), host='127.0.0.1', port={port})"
    )
    processes = []
    log = (tmp_path / "server.log").open("w")

    def launch():
        process = subprocess.Popen([sys.executable, "-P", "-c", script], env=env, stdout=log, stderr=log)
        processes.append(process)
        for _ in range(150):
            assert process.poll() is None, (tmp_path / "server.log").read_text()
            try:
                if httpx.get(origin + "/health").status_code == 200:
                    return process
            except httpx.ConnectError:
                pass
            time.sleep(0.1)
        pytest.fail("scratch process failed to become ready")

    try:
        first = launch()
        with playwright.sync_playwright() as pw:
            browser = pw.chromium.launch(
                executable_path=os.getenv("TIMETRACE_TEST_CHROME", "/opt/google/chrome/chrome")
            )
            contexts = [browser.new_context(timezone_id="UTC") for _ in range(2)]
            pages = [context.new_page() for context in contexts]
            errors, failures, writes = [], [], []
            for page in pages:
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.on(
                    "response",
                    lambda response: (
                        failures.append((response.status, response.url)) if response.status >= 400 else None
                    ),
                )
                page.on(
                    "request",
                    lambda request: (
                        writes.append((request.method, request.url, request.post_data_json))
                        if request.method not in {"GET", "HEAD"}
                        else None
                    ),
                )

                def local_only(route):
                    assert route.request.url.startswith(origin + "/"), "Unexpected off-origin browser request"
                    route.continue_()

                page.route("**/*", local_only)
                page.goto(origin + "/tasks-preview")
            a, b = pages
            # Seed through the real UI, then search similar titles and verify their full task identities.
            tasks = []
            for title in ("Coast survey", "Coast survey detail"):
                a.get_by_role("button", name="Create task", exact=True).click()
                a.get_by_label("Task title", exact=True).fill(title)
                with a.expect_response(
                    lambda r: r.request.method == "POST" and r.url == origin + "/api/tasks"
                ) as result:
                    a.get_by_role("button", name="Save task", exact=True).click()
                assert result.value.status == 201
                tasks.append(result.value.json())
            for page in pages:
                page.locator(".calendar-timer-panel > summary").click()
                page.get_by_role("heading", name="Active timers", exact=True).wait_for(timeout=5000)

            def start(page, title):
                page.get_by_label("Search by task title", exact=True).fill(title)
                with page.expect_response(
                    lambda r: r.request.method == "POST" and r.url == origin + "/timers"
                ) as result:
                    page.get_by_role("button", name="Start timer for " + title, exact=True).click()
                assert result.value.status == 200
                return result.value.json()

            linked = start(a, "Coast survey")
            timer_id = linked["timer"]["id"]
            assert linked["timer"]["task_id"] == tasks[0]["id"]
            selected_a = a.get_by_role("group", name="Selected timer", exact=True)
            selected_b = b.get_by_role("group", name="Selected timer", exact=True)
            b.get_by_role("button", name=re.compile("^Select Coast survey ·")).wait_for(timeout=10000)
            selected_a.get_by_role("button", name="Pause", exact=True).click()
            selected_b.get_by_role("button", name="Resume", exact=True).wait_for(timeout=10000)
            paused = b.request.get(origin + f"/timers/{timer_id}").json()
            assert paused["state"] == "paused"
            assert paused["task_id"] == tasks[0]["id"]
            assert paused["segments"][0]["start_time"] == linked["timer"]["running_start"]
            selected_again = start(b, "Coast survey")
            assert selected_again["selected_existing"] is True
            assert selected_again["timer"]["id"] == timer_id
            assert selected_again["timer"]["state"] == "paused"
            selected_b.get_by_role("button", name="Resume", exact=True).click()
            selected_a.get_by_role("button", name="Pause", exact=True).wait_for(timeout=10000)
            second = start(a, "Coast survey detail")
            assert second["timer"]["task_id"] == tasks[1]["id"]
            assert second["timer"]["id"] != timer_id
            writes_before_selection = len(writes)
            a.get_by_role("button", name=re.compile("^Select Coast survey ·")).click()
            assert selected_a.get_by_text("Coast survey", exact=True).is_visible()
            assert selected_a.get_by_role("button", name="Pause", exact=True).is_visible()
            assert len(writes) == writes_before_selection
            # Switching selection is not a pause, resume, stop or reassignment.
            before_unassigned = len(writes)
            with a.expect_response(lambda r: r.request.method == "POST" and r.url == origin + "/timers") as result:
                a.get_by_role("button", name="Start unassigned", exact=True).click()
            unassigned = result.value.json()["timer"]
            assert unassigned["task_id"] is None
            assert len(writes) == before_unassigned + 1
            selected_a.get_by_role("button", name="Pause", exact=True).click()
            playwright.expect(selected_a.get_by_role("button", name="Resume", exact=True)).to_be_enabled()
            snapshot = a.request.get(origin + "/timers").json()["timers"]
            assert len(snapshot) == 3
            assert {t["task_id"] for t in snapshot} == {tasks[0]["id"], tasks[1]["id"], None}
            assert all(t["state"] == "running" for t in snapshot if t["task_id"])
            receipt_payloads = [body for method, url, body in writes if "/timers" in url and method == "POST"]
            receipts = {
                body["operation_id"]: a.request.get(origin + "/operations/" + body["operation_id"]).json()
                for body in receipt_payloads
            }
            assert len(receipt_payloads) == len(receipts) == 7
            assert all(r["status"] == "finalized" for r in receipts.values())
            with httpx.Client(base_url=origin) as api:
                assert work_count(api) == 0
            first.terminate()
            assert first.wait(timeout=15) == -15
            replacement = launch()
            assert replacement.pid != first.pid
            writes_before_reload = len(writes)
            for page in pages:
                page.reload()
                summary = page.locator(".calendar-timer-panel > summary")
                playwright.expect(summary).to_have_text("Timers (3)")
                summary.click()
                page.get_by_role("button", name=re.compile("^Select Unassigned ·")).wait_for(timeout=10000)
                recovered = page.request.get(origin + "/timers").json()["timers"]
                for expected in snapshot:
                    actual = next(t for t in recovered if t["id"] == expected["id"])
                    for field in (
                        "task_id",
                        "state",
                        "revision",
                        "running_start",
                        "running_segment_id",
                        "segments",
                        "idle_gaps",
                    ):
                        assert actual.get(field) == expected.get(field)
                for operation_id, receipt in receipts.items():
                    assert page.request.get(origin + "/operations/" + operation_id).json() == receipt
                selected_label = "Unassigned" if page is a else "Coast survey"
                assert (
                    page.get_by_role("button", name=re.compile("^Select " + selected_label + " ·")).get_attribute(
                        "aria-pressed"
                    )
                    == "true"
                )
                for unavailable in (
                    "Discard timer",
                    "Adjust time",
                    "Add 5 minutes",
                    "Remove 5 minutes",
                ):
                    assert page.get_by_role("button", name=unavailable, exact=True).count() == 0
                assert page.get_by_label("Idle preference for selected timer", exact=True).count() == 0
                assert page.get_by_text("Pause when idle", exact=True).count() == 0
                assert page.get_by_role("button", name="Assistant", exact=True).count() == 0
            assert len(writes) == writes_before_reload
            assert errors == []
            assert failures == []
            assert not (tmp_path / "unused.sqlite").exists()
            assert not (tmp_path / "unused-timer.json").exists()
            for context in contexts:
                context.close()
            browser.close()
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)
        log.close()


def test_concurrent_online_controls_keep_exact_task_and_unassigned_identities(timer_runtime_url):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    with TestClient(create_hosted_app(timer_runtime_url, workspace_ui=True)) as app:
        tasks = [app.post("/api/tasks", json={"title": "Same display title"}).json() for _ in range(2)]
    gate = Barrier(2, timeout=10)

    def compete(index, path, body):
        with TestClient(create_hosted_app(timer_runtime_url)) as client:
            gate.wait()
            response = client.post(path, json={**body, "operation_id": f"{body['operation_id']}-{index}"})
            return response.status_code, response.json()

    def pair(path, body):
        with ThreadPoolExecutor(max_workers=2) as pool:
            return list(pool.map(lambda i: compete(i, path, body), range(2)))

    same = pair("/timers", {"operation_id": "same-task", "task_id": tasks[0]["id"]})
    assert [code for code, _ in same] == [200, 200]
    assert {result["selected_existing"] for _, result in same} == {True, False}
    assert len({result["timer"]["id"] for _, result in same}) == 1
    timer_id = same[0][1]["timer"]["id"]
    taskless = pair("/timers", {"operation_id": "unassigned"})
    assert [code for code, _ in taskless] == [200, 200]
    assert len({result["timer"]["id"] for _, result in taskless}) == 2
    paused = pair(f"/timers/{timer_id}/pause", {"operation_id": "pause", "expected_revision": 1})
    assert sorted(code for code, _ in paused) == [200, 409]
    assert next(result for code, result in paused if code == 409)["code"] == "revision_stale"
    with TestClient(create_hosted_app(timer_runtime_url)) as app:
        second = app.post("/timers", json={"operation_id": "other-task", "task_id": tasks[1]["id"]}).json()
        assert second["timer"]["id"] != timer_id
        timers = app.get("/timers").json()["timers"]
        assert len(timers) == 4
        assert sum(t["task_id"] is None for t in timers) == 2
        assert [(t["state"], t["revision"]) for t in timers if t["id"] == timer_id] == [("paused", 2)]
        for code, result in [*same, *taskless, *paused]:
            if code == 200:
                receipt = app.get("/operations/" + result["operation_id"]).json()
                assert receipt["status"] == "finalized"
                assert receipt["result"] == result
        assert work_count(app) == 0


def test_hosted_timer_unsupported_controls_stay_absent_and_plan_start_refuses(timer_runtime_url):
    with TestClient(create_hosted_app(timer_runtime_url, workspace_ui=True)) as app:
        task = app.post("/api/tasks", json={"title": "Unlinked only"}).json()
        rejected = app.post(
            "/timers", json={"operation_id": "plan-start", "task_id": task["id"], "scheduled_session_id": "unavailable"}
        )
        assert rejected.status_code == 400
        assert app.get("/timers").json()["timers"] == []
        assert app.get("/operations/plan-start").status_code == 404
        assert app.post("/timers", json={"operation_id": "missing", "task_id": "missing"}).status_code == 404
        for path in (
            "/timers/id/note",
            "/timers/id/discard",
            "/timers/id/idle_preference",
            "/timers/id/correction",
            "/idle/toggle",
        ):
            assert app.post(path, json={"operation_id": "unsupported", "expected_revision": 1}).status_code == 404
        assert (
            app.post(
                "/timers/id/resolve",
                json={
                    "operation_id": "missing-gap",
                    "expected_revision": 1,
                    "gap_id": "missing",
                    "decision": "discard",
                },
            ).status_code
            == 404
        )
        launcher = app.get("/api/tasks/launcher")
        assert launcher.status_code == 200, launcher.text
        assert [(row["id"], row["title"]) for row in launcher.json()["suggestions"]] == [(task["id"], "Unlinked only")]
        assert app.get("/timers").json()["timers"] == []
        assert work_count(app) == 0
        assert app.get("/agenda-preview").status_code == 200
    with TestClient(create_hosted_app(timer_runtime_url)) as default:
        assert default.get("/api/tasks/launcher").status_code == 404


@pytest.mark.parametrize("action", ["pause", "resume"])
def test_lost_timer_transition_response_recovers_exact_receipt_without_duplicate_segments(timer_runtime_url, action):
    with TestClient(create_hosted_app(timer_runtime_url, workspace_ui=True)) as app:
        started = app.post("/timers", json={"operation_id": "start"}).json()["timer"]
        timer_id = started["id"]
        revision = 1
        if action == "resume":
            app.post(f"/timers/{timer_id}/pause", json={"operation_id": "prepare", "expected_revision": revision})
            revision += 1
    payload = {"operation_id": "lost", "expected_revision": revision}
    target = f"/timers/{timer_id}/{action}"
    hosted = create_hosted_app(timer_runtime_url)

    async def lose_response(scope, receive, send):
        async def send_or_drop(message):
            if message["type"] == "http.response.start" and scope["path"] == target and message["status"] == 200:
                raise ConnectionError("Synthetic lost transition acknowledgment")
            await send(message)

        await hosted(scope, receive, send_or_drop)

    with TestClient(lose_response) as app, pytest.raises(ConnectionError, match="Synthetic lost"):
        app.post(target, json=payload)
    with TestClient(create_hosted_app(timer_runtime_url)) as replacement:
        receipt = replacement.get("/operations/lost").json()
        assert receipt["status"] == "finalized"
        retried = replacement.post(target, json=payload)
        assert retried.status_code == 200, retried.text
        assert retried.json() == receipt["result"]
        read = replacement.get(f"/timers/{timer_id}").json()
        assert read["revision"] == revision + 1
        assert read["state"] == ("paused" if action == "pause" else "running")
        assert len(read["segments"]) == 1
        assert read["segments"] == receipt["result"]["timer"]["segments"]
        changed = replacement.post(target, json={**payload, "expected_revision": revision + 1})
        assert changed.status_code == 409
        assert changed.json()["code"] == "operation_payload_mismatch"
        assert work_count(replacement) == 0


@pytest.mark.parametrize("action", ["pause", "resume"])
def test_failed_transition_commit_keeps_state_and_receipt_retryable(pg_engine, timer_runtime_url, action):
    with TestClient(create_hosted_app(timer_runtime_url)) as app:
        started = app.post("/timers", json={"operation_id": "start"}).json()["timer"]
        path = f"/timers/{started['id']}"
        if action == "resume":
            assert (
                app.post(path + "/pause", json={"operation_id": "prepare", "expected_revision": 1}).status_code == 200
            )
        before = app.get(path).json()
        with pg_engine.begin() as conn:
            conn.exec_driver_sql("CREATE TABLE receipt_allowlist (id varchar PRIMARY KEY)")
            conn.exec_driver_sql("INSERT INTO receipt_allowlist SELECT id FROM mutation_operation")
            conn.exec_driver_sql("""ALTER TABLE mutation_operation ADD CONSTRAINT refuse_transition
                FOREIGN KEY (id) REFERENCES receipt_allowlist (id) DEFERRABLE INITIALLY DEFERRED""")
        payload = {"operation_id": "retryable", "expected_revision": before["revision"]}
        failure = app.post(path + "/" + action, json=payload)
        assert failure.status_code == 409
        assert failure.json()["code"] == "reconciliation_required"
        assert app.get("/operations/retryable").status_code == 404
        after = app.get(path).json()
        for field in ("revision", "state", "running_start", "running_segment_id", "segments", "idle_gaps"):
            assert after.get(field) == before.get(field)
        with pg_engine.begin() as conn:
            conn.exec_driver_sql("ALTER TABLE mutation_operation DROP CONSTRAINT refuse_transition")
        retry = app.post(path + "/" + action, json=payload)
        assert retry.status_code == 200, retry.text
        assert retry.json()["timer"]["revision"] == before["revision"] + 1
        assert work_count(app) == 0


def test_select_only_timer_list_observes_coherent_committed_revisions(pg_engine, task_runtime_url):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    with TestClient(create_hosted_app(pg_engine.url)) as writer:
        timer = writer.post("/timers", json={"operation_id": "start"}).json()["timer"]
    gate = Barrier(2, timeout=10)

    def write():
        with TestClient(create_hosted_app(pg_engine.url)) as writer:
            gate.wait()
            for revision in range(1, 21):
                action = "pause" if revision % 2 else "resume"
                response = writer.post(
                    f"/timers/{timer['id']}/{action}",
                    json={"operation_id": f"transition-{revision}", "expected_revision": revision},
                )
                assert response.status_code == 200, response.text

    def read():
        with TestClient(create_hosted_app(task_runtime_url)) as reader:
            gate.wait()
            for _ in range(30):
                response = reader.get("/timers")
                assert response.status_code == 200, response.text
                snapshot = response.json()
                assert len(snapshot["timers"]) == 1
                row = snapshot["timers"][0]
                revision = snapshot["revision"]
                assert row["id"] == timer["id"]
                assert row["revision"] == revision
                assert row["state"] == ("paused" if revision % 2 == 0 else "running")
                assert len(row["segments"]) == revision // 2
                assert (row["running_start"] is None) == (row["state"] == "paused")

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(write), pool.submit(read)]
        for future in futures:
            future.result()
