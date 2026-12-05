"""Public Focus reads refuse imported file-era recovery on real PostgreSQL (#150).

Adversarial fixtures and exact preservation checks use the disposable storage boundary;
HTTP is the behavior seam. SQLite deliberately retains its file reconciliation contract.
"""

import json
from copy import deepcopy
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select, text
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import MutationOperation
from timetrace.hosted import create_hosted_app


def retained_automatic_break(state):
    after = deepcopy(state)
    timer = next(iter(after["timers"].values()))
    cutoff = datetime.fromisoformat(timer["running_start"]) + timedelta(minutes=25)
    timer["state"] = "paused"
    timer["running_start"] = None
    timer["revision"] += 1
    timer["focus"].update(
        phase="break", recording_anchor=None, break_deadline=(cutoff + timedelta(minutes=5)).isoformat()
    )
    timer["focus"]["settings"]["behavior"] = "automatic_break"
    timer["focus"]["period"]["behavior"] = "automatic_break"
    after["revision"] += 1
    return MutationOperation(
        id="retained-file-evaluation",
        payload_hash="0" * 64,
        before_revision=state["revision"],
        after_revision=after["revision"],
        cutoff=cutoff.isoformat(),
        after_state_json=json.dumps(after),
        result_json=json.dumps({"timer": timer}),
        file_finalized=False,
    )


def stored_snapshot(engine):
    with Session(engine) as db:
        state = db.execute(text("SELECT state FROM hosted_timer_state WHERE id=1")).scalar_one()
        receipts = [row.model_dump() for row in db.exec(select(MutationOperation).order_by(MutationOperation.id)).all()]
        return state, receipts


@pytest.mark.parametrize("path", ["/timer-focus/defaults", "/timer-notifications"])
@pytest.mark.parametrize("retained", ["automatic_break", "malformed_after_state", "file_intent"])
def test_passive_focus_reads_refuse_unsafe_import_without_replay(pg_engine, path, retained):
    migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        started = app.post("/timers", json={"operation_id": "start"})
        assert started.status_code == 200, started.text
        with Session(pg_engine) as db:
            state = db.execute(text("SELECT state FROM hosted_timer_state WHERE id=1")).scalar_one()
            receipt = retained_automatic_break(state)
            if retained == "malformed_after_state":
                receipt.after_state_json = "not-json"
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
        response = app.get(path)
        assert response.status_code == 409, response.text
        assert response.json()["code"] == "reconciliation_required"
        assert stored_snapshot(pg_engine) == before


def test_sqlite_defaults_still_reconcile_retained_receipt(client, db):
    import os

    started = client.post("/timers", json={"operation_id": "sqlite-start"})
    assert started.status_code == 200, started.text
    state_file = Path(os.environ["TIMETRACE_TIMER_STATE_FILE"])
    state = json.loads(state_file.read_text())
    receipt = retained_automatic_break(state)
    db.add(receipt)
    db.commit()
    response = client.get("/timer-focus/defaults")
    assert response.status_code == 200, response.text
    assert client.get(f"/timers/{started.json()['timer']['id']}").json()["state"] == "paused"
    assert json.loads(state_file.read_text()) == json.loads(receipt.after_state_json)
    assert db.get(MutationOperation, receipt.id).file_finalized is True


