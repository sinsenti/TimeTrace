"""Retained inactivity gaps at the agreed HTTP/import and built React seams (#160)."""

import json
from copy import deepcopy

import pytest
from fastapi.testclient import TestClient
from test_hosted_rehearsal_155 import read_only_runtime, sqlite_source
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.hosted_rehearsal import import_snapshot, snapshot_sqlite
from timetrace.hosted import create_hosted_app

TIMER_ID = "00000000-0000-7000-8000-000000000160"
GAP_ID = "00000000-0000-7000-8000-000000000161"
OTHER_ID = "00000000-0000-7000-8000-000000000162"


def retained_state():
    """Offline synthetic file-era fixture, not a hosted activity observation."""
    timer = {
        "id": TIMER_ID,
        "revision": 3,
        "state": "frozen",
        "task_id": None,
        "task_title": None,
        "scheduled_session_id": None,
        "tags": "#synthetic",
        "notes": "Retained entry",
        "mode": "flowtime",
        "target_minutes": None,
        "pause_when_idle": True,
        "running_start": None,
        "running_segment_id": None,
        "segments": [],
        "idle_gaps": [
            {
                "id": GAP_ID,
                "onset": "2025-01-01T10:00:00+00:00",
                "return_at": "2025-01-01T10:10:00+00:00",
                "decision": None,
                "boundary_source": "observed_idle",
                "task_id": None,
                "scheduled_session_id": None,
                "tags": "#synthetic",
                "notes": "Retained gap note",
            }
        ],
    }
    other = {
        **deepcopy(timer),
        "id": OTHER_ID,
        "revision": 1,
        "state": "running",
        "idle_gaps": [],
        "running_start": "2025-01-01T10:00:00+00:00",
        "running_segment_id": "00000000-0000-7000-8000-000000000163",
    }
    return {
        "version": 2,
        "revision": 7,
        "timers": {TIMER_ID: timer, OTHER_ID: other},
        "pending_operation": None,
        "idle_detection_enabled": False,
    }


