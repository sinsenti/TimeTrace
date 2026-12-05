"""Start a real SQLite daemon before driving its built browser UI."""

import os
import socket
import subprocess
import sys
import time
from contextlib import contextmanager

import httpx
import pytest


@contextmanager
def sqlite_browser_daemon(db_file):
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_DB_FILE": str(db_file),
        "TIMETRACE_TIMER_STATE_FILE": str(db_file.with_name("active_timer.json")),
        "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
        "LANGSMITH_TRACING": "false",
    }
    env.pop("TIMETRACE_HOSTED_DATABASE_URL", None)
    script = f"""
from os import getpid
import uvicorn
from timetrace.main import create_daemon_app
print(f'SQLite daemon imports complete: {{getpid()}}', flush=True)

class BrowserServer(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets=sockets)
        if self.started:
            print(f'SQLite daemon listening: {{getpid()}}', flush=True)

BrowserServer(uvicorn.Config(create_daemon_app(), host='127.0.0.1', port={port})).run()
"""
    log_path = db_file.with_name("sqlite-server.log")
    with log_path.open("w") as log:
        process = subprocess.Popen([sys.executable, "-P", "-c", script], env=env, stdout=log, stderr=log)

        def wait_for(stage, budget, ready):
            deadline = time.monotonic() + budget
            while time.monotonic() < deadline:
                assert process.poll() is None, f"SQLite daemon exited during {stage}:\n{log_path.read_text()}"
                if ready():
                    return
                time.sleep(0.1)
            pytest.fail(f"SQLite daemon timed out during {stage} (PID {process.pid}):\n{log_path.read_text()}")

        def logged(marker):
            return f"SQLite daemon {marker}: {process.pid}" in log_path.read_text().splitlines()

        def healthy(client):
            try:
                return client.get("/health").status_code == 200
            except httpx.ConnectError:
                return False

        try:
            # Imports and fresh migrations are cold-start work, not HTTP failures.
            # Avoid repeated HTTP client initialization while there is no listener.
            wait_for("cold imports", 30, lambda: logged("imports complete"))
            wait_for("migration and listener startup", 30, lambda: logged("listening"))
            with httpx.Client(base_url=origin, timeout=1, trust_env=False) as client:
                wait_for("HTTP readiness", 10, lambda: healthy(client))
            yield origin
        finally:
            if process.poll() is None:
                process.terminate()
            process.wait(timeout=15)
