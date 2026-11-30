"""Real production-daemon socket receipt; all Google transport remains synthetic."""

import os
import signal
import socket
import subprocess
import sys
import time
from urllib.parse import parse_qs, urlsplit

import httpx

SERVER = """
import sys
sys.path.insert(0, 'tests')
import socket
import httpx
import uvicorn
from timetrace.config import settings
from timetrace.main import create_daemon_app
from timetrace.services.google_calendar_provider import GoogleCalendarProvider
from test_google_calendar_api import FakeGoogle, QuietRuntime
fake = FakeGoogle()
occurrence = {
    'id': 'occurrence', 'recurringEventId': 'weekly',
    'originalStartTime': {'dateTime': '2026-03-08T09:00:00-04:00'},
    'start': {'dateTime': '2026-03-08T09:00:00-04:00'}, 'end': {'dateTime': '2026-03-08T10:00:00-04:00'},
}
reads = 0
def google_transport(request):
    global reads
    if request.url.path.endswith('/events'):
        reads += 1
        fake.events['team@example.test'] = [
            {'id': 'dates', 'start': {'date': '2026-03-09'}, 'end': {'date': '2026-03-12'}},
            occurrence if reads == 1 else {
                **occurrence, 'start': {'dateTime': '2026-03-09T11:00:00-04:00'},
                'end': {'dateTime': '2026-03-09T12:00:00-04:00'},
            },
            {'id': 'unanswered', 'start': {'dateTime': '2026-03-08T09:00:00Z'},
             'end': {'dateTime': '2026-03-08T10:00:00Z'},
             'attendees': [{'self': True, 'responseStatus': 'needsAction'}]},
            {'id': 'declined', 'attendees': [{'self': True, 'responseStatus': 'declined'}]},
        ] if reads < 3 else [{'id': 'occurrence', 'status': 'cancelled'}]
    return fake.handle(request)
app = create_daemon_app(focus_runtime_factory=QuietRuntime)
app.state.google_calendar_clock = lambda: fake.now
app.state.google_calendar_provider = GoogleCalendarProvider(
    client_id='synthetic-client', client_secret='synthetic-secret',
    redirect_uri=f'http://127.0.0.1:{settings.port}/google-calendar/oauth/callback',
    http=httpx.Client(transport=httpx.MockTransport(google_transport)),
)
server = uvicorn.Server(uvicorn.Config(app, host='127.0.0.1', port=settings.port, log_level='info'))
server.run(sockets=[socket.socket(fileno=int(sys.argv[1]))])
"""