def work_count(app):
    response = app.post(
        "/analytics/query",
        json={
            "query": {
                "source": "recorded_work",
                "measure": "elapsed_recorded_time",
                "date_range": {"preset": "custom", "start_date": "2025-01-01", "end_date": "2025-01-02"},
            }
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["meta"]["cohort_count"]


@pytest.fixture
def imported_gap(pg_engine, tmp_path):
    source, timer = sqlite_source(tmp_path)
    timer.write_text(json.dumps(retained_state()))
    before = source.read_bytes(), timer.read_bytes()
    snapshot = snapshot_sqlite(source, timer, tmp_path / "snapshot", stopped_synthetic=True)
    migrate_hosted(pg_engine.url)
    report = import_snapshot(
        snapshot,
        pg_engine.url,
        preferences={
            "appearance": "light",
            "lightTheme": "refined",
            "theme": "midnight",
            "defaultView": "auto",
            "firstDayOfWeek": 1,
            "slotDuration": "auto",
            "calendarDensity": 88,
            "autoScrollNow": False,
            "reportingTimezone": "UTC",
        },
        stopped_synthetic=True,
    )
    assert report["imported"]["session"]["count"] == 0
    assert (source.read_bytes(), timer.read_bytes()) == before
    with read_only_runtime(pg_engine) as runtime:
        schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"GRANT INSERT, UPDATE ON {schema}.mutation_operation TO {runtime.username}")
            conn.exec_driver_sql(f"GRANT UPDATE ON {schema}.hosted_timer_state TO {runtime.username}")
            conn.exec_driver_sql(f"GRANT INSERT ON {schema}.session TO {runtime.username}")
        yield runtime


@pytest.mark.parametrize("decision,expected_seconds", [("claim", 600), ("discard", 0)])
def test_imported_gap_resolves_exactly_once_and_recovers(imported_gap, decision, expected_seconds):
    path = f"/timers/{TIMER_ID}/resolve"
    payload = {"operation_id": "retained-gap", "expected_revision": 3, "gap_id": GAP_ID, "decision": decision}
    with TestClient(create_hosted_app(imported_gap, workspace_ui=True)) as app:
        other = app.get(f"/timers/{OTHER_ID}").json()
        before = app.get(f"/timers/{TIMER_ID}").json()
        assert before["idle_gaps"] == retained_state()["timers"][TIMER_ID]["idle_gaps"]
        response = app.post(path, json=payload)
        assert response.status_code == 200, response.text
        saved = response.json()
        assert saved["timer"]["state"] == "paused"
        assert saved["timer"]["revision"] == 4
        assert saved["timer"]["idle_gaps"][0]["decision"] == decision
        assert app.get(f"/timers/{TIMER_ID}").json()["elapsed_seconds"] == expected_seconds
        assert work_count(app) == 0  # Claim buffers work; it does not stop or resume.
    with TestClient(create_hosted_app(imported_gap, workspace_ui=True)) as app:
        assert app.get("/operations/retained-gap").json()["result"] == saved
        assert app.post(path, json=payload).json() == saved
        changed = app.post(path, json={**payload, "decision": "discard" if decision == "claim" else "claim"})
        assert changed.status_code == 409
        assert changed.json()["code"] == "operation_payload_mismatch"
        assert app.get(f"/timers/{OTHER_ID}").json()["running_start"] == other["running_start"]
        stopped = app.post(f"/timers/{TIMER_ID}/stop", json={"operation_id": "stop", "expected_revision": 4})
        assert stopped.status_code == 200, stopped.text
        assert work_count(app) == (1 if expected_seconds else 0)
        assert (
            app.post(f"/timers/{TIMER_ID}/stop", json={"operation_id": "stop", "expected_revision": 4}).json()
            == stopped.json()
        )
        rows = [app.get(f"/recorded-work/{identity}").json() for identity in stopped.json()["recorded_work_ids"]]
        assert sum(row["duration_seconds"] for row in rows) == expected_seconds
        if rows:
            assert rows[0]["start_time"] == "2025-01-01T10:00:00Z"
            assert rows[0]["end_time"] == "2025-01-01T10:10:00Z"
            assert rows[0]["notes"] == "Retained gap note"
            assert rows[0]["scheduled_session_id"] is None


def test_retained_gap_refuses_missing_identity_stale_and_repeated_decisions(imported_gap):
    path = f"/timers/{TIMER_ID}/resolve"
    payload = {"operation_id": "invalid", "expected_revision": 3, "gap_id": GAP_ID, "decision": "claim"}
    with TestClient(create_hosted_app(imported_gap, workspace_ui=True)) as app:
        before = app.get(f"/timers/{TIMER_ID}").json()
        for fields, status, code in [
            ({"expected_revision": None}, 400, None),
            ({"expected_revision": 2}, 409, "revision_stale"),
            ({"gap_id": None}, 400, None),
            ({"gap_id": "another-gap"}, 404, None),
            ({"decision": "resume"}, 400, None),
        ]:
            rejected = app.post(path, json={**payload, **fields})
            assert rejected.status_code == status, rejected.text
            if code:
                assert rejected.json()["code"] == code
            assert app.get("/operations/invalid").status_code == 404
            assert app.get(f"/timers/{TIMER_ID}").json() == before
        accepted = app.post(path, json=payload)
        assert accepted.status_code == 200, accepted.text
        stale = app.post(path, json={**payload, "operation_id": "stale"})
        assert stale.status_code == 409 and stale.json()["code"] == "revision_stale"
        duplicate = app.post(path, json={**payload, "operation_id": "duplicate", "expected_revision": 4})
        assert duplicate.status_code == 409 and duplicate.json()["code"] == "idle_gap_unresolved"
        assert app.get("/operations/duplicate").status_code == 404
        assert app.get(f"/timers/{TIMER_ID}").json()["elapsed_seconds"] == 600
        # No gap can be manufactured on an unrelated active timer.
        absent = app.post(
            f"/timers/{OTHER_ID}/resolve", json={**payload, "operation_id": "absent", "expected_revision": 1}
        )
        assert absent.status_code == 404
        assert app.get(f"/timers/{OTHER_ID}").json()["revision"] == 1
        assert work_count(app) == 0


@pytest.mark.parametrize("decision", ["claim", "discard"])
def test_lost_gap_response_recovers_receipt_after_app_replacement(imported_gap, decision):
    path = f"/timers/{TIMER_ID}/resolve"
    payload = {"operation_id": "lost-gap", "expected_revision": 3, "gap_id": GAP_ID, "decision": decision}
    hosted = create_hosted_app(imported_gap, workspace_ui=True)

    async def lose_response(scope, receive, send):
        async def send_or_drop(message):
            if message["type"] == "http.response.start" and scope["path"] == path and message["status"] == 200:
                raise ConnectionError("Synthetic lost gap acknowledgment")
            await send(message)

        await hosted(scope, receive, send_or_drop)

    with TestClient(lose_response) as app, pytest.raises(ConnectionError, match="Synthetic lost"):
        app.post(path, json=payload)
    with TestClient(create_hosted_app(imported_gap, workspace_ui=True)) as replacement:
        receipt = replacement.get("/operations/lost-gap").json()
        assert receipt["status"] == "finalized"
        assert replacement.post(path, json=payload).json() == receipt["result"]
        current = replacement.get(f"/timers/{TIMER_ID}").json()
        assert current["revision"] == 4
        assert len(current["segments"]) == (1 if decision == "claim" else 0)
        assert current["state"] == "paused"
        assert work_count(replacement) == 0


def test_failed_gap_commit_rolls_back_state_and_receipt(imported_gap, pg_engine):
    with TestClient(create_hosted_app(imported_gap, workspace_ui=True)) as app:
        path = f"/timers/{TIMER_ID}"
        before = app.get(path).json()
        with pg_engine.begin() as conn:
            conn.exec_driver_sql("CREATE TABLE receipt_allowlist (id varchar PRIMARY KEY)")
            conn.exec_driver_sql(
                "ALTER TABLE mutation_operation ADD CONSTRAINT refuse_gap FOREIGN KEY (id) "
                "REFERENCES receipt_allowlist (id) DEFERRABLE INITIALLY DEFERRED"
            )
        payload = {"operation_id": "retry-gap", "expected_revision": 3, "gap_id": GAP_ID, "decision": "claim"}
        failure = app.post(path + "/resolve", json=payload)
        assert failure.status_code == 409 and failure.json()["code"] == "reconciliation_required"
        assert app.get(path).json() == before
        assert app.get("/operations/retry-gap").status_code == 404
        with pg_engine.begin() as conn:
            conn.exec_driver_sql("ALTER TABLE mutation_operation DROP CONSTRAINT refuse_gap")
        retry = app.post(path + "/resolve", json=payload)
        assert retry.status_code == 200, retry.text
        assert retry.json()["timer"]["revision"] == 4
        assert work_count(app) == 0


@pytest.mark.parametrize("retained", ["file_intent", "unfinished_receipt"])
def test_gap_resolution_preserves_file_era_recovery_guard(imported_gap, pg_engine, retained):
    from sqlmodel import Session, text
    from test_hosted_focus_receipt_safety_150 import stored_snapshot

    from timetrace.db.models import MutationOperation

    with TestClient(create_hosted_app(imported_gap, workspace_ui=True)) as app:
        with Session(pg_engine) as db:
            state = db.execute(text("SELECT state FROM hosted_timer_state WHERE id=1")).scalar_one()
            # The retained malformed receipt must never be treated as replay authority.
            receipt = MutationOperation(
                id="retained-file-operation",
                payload_hash="0" * 64,
                before_revision=6,
                after_revision=7,
                cutoff="2025-01-01T10:10:00+00:00",
                after_state_json="not-json",
                result_json="{}",
                file_finalized=False,
            )
            if retained == "file_intent":
                state["pending_operation"] = receipt.model_dump(exclude={"file_finalized"})
                db.execute(
                    text("UPDATE hosted_timer_state SET state=CAST(:state AS jsonb) WHERE id=1"),
                    {"state": json.dumps(state)},
                )
            else:
                db.add(receipt)
            db.commit()
        before = stored_snapshot(pg_engine)
        response = app.post(
            f"/timers/{TIMER_ID}/resolve",
            json={"operation_id": "unsafe-gap", "expected_revision": 3, "gap_id": GAP_ID, "decision": "claim"},
        )
        assert response.status_code == 409 and response.json()["code"] == "reconciliation_required"
        assert app.get("/operations/unsafe-gap").status_code == (409 if retained == "file_intent" else 404)
        assert stored_snapshot(pg_engine) == before


@pytest.mark.parametrize("decision,expected_seconds", [("claim", 600), ("discard", 0)])
def test_sqlite_retained_gap_still_resolves_without_resuming(client, monkeypatch, tmp_path, decision, expected_seconds):
    path = tmp_path / "retained.json"
    path.write_text(json.dumps(retained_state()))
    monkeypatch.setenv("TIMETRACE_TIMER_STATE_FILE", str(path))
    payload = {"operation_id": "sqlite-gap", "expected_revision": 3, "gap_id": GAP_ID, "decision": decision}
    response = client.post(f"/timers/{TIMER_ID}/resolve", json=payload)
    assert response.status_code == 200, response.text
    assert client.post(f"/timers/{TIMER_ID}/resolve", json=payload).json() == response.json()
    current = client.get(f"/timers/{TIMER_ID}").json()
    assert current["state"] == "paused" and current["revision"] == 4
    assert current["elapsed_seconds"] == expected_seconds
    assert client.get(f"/timers/{OTHER_ID}").json()["revision"] == 1
    assert work_count(client) == 0


@pytest.mark.parametrize("decision,expected_seconds", [("claim", 600), ("discard", 0)])
@pytest.mark.parametrize(
    "page_path,width", [("/tasks-preview", 1440), ("/agenda-preview", 1440), ("/agenda-preview", 390)]
)
def test_built_idle_review_resolves_import_after_process_replacement(
    imported_gap, tmp_path, decision, expected_seconds, page_path, width
):
    from hosted_task_browser_support import hosted_task_browser

    with hosted_task_browser(imported_gap, tmp_path, width=width) as (page, origin, restart):
        writes, errors, failures = [], [], []
        page.on(
            "request",
            lambda request: (
                writes.append((request.url, request.post_data_json)) if request.method not in {"GET", "HEAD"} else None
            ),
        )
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "response",
            lambda response: failures.append((response.status, response.url)) if response.status >= 400 else None,
        )
        page.goto(origin + page_path)
        page.get_by_role("heading", name="Review idle gaps", exact=True).wait_for(timeout=5000)
        times = page.locator(".idle-review time")
        assert times.count() == 2
        assert [times.nth(i).get_attribute("datetime") for i in range(2)] == [
            "2025-01-01T10:00:00+00:00",
            "2025-01-01T10:10:00+00:00",
        ]
        assert writes == []
        page.goto("about:blank")  # Browser absence is not evidence of owner inactivity.
        restart()
        page.goto(origin + page_path)
        page.get_by_role("heading", name="Review idle gaps", exact=True).wait_for(timeout=5000)
        select = page.get_by_label("Decision for gap " + GAP_ID[-8:], exact=True)
        select.select_option(decision)
        with page.expect_response(
            lambda response: (
                response.request.method == "POST" and response.url == origin + f"/timers/{TIMER_ID}/resolve"
            )
        ) as response:
            page.get_by_role("button", name="Apply selected decisions", exact=True).click()
        assert response.value.status == 200
        saved = response.value.json()
        page.get_by_text("1 selected gap decision(s) acknowledged; 0 not applied.", exact=True).wait_for()
        assert saved["timer"]["id"] == TIMER_ID
        assert saved["timer"]["state"] == "paused" and saved["timer"]["revision"] == 4
        resolve_writes = [(url, body) for url, body in writes if url.endswith("/resolve")]
        assert len(writes) == len(resolve_writes) == 1
        payload = resolve_writes[0][1]
        assert payload["expected_revision"] == 3 and payload["gap_id"] == GAP_ID and payload["decision"] == decision
        for name in ("Discard timer", "Adjust time", "Add 5 minutes", "Remove 5 minutes"):
            assert page.get_by_role("button", name=name, exact=True).count() == 0
        assert page.get_by_label("Idle preference for selected timer", exact=True).count() == 0
        page.wait_for_function("sessionStorage.getItem('timetrace_timer_v2_operation') === null")
        page.goto("about:blank")
        restart()
        page.goto(origin + page_path)
        if page_path == "/tasks-preview":
            page.locator(".calendar-timer-panel > summary").click()
        page.get_by_role("heading", name="Active timers", exact=True).wait_for()
        current = page.request.get(origin + f"/timers/{TIMER_ID}").json()
        assert current["idle_gaps"][0]["decision"] == decision
        assert current["elapsed_seconds"] == expected_seconds
        assert current["state"] == "paused" and current["revision"] == 4
        other = page.request.get(origin + f"/timers/{OTHER_ID}").json()
        assert other["state"] == "running" and other["revision"] == 1 and other["idle_gaps"] == []
        receipt = page.request.get(origin + "/operations/" + payload["operation_id"]).json()
        assert receipt["status"] == "finalized" and receipt["result"] == saved
        assert page.get_by_role("heading", name="Review idle gaps", exact=True).count() == 0
        assert len(writes) == 1
        assert failures == [] and errors == []


