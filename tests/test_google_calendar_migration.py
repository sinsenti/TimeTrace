"""Fresh and copied synthetic Alembic checks, plus daemon persistence/privacy receipts."""

import sqlite3
from contextlib import closing

import pytest
from test_agenda_migration import END, TASK, WHEN, run_on, seed_old

HEAD = "0032_google_calendar_actions"

BOOT = """
from fastapi.testclient import TestClient
from timetrace.main import create_daemon_app
with TestClient(create_daemon_app()) as client:
    assert client.get('/health').json()['status'] == 'ok'
    assert client.get('/google-calendar/status').json()['connected'] is False
    assert client.get('/google-calendar/events').json() == {'events': []}
    assert client.get('/sessions').status_code == 200
"""


def verify_google_schema(path):
    with closing(sqlite3.connect(path)) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (HEAD,)
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        for table in ("google_calendar_connection", "google_calendar_source", "google_timed_event"):
            assert db.execute(f"SELECT count(*) FROM {table}").fetchone() == (0,)
        with pytest.raises(sqlite3.IntegrityError):
            db.execute("PRAGMA foreign_keys=ON")
            db.execute(
                "INSERT INTO google_timed_event (id, source_id, event_id, title, start_time, end_time) "
                "VALUES ('orphan', 'missing', 'event', 'Title', ?, ?)",
                (WHEN, END),
            )


def test_google_calendar_migration_fresh_database(tmp_path):
    fresh = tmp_path / "fresh.db"
    run_on(fresh, "-c", BOOT)
    verify_google_schema(fresh)