def test_google_calendar_real_daemon_socket_and_callback_logs_are_private(tmp_path):
    database = tmp_path / "socket.db"
    log_path = tmp_path / "daemon.log"
    with socket.socket() as listener, log_path.open("w") as log:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        assert port != 8002
        env = {
            **os.environ,
            "TIMETRACE_DB_FILE": str(database),
            "TIMETRACE_TIMER_STATE_FILE": str(tmp_path / "active_timer.json"),
            "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
            "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
            "TIMETRACE_PORT": str(port),
        }
        process = subprocess.Popen(
            [sys.executable, "-P", "-c", SERVER, str(listener.fileno())],
            env=env,
            pass_fds=(listener.fileno(),),
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        try:
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=2) as client:
                deadline = time.monotonic() + 60
                while True:
                    assert process.poll() is None, log_path.read_text()
                    try:
                        health = client.get("/health")
                        if health.status_code == 200:
                            break
                    except httpx.HTTPError:
                        pass
                    assert time.monotonic() < deadline, log_path.read_text()
                    time.sleep(0.05)  # Bounded socket readiness, never domain time.
                assert health.json()["db_file"] == str(database)
                assert health.json()["port"] == port
                assert not client.get("/google-calendar/status").json()["connected"]
                begin = client.post("/google-calendar/connection").json()["authorization_url"]
                state = parse_qs(urlsplit(begin).query)["state"][0]
                result = client.get("/google-calendar/oauth/callback", params={"state": state, "code": "private-code"})
                assert result.status_code == 200, result.text
                sources = client.get("/google-calendar/calendars").json()["calendars"]
                assert (
                    client.put("/google-calendar/selection", json={"source_ids": [sources[0]["id"]]}).status_code == 200
                )
                assert client.post("/google-calendar/sync").status_code == 200
                imported = client.get("/google-calendar/events").json()["events"]
                assert {e["event_id"] for e in imported} == {"dates", "occurrence", "unanswered"}
                dates = next(e for e in imported if e["event_id"] == "dates")
                assert dates["start_date"] == "2026-03-09" and dates["end_date"] == "2026-03-12"
                assert dates["start_time"] is None and dates["end_time"] is None
                original = next(e for e in imported if e["event_id"] == "occurrence")
                assert original["start_time"] == original["original_start_time"] == "2026-03-08T13:00:00Z"
                assert next(e for e in imported if e["event_id"] == "unanswered")["title"] == "Busy"
                assert client.post("/google-calendar/sync").status_code == 200
                moved = next(
                    e for e in client.get("/google-calendar/events").json()["events"] if e["event_id"] == "occurrence"
                )
                assert moved["id"] == original["id"] and moved["start_time"] == "2026-03-09T15:00:00Z"
                assert moved["original_start_time"] == "2026-03-08T13:00:00Z"
                assert client.post("/google-calendar/sync").status_code == 200
                assert client.get("/google-calendar/events").json()["events"] == []
                assert client.get("/sessions").json() == []
                assert client.get("/api/tasks?status=all").json() == []
                assert client.get("/google-calendar/status").json()["roles"] == {"plans": False, "recorded_work": False}
        finally:
            process.terminate()
            process.wait(timeout=30)
    # Uvicorn restores and re-raises the captured SIGTERM after graceful shutdown.
    assert process.returncode == -signal.SIGTERM, log_path.read_text()
    daemon_log = log_path.read_text()
    assert "/google-calendar/oauth/callback HTTP/1.1" in daemon_log
    assert "state=" not in daemon_log and "code=" not in daemon_log
    for private in ("private-code", "private-access", "private-refresh", "synthetic-secret"):
        assert private not in daemon_log


PUBLICATION_SERVER = """
import sys
sys.path.insert(0, 'tests')
import socket
import httpx
import uvicorn
from types import SimpleNamespace
from timetrace.config import settings
from timetrace.main import create_daemon_app
from timetrace.services.google_calendar_provider import GoogleCalendarProvider
from test_google_calendar_api import FakeGoogle, QuietRuntime
from test_google_calendar_plan_sync import fake_writes
fake = FakeGoogle()
fake.events['shared@example.test'] = []
app = create_daemon_app(focus_runtime_factory=QuietRuntime)
app.state.google_calendar_clock = lambda: fake.now
app.state.google_calendar_provider = GoogleCalendarProvider(
    client_id='synthetic-client', client_secret='synthetic-secret',
    redirect_uri=f'http://127.0.0.1:{settings.port}/google-calendar/oauth/callback',
    http=httpx.Client(transport=httpx.MockTransport(fake.handle)))
fake_writes(SimpleNamespace(app=app), fake)
transport = app.state.google_calendar_provider.http
from urllib.parse import parse_qs
writes = patches = deletes = 0
def consent(request):
    global writes, patches, deletes
    if request.method == 'POST' and request.url.path.endswith('/events'):
        writes += 1
        assert writes == 1
        assert 'shared%40example.test' in request.url.raw_path.decode()
    if request.method in ('PATCH', 'DELETE'):
        assert 'shared%40example.test' in request.url.raw_path.decode()
        assert request.headers.get('if-match')
        if request.method == 'PATCH':
            patches += 1
            assert patches == 1
            import json
            assert json.loads(request.content)['summary'] == 'Socket plan title'
        else:
            deletes += 1
            assert deletes == 1
    if request.url.path == '/token' and parse_qs(request.content.decode()).get('code') == ['private-write-code']:
        fake.token_overrides['scope'] = ('https://www.googleapis.com/auth/calendar.readonly '
            'https://www.googleapis.com/auth/calendar.events.owned openid email')
    return transport.send(request)
app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(consent))
uvicorn.Server(uvicorn.Config(app, host='127.0.0.1', port=settings.port, log_level='info')).run(
    sockets=[socket.socket(fileno=int(sys.argv[1]))])
"""