@pytest.mark.parametrize("same_operation", [False, True])
def test_concurrent_gap_resolutions_accept_one_exact_transition(imported_gap, same_operation):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    gate = Barrier(2, timeout=10)
    path = f"/timers/{TIMER_ID}/resolve"

    def compete(index):
        payload = {
            "operation_id": "same" if same_operation else f"choice-{index}",
            "expected_revision": 3,
            "gap_id": GAP_ID,
            "decision": "claim" if same_operation or index == 0 else "discard",
        }
        with TestClient(create_hosted_app(imported_gap, workspace_ui=True)) as app:
            gate.wait()
            response = app.post(path, json=payload)
            return response.status_code, response.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(compete, range(2)))
    assert sorted(status for status, _ in responses) == ([200, 200] if same_operation else [200, 409])
    if same_operation:
        assert responses[0][1] == responses[1][1]
    else:
        assert next(body for status, body in responses if status == 409)["code"] == "revision_stale"
    with TestClient(create_hosted_app(imported_gap, workspace_ui=True)) as app:
        timer = app.get(f"/timers/{TIMER_ID}").json()
        assert timer["state"] == "paused" and timer["revision"] == 4
        assert len(timer["segments"]) == (1 if timer["idle_gaps"][0]["decision"] == "claim" else 0)
        assert app.get(f"/timers/{OTHER_ID}").json()["revision"] == 1
        assert work_count(app) == 0