def test_google_calendar_migration_preserves_every_existing_table_in_synthetic_backup(tmp_path):
    old, copy = tmp_path / "old.db", tmp_path / "copy.db"
    run_on(old, "-m", "alembic", "upgrade", "0020_personal_goals")
    with closing(sqlite3.connect(old)) as source:
        seed_old(source)
        source.execute(
            "INSERT INTO scheduled_session "
            "(id, task_id, original_start, original_end, start_time, end_time, tags, notes, revision) "
            "VALUES ('native-plan', ?, ?, ?, ?, ?, '', 'Keep original', 3)",
            (TASK, WHEN, END, WHEN, END),
        )
        source.execute(
            "INSERT INTO session "
            "(id, task_id, start_time, end_time, duration_seconds, kind, provenance, scheduled_session_id, revision) "
            "VALUES ('native-work', ?, ?, ?, 3600, 'recorded_work', 'manual', 'native-plan', 2)",
            (TASK, WHEN, END),
        )
        source.commit()
        names = [
            row[0]
            for row in source.execute(
                "SELECT name FROM sqlite_schema WHERE type='table' "
                "AND name NOT LIKE 'sqlite_%' AND name != 'alembic_version'"
            )
        ]
        columns = {
            name: ", ".join('"' + row[1] + '"' for row in source.execute(f'PRAGMA table_info("{name}")'))
            for name in names
        }
        before = {
            name: sorted(source.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        with closing(sqlite3.connect(copy)) as destination:
            source.backup(destination)
    run_on(copy, "-c", BOOT)
    verify_google_schema(copy)
    with closing(sqlite3.connect(copy)) as db:
        after = {
            name: sorted(db.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        assert after == before


def test_google_calendar_daemon_restart_keeps_source_identity_and_private_credentials(tmp_path):
    database = tmp_path / "restart.db"
    connect_and_import = """
import sys
sys.path.insert(0, 'tests')
import httpx
from datetime import UTC, datetime
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime, connect
from timetrace.config import settings
from timetrace.main import create_daemon_app
from timetrace.services.google_calendar_provider import GoogleCalendarProvider

settings.port = 18797
settings.idle_detection_enabled = False
fake = FakeGoogle()
fake.events['team@example.test'] += [
    {'id': 'dates', 'start': {'date': '2026-03-09'}, 'end': {'date': '2026-03-12'}},
    {'id': 'occurrence', 'recurringEventId': 'series',
     'originalStartTime': {'dateTime': '2026-03-08T09:00:00-04:00'},
     'start': {'dateTime': '2026-03-09T09:00:00-04:00'}, 'end': {'dateTime': '2026-03-09T10:00:00-04:00'}},
]
app = create_daemon_app(focus_runtime_factory=QuietRuntime)
app.state.google_calendar_provider = GoogleCalendarProvider(
    client_id='synthetic-client', client_secret='synthetic-secret',
    redirect_uri='http://127.0.0.1:18797/google-calendar/oauth/callback',
    http=httpx.Client(transport=httpx.MockTransport(fake.handle)),
)
app.state.google_calendar_clock = lambda: datetime(2026, 3, 8, 12, tzinfo=UTC)
with TestClient(app) as client:
    connect(client)
    sources = client.get('/google-calendar/calendars').json()['calendars']
    client.put('/google-calendar/selection', json={'source_ids': [sources[0]['id']]})
    assert client.post('/google-calendar/sync').status_code == 200
    events = client.get('/google-calendar/events').json()
    assert len(events['events']) == 3
    assert client.post('/google-calendar/pause').json()['paused']
    (settings.db_file.parent / 'expected.json').write_text(__import__('json').dumps(events))
"""
    run_on(database, "-c", connect_and_import)
    # Security/storage checks complement the HTTP seam; never inspect a personal database.
    for private in (b"private-access", b"private-refresh", b"private-code", b"synthetic-secret"):
        assert private not in database.read_bytes()
    assert (tmp_path / "secret.key").stat().st_mode & 0o777 == 0o600
    restart = """
import sys
sys.path.insert(0, "tests")
from test_google_calendar_api import QuietRuntime
import json
from datetime import UTC, datetime
from fastapi.testclient import TestClient
from timetrace.config import settings
from timetrace.main import create_daemon_app
app = create_daemon_app(focus_runtime_factory=QuietRuntime)
app.state.google_calendar_provider = object()  # Fail closed if any read tries transport.
app.state.google_calendar_clock = lambda: datetime(2026, 3, 8, 12, tzinfo=UTC)
with TestClient(app) as client:
    status = client.get('/google-calendar/status').json()
    assert status['connected'] and status['account']['id'] == 'account-one'
    expected = json.loads((settings.db_file.parent / 'expected.json').read_text())
    assert client.get('/google-calendar/events').json() == expected
"""
    run_on(database, "-c", restart)


def test_google_calendar_shapes_migration_preserves_copied_0021_native_and_imported_rows(tmp_path):
    old, copy = tmp_path / "shapes-old.db", tmp_path / "shapes-copy.db"
    run_on(old, "-m", "alembic", "upgrade", "0021_google_calendar_import")
    with closing(sqlite3.connect(old)) as source:
        seed_old(source)
        source.execute(
            "INSERT INTO google_calendar_source "
            "(id, account_id, calendar_id, name, access_role, selected, stale) "
            "VALUES ('source', 'account-one', 'team@example.test', 'Team', 'reader', 1, 0)"
        )
        source.execute(
            "INSERT INTO google_timed_event (id, source_id, event_id, title, description, start_time, end_time) "
            "VALUES ('import-identity', 'source', 'event', 'Busy', NULL, ?, ?)",
            (WHEN, END),
        )
        source.commit()
        names = [
            row[0]
            for row in source.execute(
                "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' "
                "AND name NOT IN ('alembic_version', 'google_timed_event')"
            )
        ]
        columns = {
            name: ", ".join('"' + row[1] + '"' for row in source.execute(f'PRAGMA table_info("{name}")'))
            for name in names
        }
        before = {
            name: sorted(source.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        with closing(sqlite3.connect(copy)) as destination:
            source.backup(destination)
    run_on(copy, "-c", BOOT)
    with closing(sqlite3.connect(copy)) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (HEAD,)
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert {
            name: sorted(db.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        } == before
        assert db.execute("SELECT * FROM google_timed_event").fetchone() == (
            "import-identity",
            "source",
            "event",
            "Busy",
            None,
            WHEN,
            END,
            None,
            None,
            None,
            None,
            None,
        )


def test_google_calendar_progress_migration_preserves_copied_0022_rows(tmp_path):
    old, copy = tmp_path / "progress-old.db", tmp_path / "progress-copy.db"
    run_on(old, "-m", "alembic", "upgrade", "0022_google_event_shapes")
    with closing(sqlite3.connect(old)) as source:
        seed_old(source)
        source.execute(
            "INSERT INTO google_calendar_connection (id, slot, account_id, email) "
            "VALUES ('connection', 1, 'account-one', 'one@example.test')"
        )
        source.execute(
            "INSERT INTO google_calendar_source "
            "(id, account_id, calendar_id, name, access_role, selected, stale, last_success) "
            "VALUES ('source', 'account-one', 'team@example.test', 'Team', 'reader', 1, 0, ?)",
            (WHEN,),
        )
        source.execute(
            "INSERT INTO google_timed_event "
            "(id, source_id, event_id, title, start_date, end_date, recurring_event_id, original_start_date) "
            "VALUES ('date-identity', 'source', 'date-event', 'Busy', '2026-03-09', '2026-03-12', "
            "'series', '2026-03-08')"
        )
        source.commit()
        names = [
            r[0]
            for r in source.execute(
                "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' "
                "AND name != 'alembic_version'"
            )
        ]
        columns = {
            name: ", ".join('"' + r[1] + '"' for r in source.execute(f'PRAGMA table_info("{name}")')) for name in names
        }
        before = {
            name: sorted(source.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        with closing(sqlite3.connect(copy)) as destination:
            source.backup(destination)
    run_on(
        copy,
        "-c",
        BOOT.replace(
            "assert client.get('/google-calendar/events').json() == {'events': []}",
            "assert client.get('/google-calendar/status').json()['window'] == {'days_back': 30, 'days_ahead': 90}",
        ),
    )
    with closing(sqlite3.connect(copy)) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (HEAD,)
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        after = {
            name: sorted(db.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        assert after == before
        assert db.execute("SELECT paused, days_back, days_ahead FROM google_calendar_connection").fetchone() == (
            0,
            30,
            90,
        )
        assert db.execute("SELECT sync_token, coverage_end, failure_count FROM google_calendar_source").fetchone() == (
            None,
            None,
            0,
        )


def test_google_calendar_restart_pause_startup_polling_and_durable_cursor(tmp_path):
    database = tmp_path / "lifecycle.db"
    setup = """
import sys
sys.path.insert(0, 'tests')
import json
import httpx
from fastapi.testclient import TestClient
from test_google_calendar_api import FakeGoogle, QuietRuntime, connect
from timetrace.config import settings
from timetrace.main import create_daemon_app
from timetrace.services.google_calendar_provider import GoogleCalendarProvider
settings.port = 18797
fake = FakeGoogle()
app = create_daemon_app(focus_runtime_factory=QuietRuntime)
app.state.google_calendar_provider = GoogleCalendarProvider(
    client_id='synthetic-client', client_secret='synthetic-secret',
    redirect_uri='http://127.0.0.1:18797/google-calendar/oauth/callback',
    http=httpx.Client(transport=httpx.MockTransport(fake.handle)))
app.state.google_calendar_clock = lambda: fake.now
"""
    run_on(
        database,
        "-c",
        setup
        + """
with TestClient(app) as client:
    connect(client)
    source = client.get('/google-calendar/calendars').json()['calendars'][0]
    client.put('/google-calendar/selection', json={'source_ids': [source['id']]})
    assert client.post('/google-calendar/sync').status_code == 200
    saved = client.get('/google-calendar/events').json()
    (settings.db_file.parent / 'lifecycle-event.json').write_text(json.dumps(saved))
    assert client.post('/google-calendar/pause').json()['paused']
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
with TestClient(app) as client:
    assert client.get('/google-calendar/status').json()['paused']
    assert client.post('/google-calendar/sync').json()['paused']
    assert fake.traffic == []
    expected = json.loads((settings.db_file.parent / 'lifecycle-event.json').read_text())
    assert client.get('/google-calendar/events').json() == expected
    assert client.post('/google-calendar/resume').status_code == 200
    requests = [r for r in fake.traffic if r.url.path.endswith('/events')]
    assert requests and all(r.url.params['syncToken'] == 'synthetic-cursor' for r in requests)
    assert client.get('/google-calendar/events').json() == expected
""",
    )
    run_on(
        database,
        "-c",
        setup
        + """
import threading
import time
from datetime import timedelta
first, second = threading.Event(), threading.Event()
original = fake.handle
reads = []
def handle(request):
    result = original(request)
    if request.url.path.endswith('/events'):
        if request.url.params.get('syncToken'):
            assert request.url.params['syncToken'] == 'synthetic-cursor'
        reads.append(request)
        (first if len(reads) == 1 else second).set()
    return result
app.state.google_calendar_provider.http = httpx.Client(transport=httpx.MockTransport(handle))
app.state.google_calendar_poll_interval = 0.01  # Controlled scheduler time; not a production polling override.
with TestClient(app) as client:
    assert first.wait(timeout=10)  # Lifecycle startup catches up even before the persisted five-minute deadline.
    deadline = time.monotonic() + 10
    while not client.get('/google-calendar/status').json()['calendars'][0]['next_attempt']:
        assert time.monotonic() < deadline
    fake.window = ('2026-02-06T12:05:00Z', '2026-06-06T12:05:00Z')
    fake.now += timedelta(minutes=5)
    assert second.wait(timeout=10)
    deadline = time.monotonic() + 10
    while client.get('/google-calendar/status').json()['calendars'][0]['last_success'] != '2026-03-08T12:05:00Z':
        assert time.monotonic() < deadline
    assert client.get('/sessions').json() == []
    assert client.get('/api/tasks?status=all').json() == []
    assert client.post('/google-calendar/pause').json()['paused']
    count = len(fake.traffic)
    fake.now += timedelta(days=1)
    assert client.post('/google-calendar/sync').json()['paused']
    assert len(fake.traffic) == count
""",
    )


def test_google_publication_migration_preserves_copied_0023_native_and_import_state(tmp_path):
    old, copied = tmp_path / "publication-old.db", tmp_path / "publication-copy.db"
    run_on(old, "-m", "alembic", "upgrade", "0023_google_sync_progress")
    with closing(sqlite3.connect(old)) as source:
        seed_old(source)
        source.execute(
            "INSERT INTO google_calendar_connection (id,slot,account_id,email,paused,days_back,days_ahead) "
            "VALUES ('connection',1,'account-one','one@example.test',1,10,20)"
        )
        source.execute(
            "INSERT INTO google_calendar_source "
            "(id,account_id,calendar_id,name,access_role,selected,stale,sync_token,failure_count) "
            "VALUES ('source','account-one','owned@example.test','Owned','owner',1,0,'retained-cursor',2)"
        )
        source.execute(
            "INSERT INTO google_timed_event (id,source_id,event_id,title,start_date,end_date) "
            "VALUES ('event','source','date-event','Busy','2026-03-09','2026-03-12')"
        )
        source.execute(
            "INSERT INTO scheduled_session "
            "(id,task_id,original_start,original_end,start_time,end_time,tags,notes,revision) "
            "VALUES ('native-plan',?,?,?,?,?,'','Keep note',3)",
            (TASK, WHEN, END, WHEN, END),
        )
        source.commit()
        names = [
            r[0]
            for r in source.execute(
                "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' "
                "AND name != 'alembic_version'"
            )
        ]
        columns = {
            name: ", ".join('"' + r[1] + '"' for r in source.execute(f'PRAGMA table_info("{name}")')) for name in names
        }
        before = {
            name: sorted(source.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        with closing(sqlite3.connect(copied)) as destination:
            source.backup(destination)
    run_on(
        copied,
        "-c",
        BOOT.replace(
            "assert client.get('/google-calendar/events').json() == {'events': []}",
            "assert client.get('/google-calendar/publications').json() == {'publications': []}",
        ),
    )
    with closing(sqlite3.connect(copied)) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (HEAD,)
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert {
            name: sorted(db.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        } == before
        for table in ("google_calendar_destination", "google_publication_preview", "google_plan_publication"):
            assert db.execute(f"SELECT count(*) FROM {table}").fetchone() == (0,)


def test_google_plan_sync_migration_preserves_copied_0026_links_and_history(tmp_path):
    old, copied = tmp_path / "sync-old.db", tmp_path / "sync-copy.db"
    run_on(old, "-m", "alembic", "upgrade", "0026_google_work_review")
    with closing(sqlite3.connect(old)) as source:
        seed_old(source)
        source.execute(
            "INSERT INTO scheduled_session "
            "(id,task_id,original_start,original_end,start_time,end_time,tags,notes,revision) "
            "VALUES ('plan',?,?,?,?,?,'','Keep note',7)",
            (TASK, WHEN, END, WHEN, END),
        )
        source.execute(
            "INSERT INTO google_calendar_source "
            "(id,account_id,calendar_id,name,access_role,selected,stale,failure_count) "
            "VALUES ('source','account-one','owned@example.test','Owned','owner',0,0,0)"
        )
        source.execute("INSERT INTO google_calendar_destination VALUES ('dest','plans','source',1)")
        source.execute(
            "INSERT INTO google_plan_publication "
            "(id,plan_id,destination_id,event_id,payload_json,state,etag) "
            "VALUES ('link','plan','dest','provider-event','{}','saved','v1')"
        )
        source.execute(
            "INSERT INTO session (id,task_id,start_time,end_time,duration_seconds,kind,provenance,"
            "scheduled_session_id,revision) "
            "VALUES ('retained-work',?,?,?,3600,'recorded_work','manual','plan',4)",
            (TASK, WHEN, END),
        )
        source.execute(
            "INSERT INTO google_calendar_source "
            "(id,account_id,calendar_id,name,access_role,selected,stale,failure_count) "
            "VALUES ('work-source','account-one','work@example.test','Work','owner',0,0,0)"
        )
        source.execute("INSERT INTO google_calendar_destination VALUES ('work-dest','recorded_work','work-source',1)")
        source.execute(
            "INSERT INTO google_work_publication (id,work_id,destination_id,event_id,payload_json,state,etag) "
            "VALUES ('work-link','retained-work','work-dest','work-event','{}','saved','w1')"
        )
        source.execute(
            "INSERT INTO google_work_review (destination_id,started_at,sync_token,failure_count) "
            "VALUES ('work-dest',?,'retained-work-cursor',0)",
            (WHEN,),
        )
        source.execute(
            "INSERT INTO google_work_proposal "
            "(id,source_id,event_id,destination_id,batch_id,material_json,state,deleted) "
            "VALUES ('proposal','work-source','proposal-event','work-dest','batch','{}','pending',0)"
        )
        source.commit()
        names = [
            r[0]
            for r in source.execute(
                "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' "
                "AND name != 'alembic_version'"
            )
        ]
        columns = {
            name: ", ".join('"' + r[1] + '"' for r in source.execute(f'PRAGMA table_info("{name}")')) for name in names
        }
        before = {
            name: sorted(source.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        with closing(sqlite3.connect(copied)) as destination:
            source.backup(destination)
    run_on(copied, "-m", "alembic", "upgrade", "head")
    with closing(sqlite3.connect(copied)) as db:
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (HEAD,)
        assert {
            name: sorted(db.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        } == before
        assert db.execute("SELECT origin,conflict_json FROM google_plan_publication").fetchone() == ("native", None)
        assert db.execute("SELECT title FROM scheduled_session").fetchone() == (None,)


def test_google_plan_title_migration_recovers_copied_0024_accepted_stop_intent(tmp_path):
    import shutil

    source = tmp_path / "stop-source" / "db.sqlite"
    source.parent.mkdir()
    run_on(
        source,
        "-c",
        """
import sys
sys.path.insert(0, 'tests')
import json
from datetime import UTC, datetime
from pathlib import Path
from sqlalchemy import event
from sqlalchemy.exc import OperationalError
from fastapi.testclient import TestClient
from alembic import command
from alembic.config import Config
from test_google_calendar_api import QuietRuntime
from test_stop_review_67 import linked_start, prepare, preview, select_plan
from timetrace.config import settings
import timetrace.db.session as storage
import timetrace.services.multiple_timer_service as timers
from timetrace.main import create_daemon_app
settings.idle_detection_enabled = False
class Clock(datetime):
    instant = datetime(2025, 1, 1, 10, tzinfo=UTC)
    @classmethod
    def now(cls, tz=None): return cls.instant
timers.datetime = Clock
with TestClient(create_daemon_app(focus_runtime_factory=QuietRuntime)) as client:
    task = client.post('/api/tasks', json={'title': 'Preserve accepted Stop'}).json()
    plan = client.post('/scheduled-sessions', json={'task_id':task['id'],
        'start_time':'2025-01-01T10:00:00Z','end_time':'2025-01-01T11:00:00Z'}).json()
    timer = linked_start(client, task, plan)
    Clock.instant = datetime(2025, 1, 1, 10, 15, tzinfo=UTC)
    reviewed = prepare(client, timer)['timer']
    selected = select_plan(client, plan)
    approval = preview(client, reviewed, **selected)
    def disk_failure(connection):
        raise OperationalError('synthetic SQLite commit failure', {}, Exception('disk unavailable'))
    event.listen(storage.engine, 'commit', disk_failure)
    try:
        result = client.post('/timers/' + timer['id'] + '/stop-commit', json={
            'operation_id':'old-accepted-stop','review_id':reviewed['stop_review']['id'],
            'expected_revision':reviewed['revision'],'consent_token':approval['consent_token'],
            'policy':'fit',**selected})
        assert result.status_code == 409, result.text
    finally:
        event.remove(storage.engine, 'commit', disk_failure)
# Represent a real pre-title accepted intent at the filesystem boundary, retaining its hash.
import os
state_file = Path(os.environ['TIMETRACE_TIMER_STATE_FILE'])
state = json.loads(state_file.read_text())
intent = state['pending_operation']
assert intent['id'] == 'old-accepted-stop'
def old_shape(value):
    if isinstance(value, dict):
        return {k:old_shape(v) for k,v in value.items() if not (k == 'title' and v is None)}
    if isinstance(value, list): return [old_shape(v) for v in value]
    return value
intent = old_shape(intent)
result = old_shape(json.loads(intent['result_json']))
intent['result_json'] = json.dumps(result)
state['pending_operation'] = intent
state_file.write_text(json.dumps(state))
(settings.db_file.parent / 'expected-stop.json').write_text(json.dumps({'result':result,'hash':intent['payload_hash']}))
command.downgrade(Config('alembic.ini'), '0024_google_publication')
""",
    )
    copied = tmp_path / "stop-copy"
    shutil.copytree(source.parent, copied)
    run_on(
        copied / "db.sqlite",
        "-c",
        """
import json
from fastapi.testclient import TestClient
from timetrace.config import settings
from timetrace.main import create_daemon_app
expected = json.loads((settings.db_file.parent / 'expected-stop.json').read_text())
with TestClient(create_daemon_app()) as client:
    result = client.get('/operations/old-accepted-stop').json()
    assert result['status'] == 'finalized', result
    finalized = result['result']
    plan = finalized['schedule'].pop('parts')[0]
    assert finalized == expected['result']
    assert plan['revision'] == 4  # Linked start, Fit, then approved work association.
    assert client.get('/scheduled-sessions/' + plan['id']).json() == plan
    assert plan['original_start'] == '2025-01-01T10:00:00Z'
    work = client.get('/recorded-work/' + result['result']['recorded_work_ids'][0]).json()
    assert work['duration_seconds'] == 900 and work['scheduled_session_id'] == plan['id']
import sqlite3
with sqlite3.connect(settings.db_file) as db:
    assert db.execute('PRAGMA foreign_key_check').fetchall() == []
    saved_hash = db.execute("SELECT payload_hash FROM mutation_operation WHERE id='old-accepted-stop'").fetchone()[0]
    assert saved_hash == expected['hash']
""",
    )


def test_work_publication_migration_preserves_all_copied_0024_data(tmp_path):
    old, copied = tmp_path / "work-old.db", tmp_path / "work-copy.db"
    run_on(old, "-m", "alembic", "upgrade", "0024_google_publication")
    with closing(sqlite3.connect(old)) as source:
        seed_old(source)
        source.execute(
            "INSERT INTO google_calendar_source "
            "(id,account_id,calendar_id,name,access_role,selected,stale,failure_count) "
            "VALUES ('source','account-one','owned@example.test','Owned','owner',1,0,0)"
        )
        source.execute(
            "INSERT INTO google_calendar_destination (id,role,source_id,enabled) VALUES ('dest','plans','source',1)"
        )
        source.execute(
            "INSERT INTO google_plan_publication (id,plan_id,destination_id,event_id,payload_json,state) "
            "VALUES ('publication','native-plan','dest','event','{\"keep\":true}','uncertain')"
        )
        source.commit()
        names = [
            r[0]
            for r in source.execute(
                "SELECT name FROM sqlite_schema WHERE type='table' "
                "AND name NOT LIKE 'sqlite_%' AND name != 'alembic_version'"
            )
        ]
        columns = {
            name: ", ".join('"' + r[1] + '"' for r in source.execute(f'PRAGMA table_info("{name}")')) for name in names
        }
        before = {
            name: sorted(source.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        with closing(sqlite3.connect(copied)) as destination:
            source.backup(destination)
    run_on(copied, "-c", BOOT)
    with closing(sqlite3.connect(copied)) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (HEAD,)
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert {
            name: sorted(db.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        } == before
        assert db.execute("SELECT count(*) FROM google_work_publication").fetchone() == (0,)


def test_google_work_review_migration_preserves_copied_0025_publications_and_native_history(tmp_path):
    old, copied = tmp_path / "work-old.db", tmp_path / "work-copy.db"
    run_on(old, "-m", "alembic", "upgrade", "0025_google_work_publication")
    with closing(sqlite3.connect(old)) as source:
        seed_old(source)
        source.execute(
            "INSERT INTO google_calendar_connection (id,slot,account_id,email,paused,days_back,days_ahead) "
            "VALUES ('connection',1,'account-one','one@example.test',1,30,90)"
        )
        source.execute(
            "INSERT INTO google_calendar_source "
            "(id,account_id,calendar_id,name,access_role,selected,stale,failure_count) "
            "VALUES ('source','account-one','owned@example.test','Owned','owner',0,0,0)"
        )
        source.execute("INSERT INTO google_calendar_destination VALUES ('destination','recorded_work','source',1)")
        source.execute(
            "INSERT INTO google_plan_publication (id,plan_id,destination_id,event_id,payload_json,state) "
            "VALUES ('publication','retained-native-id','destination','provider-event',?, 'uncertain')",
            ('{"private": "keep"}',),
        )
        source.execute(
            "INSERT INTO google_work_publication (id,work_id,destination_id,event_id,payload_json,state) "
            "VALUES ('work-publication','retained-work','destination','work-event','{}','saved')"
        )
        source.commit()
        names = [
            r[0]
            for r in source.execute(
                "SELECT name FROM sqlite_schema WHERE type='table' "
                "AND name NOT LIKE 'sqlite_%' AND name != 'alembic_version'"
            )
        ]
        columns = {
            name: ", ".join('"' + r[1] + '"' for r in source.execute(f'PRAGMA table_info("{name}")')) for name in names
        }
        before = {
            name: sorted(source.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        with closing(sqlite3.connect(copied)) as destination:
            source.backup(destination)
    run_on(copied, "-c", BOOT)
    with closing(sqlite3.connect(copied)) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (HEAD,)
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert {
            name: sorted(db.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        } == before
        assert db.execute("SELECT count(*) FROM google_work_review").fetchone() == (0,)
        assert db.execute("SELECT count(*) FROM google_work_proposal").fetchone() == (0,)


def test_google_work_lifecycle_migration_preserves_all_copied_0027_columns_and_identities(tmp_path):
    old, copied = tmp_path / "lifecycle-old.db", tmp_path / "lifecycle-copy.db"
    run_on(old, "-m", "alembic", "upgrade", "0027_google_plan_sync")
    with closing(sqlite3.connect(old)) as source:
        seed_old(source)
        source.execute(
            "INSERT INTO google_calendar_source "
            "(id,account_id,calendar_id,name,access_role,selected,stale,failure_count) "
            "VALUES ('source','account-one','owned@example.test','Owned','owner',0,0,0)"
        )
        source.execute(
            "INSERT INTO google_calendar_destination (id,role,source_id,enabled) "
            "VALUES ('destination','recorded_work','source',1)"
        )
        source.execute(
            "INSERT INTO google_work_publication (id,work_id,destination_id,event_id,payload_json,state,etag) "
            "VALUES ('link','native-work','destination','event',?, 'saved','retained-etag')",
            ('{"summary":"Preserved title","description":"Preserved note"}',),
        )
        source.execute(
            "INSERT INTO google_work_proposal "
            "(id,source_id,event_id,destination_id,batch_id,material_json,state,deleted) "
            "VALUES ('proposal','source','other-event','destination','batch','{}','declined',0)"
        )
        source.commit()
        names = [
            r[0]
            for r in source.execute(
                "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' "
                "AND name!='alembic_version'"
            )
        ]
        columns = {
            name: ", ".join('"' + r[1] + '"' for r in source.execute(f'PRAGMA table_info("{name}")')) for name in names
        }
        before = {
            name: sorted(source.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        with closing(sqlite3.connect(copied)) as destination:
            source.backup(destination)
    run_on(copied, "-c", BOOT)
    with closing(sqlite3.connect(copied)) as db:
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == (HEAD,)
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert {
            name: sorted(db.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        } == before
        assert db.execute(
            "SELECT baseline_json,local_title,remote_json,mutation_json FROM google_work_publication"
        ).fetchall() == [(None, None, None, None)]