def test_google_publication_real_daemon_socket_confirms_and_sends_one_owned_plan(tmp_path):
    database, log_path = tmp_path / "publication-socket.db", tmp_path / "publication-daemon.log"
    with socket.socket() as listener, log_path.open("w") as log:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        assert port != 8002
        process = subprocess.Popen(
            [sys.executable, "-P", "-c", PUBLICATION_SERVER, str(listener.fileno())],
            env={
                **os.environ,
                "TIMETRACE_DB_FILE": str(database),
                "TIMETRACE_TIMER_STATE_FILE": str(tmp_path / "publication-timer.json"),
                "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
                "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
                "TIMETRACE_PORT": str(port),
            },
            pass_fds=(listener.fileno(),),
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        try:
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=5) as client:
                deadline = time.monotonic() + 60
                while True:
                    assert process.poll() is None, log_path.read_text()
                    try:
                        if client.get("/health").status_code == 200:
                            break
                    except httpx.HTTPError:
                        pass
                    assert time.monotonic() < deadline, log_path.read_text()
                    time.sleep(0.05)
                begin = client.post("/google-calendar/connection").json()["authorization_url"]
                state = parse_qs(urlsplit(begin).query)["state"][0]
                assert (
                    client.post(
                        "/google-calendar/connection/complete", json={"state": state, "code": "private-code"}
                    ).status_code
                    == 200
                )
                source = client.get("/google-calendar/calendars").json()["calendars"][1]
                begin = client.post("/google-calendar/roles/plans/consent", json={"source_id": source["id"]}).json()[
                    "authorization_url"
                ]
                state = parse_qs(urlsplit(begin).query)["state"][0]
                assert (
                    client.post(
                        "/google-calendar/connection/complete", json={"state": state, "code": "private-write-code"}
                    ).status_code
                    == 200
                )
                preview = client.post("/google-calendar/roles/plans/preview", json={"source_id": source["id"]}).json()
                enabled = client.put(
                    "/google-calendar/roles/plans",
                    json={"preview_token": preview["preview_token"], "publish_plan_ids": [], "consent": True},
                )
                assert enabled.status_code == 200, enabled.text
                plan = client.post(
                    "/scheduled-sessions",
                    json={
                        "start_time": "2099-03-08T13:00:00Z",
                        "end_time": "2099-03-08T14:00:00Z",
                        "notes": "Shared existing plan note",
                    },
                ).json()
                for _ in range(2):
                    assert client.post("/google-calendar/sync").status_code == 200
                state = client.get("/google-calendar/publications").json()["publications"]
                assert len(state) == 1 and state[0]["state"] == "saved"
                assert state[0]["plan_id"] == plan["id"] and state[0]["calendar_id"] == "shared@example.test"
                assert client.get(f"/scheduled-sessions/{plan['id']}").json() == plan
                assert client.get("/sessions").json() == []
                edited = client.put(
                    f"/scheduled-sessions/{plan['id']}",
                    json={
                        "start_time": "2099-03-08T15:00:00Z",
                        "end_time": "2099-03-08T16:00:00Z",
                        "title": "Socket plan title",
                        "expected_revision": plan["revision"],
                    },
                )
                assert edited.status_code == 200, edited.text
                assert edited.json()["original_start"] == "2099-03-08T13:00:00Z"
                assert client.post("/google-calendar/sync").status_code == 200
                current = client.get(f"/scheduled-sessions/{plan['id']}").json()
                assert current["title"] == "Socket plan title" and current["start_time"] == "2099-03-08T15:00:00Z"
                removal = client.get(f"/scheduled-sessions/{plan['id']}/removal-preview").json()
                assert removal["google_effect"]["action"] == "remove_linked_plans_copy"
                assert (
                    client.post(
                        f"/scheduled-sessions/{plan['id']}/removal",
                        json={
                            "operation_id": "socket-plan-removal",
                            "consent_token": removal["consent_token"],
                            "action": "remove_schedule",
                        },
                    ).status_code
                    == 200
                )
                assert client.post("/google-calendar/sync").status_code == 200
                assert client.get("/google-calendar/publications").json()["publications"][0]["state"] == "removed"
                assert client.get(f"/scheduled-sessions/{plan['id']}").status_code == 404
                assert client.get("/sessions").json() == []
        finally:
            process.terminate()
            process.wait(timeout=30)
    assert process.returncode == -signal.SIGTERM, log_path.read_text()
    for private in ("private-code", "private-write-code", "private-access", "private-refresh", "synthetic-secret"):
        assert private not in log_path.read_text()