@pytest.mark.parametrize(
    "boundary,returned,code",
    [
        ("legacy_uncertain", "2025-01-01T10:10:00+00:00", "idle_boundary_uncertain"),
        ("observed_idle", None, "idle_gap_unresolved"),
    ],
)
def test_retained_uncertain_or_unreturned_gap_is_not_claimed(imported_gap, pg_engine, boundary, returned, code):
    from sqlmodel import text

    with pg_engine.begin() as conn:
        state = conn.execute(text("SELECT state FROM hosted_timer_state WHERE id=1")).scalar_one()
        gap = state["timers"][TIMER_ID]["idle_gaps"][0]
        gap.update(boundary_source=boundary, return_at=returned)
        conn.execute(
            text("UPDATE hosted_timer_state SET state=CAST(:state AS jsonb) WHERE id=1"), {"state": json.dumps(state)}
        )
    with TestClient(create_hosted_app(imported_gap, workspace_ui=True)) as app:
        before = app.get(f"/timers/{TIMER_ID}").json()
        response = app.post(
            f"/timers/{TIMER_ID}/resolve",
            json={"operation_id": "uncertain", "expected_revision": 3, "gap_id": GAP_ID, "decision": "claim"},
        )
        assert response.status_code == 409 and response.json()["code"] == code
        assert app.get(f"/timers/{TIMER_ID}").json() == before
        assert app.get("/operations/uncertain").status_code == 404
        assert work_count(app) == 0