def test_closed_focus_page_and_replacement_process_never_replay_retained_pause(pg_engine, tmp_path):
    import os
    import socket
    import subprocess
    import sys
    import time

    import httpx

    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 after building React for process/browser qualification")
    playwright = pytest.importorskip("playwright.sync_api")
    migrate_hosted(pg_engine.url)
    clock_file = tmp_path / "wall-clock"
    clock_file.write_text("2026-11-23T10:00:00+00:00")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_HOSTED_DATABASE_URL": pg_engine.url.render_as_string(hide_password=False),
        "TIMETRACE_DB_FILE": str(tmp_path / "unused.sqlite"),
        "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
        "LANGSMITH_TRACING": "false",
    }
    # Only the wall-clock boundary is controlled. HTTP, processes, React and PostgreSQL are real.
    script = f"""
from datetime import datetime
from os import getpid
from pathlib import Path
import uvicorn
from timetrace.services import multiple_timer_service, timer_focus_service
from timetrace.hosted import create_hosted_app
class Clock(datetime):
    @classmethod
    def now(cls, tz=None):
        value = datetime.fromisoformat(Path({str(clock_file)!r}).read_text())
        return value.astimezone(tz) if tz else value.replace(tzinfo=None)
multiple_timer_service.datetime = timer_focus_service.datetime = Clock
print(f"Receipt server imports complete: {{getpid()}}", flush=True)
uvicorn.run(create_hosted_app(workspace_ui=True), host='127.0.0.1', port={port})
"""
    processes = []
    log_path = tmp_path / "receipt-server.log"
    with log_path.open("w") as log:

        def await_stage(process, stage, budget, ready):
            deadline = time.monotonic() + budget
            while time.monotonic() < deadline:
                assert process.poll() is None, f"Receipt server exited during {stage}:\n{log_path.read_text()}"
                if ready():
                    return
                time.sleep(0.1)
            pytest.fail(f"Receipt server timed out during {stage} (PID {process.pid}):\n{log_path.read_text()}")

        def healthy(readiness):
            try:
                return readiness.get("/health").status_code == 200
            except httpx.ConnectError:
                return False

        def launch():
            process = subprocess.Popen([sys.executable, "-P", "-c", script], env=env, stdout=log, stderr=log)
            processes.append(process)
            # Cold imports can finish after the HTTP readiness budget. Keep a separate,
            # bounded bootstrap phase and then require health from the real service.
            marker = f"Receipt server imports complete: {process.pid}"
            await_stage(process, "cold imports", 30, lambda: marker in log_path.read_text().splitlines())
            with httpx.Client(base_url=origin, timeout=1, trust_env=False) as readiness:
                await_stage(process, "HTTP readiness", 10, lambda: healthy(readiness))
            return process

        def replace():
            previous = processes[-1]
            previous.terminate()
            assert previous.wait(timeout=10) == -15
            assert launch().pid != previous.pid

        try:
            launch()
            with httpx.Client(base_url=origin, timeout=5) as api, playwright.sync_playwright() as pw:
                browser = pw.chromium.launch(
                    executable_path=os.getenv("TIMETRACE_TEST_CHROME", "/opt/google/chrome/chrome")
                )
                context = browser.new_context(timezone_id="UTC")

                def only_local(route):
                    assert route.request.url.startswith(origin + "/"), "Unexpected off-origin browser request"
                    route.continue_()

                context.route("**/*", only_local)
                defaults = api.post(
                    "/timer-focus/defaults",
                    json={
                        "operation_id": "defaults",
                        "expected_revision": 0,
                        "enabled": True,
                        "work_minutes": 1,
                        "break_minutes": 1,
                        "behavior": "notify_only",
                        "sound_enabled": False,
                    },
                )
                assert defaults.status_code == 200, defaults.text
                timer = api.post("/timers", json={"operation_id": "start"}).json()["timer"]
                root = f"/timers/{timer['id']}"
                # Imported automatic-break settings remain exact; hosted evaluation must not pause them.
                with Session(pg_engine) as db:
                    state = db.execute(text("SELECT state FROM hosted_timer_state WHERE id=1")).scalar_one()
                    for key in ("settings", "period"):
                        state["timers"][timer["id"]]["focus"][key]["behavior"] = "automatic_break"
                    db.execute(
                        text("UPDATE hosted_timer_state SET state=CAST(:state AS jsonb) WHERE id=1"),
                        {"state": json.dumps(state)},
                    )
                    db.commit()
                page = context.new_page()
                page.goto(origin + "/timer-settings-preview?tab=focus")
                playwright.expect(page.get_by_role("button", name="Edit routine", exact=True)).to_be_enabled()
                page.close()
                before = stored_snapshot(pg_engine)
                clock_file.write_text("2026-11-23T13:00:00+00:00")
                replace()
                assert stored_snapshot(pg_engine) == before
                unread = api.get(root).json()
                assert unread["state"] == "running"
                assert unread["elapsed_seconds"] == 10800
                assert unread["focus"]["phase"] == "work"
                page = context.new_page()
                page.goto(origin + "/timer-settings-preview?tab=focus")
                playwright.expect(page.get_by_role("button", name="Take break", exact=True)).to_be_visible()
                caught_up = api.get(root).json()
                assert caught_up["state"] == "running"
                assert caught_up["running_start"] == unread["running_start"]
                assert caught_up["segments"] == unread["segments"]
                assert caught_up["focus"]["settings"]["behavior"] == "automatic_break"
                page.close()
                with Session(pg_engine) as db:
                    state = db.execute(text("SELECT state FROM hosted_timer_state WHERE id=1")).scalar_one()
                    db.add(retained_automatic_break(state))
                    db.commit()
                unsafe = stored_snapshot(pg_engine)
                replace()
                page = context.new_page()
                page.goto(origin + "/timer-settings-preview?tab=focus")
                playwright.expect(page.get_by_text("Future defaults unavailable.", exact=False)).to_be_visible()
                for path in ("/timer-focus/defaults", "/timer-notifications"):
                    refused = api.get(path)
                    assert refused.status_code == 409, refused.text
                    assert refused.json()["code"] == "reconciliation_required"
                assert api.get(root).json()["state"] == "running"
                assert stored_snapshot(pg_engine) == unsafe
                context.close()
                browser.close()
                assert not (tmp_path / "unused.sqlite").exists()
        finally:
            for process in processes:
                if process.poll() is None:
                    process.terminate()
                    process.wait(timeout=10)
