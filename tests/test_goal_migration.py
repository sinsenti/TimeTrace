"""Normal 0019 -> 0020 upgrade of consistently copied synthetic rich state."""

import shutil
from pathlib import Path

import pytest
from process_test_support import environment, run
from test_saved_correction_migration import OLD_SETUP, UPGRADE, verify_two_startups


def test_goal_history_context_and_receipts_are_append_only_in_a_real_migrated_database(tmp_path):
    env = environment(tmp_path)
    env["TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED"] = "false"
    script = """
import os,sqlite3
from fastapi.testclient import TestClient
from timetrace.main import create_daemon_app
with TestClient(create_daemon_app()) as c:
 r=c.post('/goals',json={'operation_id':'append-only-goal','owner_kind':'global','cadence':'day','target_seconds':3600})
 assert r.status_code==201,r.text
with sqlite3.connect(os.environ['TIMETRACE_DB_FILE']) as db:
 for table,field in [('goal_settings_version','id'),('goal_reporting_context','id'),
                     ('goal_settings_receipt','operation_id')]:
  for statement in ['UPDATE '+table+' SET '+field+'='+field,'DELETE FROM '+table]:
   try: db.execute(statement)
   except sqlite3.IntegrityError: db.rollback()
   else: raise AssertionError('History/receipt was mutable: '+statement)
 for target in (0,-1,float('inf')):
  try:
   db.execute('''INSERT INTO goal_settings_version
    (id,goal_id,revision,effective_period_start,context_revision,target_seconds,enabled,
     include_descendants,timezone,first_day_of_week,start_date)
    SELECT 'invalid-version',goal_id,revision+1,effective_period_start,context_revision,?,enabled,
     include_descendants,timezone,first_day_of_week,start_date FROM goal_settings_version''',(target,))
  except sqlite3.IntegrityError: db.rollback()
  else: raise AssertionError('Invalid persisted target was accepted')
 assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
 assert db.execute('PRAGMA foreign_key_check').fetchall()==[]
"""
    run(script, env)


def test_copied_pre_direction_goals_keep_history_and_receipts_after_upgrade_and_restart(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    run(
        """
import json, os, sqlite3
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from timetrace.main import create_daemon_app

command.upgrade(Config('alembic.ini'), '0032_google_calendar_actions')
c = TestClient(create_daemon_app())
task = c.post('/api/tasks', json={'title': 'Migrated task'}).json()['id']
create = dict(operation_id='old-create', owner_kind='task', task_id=task, cadence='day', enabled=True,
              target_seconds=600.0, include_descendants=False, start_date=None, timezone=None, first_day_of_week=None)
edit = dict(goal_id='old-goal', operation_id='old-edit', expected_revision=1, target_seconds=1200.0)
with sqlite3.connect(os.environ['TIMETRACE_DB_FILE']) as db:
    db.execute("INSERT INTO goal_definition VALUES ('old-goal', ?, 'day', 2)", (task,))
    db.execute("INSERT INTO goal_reporting_context VALUES "
               "('context', 1, 'UTC', 1, '2000-01-03T00:00:00+00:00', '2000-01-03', '2000-01-03')")
    for id_, revision, day, target in [('old-v1', 1, '2000-01-03', 600), ('old-v2', 2, '2000-01-04', 1200)]:
        db.execute("INSERT INTO goal_settings_version VALUES (?, 'old-goal', ?, ?, 1, ?, 1, 0, 'UTC', 1, NULL)",
                   (id_, revision, day, target))
    db.executemany('INSERT INTO goal_settings_receipt VALUES (?, ?, ?)', [
        ('old-create', json.dumps(create, separators=(',', ':')), '{"id":"old-goal","revision":1,"warnings":[]}'),
        ('old-edit', json.dumps(edit, sort_keys=True), '{"id":"old-goal","revision":2}'),
    ])
""",
        environment(source),
    )
    target = tmp_path / "copy"
    shutil.copytree(source, target)
    script = """
import os
from fastapi.testclient import TestClient
from timetrace.main import create_daemon_app
with TestClient(create_daemon_app()) as c:
    for date, target, version in [('2000-01-03', 600, 1), ('2000-01-04', 1200, 2)]:
        historical = c.get('/goals', params={'period_start': date}).json()['goals'][0]
        assert (historical['id'], historical['direction'], historical['target_seconds'],
                historical['settings_revision'], historical['context_revision']) == (
            'old-goal', 'at_least', target, version, 1)
    assert c.post('/goals', json={'operation_id': 'old-create', 'owner_kind': 'task', 'task_id': historical['task_id'],
                                 'cadence': 'day', 'target_seconds': 600}).json() == {
        'id': 'old-goal', 'revision': 1, 'warnings': []}
    assert c.put('/goals/old-goal', json={'operation_id': 'old-edit', 'expected_revision': 1,
                                         'target_seconds': 1200}).json() == {'id': 'old-goal', 'revision': 2}
    if os.environ.get('EDIT_DIRECTION'):
        response = c.put('/goals/old-goal', json={'operation_id': 'new-edit', 'expected_revision': 2,
                                                 'direction': 'at_most', 'target_seconds': 0})
        assert response.status_code == 200, response.text
    current = c.get('/goals').json()['goals'][0]
    assert (current['direction'], current['target_seconds'], current['revision']) == ('at_most', 0, 3)
"""
    run(script, {**environment(target), "EDIT_DIRECTION": "1"})
    run(script, environment(target))


@pytest.mark.parametrize("old_phase", ["pre_db", "post_db"])
def test_copied_0019_db_stopped_timer_and_old_receipt_preserve_all_content_twice(tmp_path, old_phase):
    source = tmp_path / "source"
    source.mkdir()
    env = environment(source)
    env["OLD_PHASE"] = old_phase
    env["OLD_STEP_FIXTURE"] = str(Path(__file__).parent / "fixtures" / "timer_step_v1_7a3a37e.json")
    seed = OLD_SETUP.replace("command.upgrade(cfg,'0017_timer_receipts')", "command.upgrade(cfg,'0019_timer_focus')")
    seed = seed.replace(
        "    db.commit()\n    result=semantic(db)",
        """
    from timetrace.db.models import WorkCorrection, TimerNotification
    db.add(WorkCorrection(operation_id='synthetic-past-correction', source_identity='/recorded-work/'+manual.id,
        source_work_id=manual.id, source_revision=1, before_json=manual.model_dump_json(),
        results_json=json.dumps([{'work_id':manual.id,'rating_source_work_id':manual.id}]),
        cutoff='2026-11-22T12:00:00+00:00', action='synthetic-retained-history'))
    db.add(TimerNotification(id='synthetic-cancelled-notice',timer_id=timer_id,kind='two_hour',generation=0,
        due_at='2026-11-22T16:00:00+00:00',status='cancelled',channel='in_app',acknowledged=True))
    db.commit()
    result=semantic(db)""",
    )
    run(seed, env)
    target = tmp_path / "copy"
    shutil.copytree(source, target)  # Source process has exited before any file is copied.
    verify = UPGRADE.replace(
        "    assert c.get('/health').status_code==200",
        """
    assert c.get('/health').status_code==200
    assert c.get('/goals').json()=={'goals':[]}
    assert c.get('/goals?include_disabled=true').json()=={'goals':[]}""",
    )
    verify_two_startups(verify, environment(target))