@pytest.mark.parametrize("decision,expected_seconds", [("claim", 600), ("discard", 0)])
@pytest.mark.parametrize("loss", ["request", "response"])
def test_built_gap_recovery_reuses_exact_saved_operation(imported_gap, tmp_path, decision, expected_seconds, loss):
    import httpx
    from hosted_task_browser_support import hosted_task_browser

    with hosted_task_browser(imported_gap, tmp_path) as (page, origin, restart):
        path = f"/timers/{TIMER_ID}/resolve"
        target = origin + path
        writes, errors, failures, lost = [], [], [], []
        page.on(
            "request",
            lambda request: (
                writes.append((request.url, request.post_data_json)) if request.method not in {"GET", "HEAD"} else None
            ),
        )
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "response",
            lambda response: failures.append((response.status, response.url)) if response.status >= 400 else None,
        )

        def lose_once(route):
            assert route.request.method == "POST"
            assert not lost
            # Only the transport boundary is failed: either never forward the request,
            # or let real PostgreSQL commit before dropping its HTTP acknowledgment.
            lost.append(route.request.post_data_json)
            if loss == "response":
                committed = route.fetch()
                assert committed.status == 200, committed.text()
            route.abort("failed")

        page.route(target, lose_once)
        page.goto(origin + "/tasks-preview")
        page.get_by_role("heading", name="Review idle gaps", exact=True).wait_for(timeout=5000)
        page.get_by_label("Decision for gap " + GAP_ID[-8:], exact=True).select_option(decision)
        page.get_by_role("button", name="Apply selected decisions", exact=True).click()
        page.get_by_text("0 selected gap decision(s) acknowledged; 1 not applied.", exact=True).wait_for()
        page.unroute(target, lose_once)
        assert len(writes) == len(lost) == 1
        original = lost[0]
        assert writes == [(target, original)]
        assert original["expected_revision"] == 3
        assert original["gap_id"] == GAP_ID and original["decision"] == decision
        journal = page.evaluate("JSON.parse(sessionStorage.getItem('timetrace_timer_v2_operation'))")
        assert journal == {"url": path, "payload": original, "outcome": "uncertain"}
        operation_url = origin + "/operations/" + original["operation_id"]
        if loss == "request":
            # Confirm not-found through the actual recovery button, not a fake receipt.
            with page.expect_response(operation_url) as lookup:
                page.get_by_role("button", name="Check saved operation", exact=True).click()
            assert lookup.value.status == 404
            current = page.request.get(origin + f"/timers/{TIMER_ID}").json()
            assert current["revision"] == 3 and current["idle_gaps"][0]["decision"] is None
            assert current["segments"] == []
        else:
            # Inspect without settling the browser journal; reload must perform GET recovery.
            receipt = page.request.get(operation_url)
            assert receipt.status == 200 and receipt.json()["status"] == "finalized"
        assert page.evaluate("JSON.parse(sessionStorage.getItem('timetrace_timer_v2_operation'))") == journal
        page.goto("about:blank")
        restart()
        with page.expect_response(operation_url) as recovery:
            page.goto(origin + "/tasks-preview")
        assert recovery.value.status == (404 if loss == "request" else 200)
        page.get_by_role("heading", name="Active timers", exact=True).wait_for()
        assert writes == [(target, original)]  # Replacement/reload never retries a POST.
        if loss == "request":
            assert page.evaluate("JSON.parse(sessionStorage.getItem('timetrace_timer_v2_operation'))") == journal
            retry = page.get_by_role("button", name="Retry same operation", exact=True)
            retry.wait_for(state="visible", timeout=5000)
            with page.expect_response(
                lambda response: response.request.method == "POST" and response.url == target
            ) as saved:
                retry.click()
            assert saved.value.status == 200
            assert writes == [(target, original), (target, original)]
            expected_result = saved.value.json()
        else:
            expected_result = recovery.value.json()["result"]
        page.wait_for_function("sessionStorage.getItem('timetrace_timer_v2_operation') === null")
        assert page.get_by_role("button", name="Retry same operation", exact=True).count() == 0
        with httpx.Client(base_url=origin) as api:
            current = api.get(f"/timers/{TIMER_ID}").json()
            assert current["state"] == "paused" and current["revision"] == 4
            assert current["elapsed_seconds"] == expected_seconds
            assert current["idle_gaps"][0]["decision"] == decision
            assert len(current["segments"]) == (1 if decision == "claim" else 0)
            receipt = api.get(operation_url).json()
            assert receipt["status"] == "finalized" and receipt["result"] == expected_result
            assert api.post(path, json=original).json() == expected_result
            stale = api.post(path, json={**original, "operation_id": "new-stale-gap"})
            assert stale.status_code == 409 and stale.json()["code"] == "revision_stale"
            assert api.get("/operations/new-stale-gap").status_code == 404
            assert work_count(api) == 0
            other = api.get(f"/timers/{OTHER_ID}").json()
            assert other["state"] == "running" and other["revision"] == 1 and other["idle_gaps"] == []
            stop_payload = {"operation_id": "recovered-stop", "expected_revision": 4}
            stopped = api.post(f"/timers/{TIMER_ID}/stop", json=stop_payload)
            assert stopped.status_code == 200, stopped.text
            assert api.post(f"/timers/{TIMER_ID}/stop", json=stop_payload).json() == stopped.json()
            assert work_count(api) == (1 if decision == "claim" else 0)
            rows = [api.get(f"/recorded-work/{identity}").json() for identity in stopped.json()["recorded_work_ids"]]
            assert sum(row["duration_seconds"] for row in rows) == expected_seconds
        assert all(status == 404 and url == operation_url for status, url in failures)
        assert errors == []
