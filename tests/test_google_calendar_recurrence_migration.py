"""Final 0028-through-0031 upgrades to 0032, seeded preservation and a single fresh migration head."""

import sqlite3
from contextlib import closing

import pytest
from test_agenda_migration import END, TASK, WHEN, run_on, seed_old


@pytest.mark.parametrize(
    "old_revision",
    [
        "0028_google_work_lifecycle",
        "0029_google_plan_occurrences",
        "0030_google_plan_scope_overlays",
        "0031_google_plan_series",
    ],
)
def test_occurrence_migration_preserves_copied_pre_occurrence_database(tmp_path, old_revision):
    old, copy = tmp_path / "before.db", tmp_path / "copy.db"
    run_on(old, "-m", "alembic", "upgrade", old_revision)
    with closing(sqlite3.connect(old)) as source:
        seed_old(source)
        source.execute(
            "INSERT INTO scheduled_session "
            "(id, task_id, original_start, original_end, start_time, end_time, tags, notes, title, revision) "
            "VALUES ('saved-plan', ?, ?, ?, ?, ?, 'native', 'Preserve note', 'Preserve title', 4)",
            (TASK, WHEN, END, WHEN, END),
        )
        source.execute(
            "INSERT INTO google_calendar_source (id,account_id,calendar_id,name,access_role,selected,stale,sync_token) "
            "VALUES ('source','account','calendar','Plans','owner',0,0,'private-progress')"
        )
        source.execute(
            "INSERT INTO google_calendar_destination (id,role,source_id,enabled) "
            "VALUES ('destination','plans','source',0)"
        )
        source.execute(
            "INSERT INTO google_plan_publication (id,plan_id,destination_id,event_id,payload_json,state,origin) "
            "VALUES ('publication','saved-plan','destination','event','{}','saved','native')"
        )
        source.execute(
            "INSERT INTO google_work_publication "
            "(id,work_id,destination_id,event_id,payload_json,state,etag,"
            "baseline_json,local_title,remote_json,mutation_json) "
            "VALUES ('work-link','retained-work','destination','work-event','{}','uncertain_update','work-etag',"
            '\'{"notes":"baseline"}\',\'Retain title\',\'{"notes":"remote"}\',\'{"action":"edit"}\')'
        )
        if old_revision != "0028_google_work_lifecycle":
            source.execute(
                "INSERT INTO google_plan_occurrence "
                "(id,destination_id,event_id,master_id,anchor,event_json,master_json,plan_id,local_only) "
                "VALUES ('captured','destination','event','master',?,'{}','{}','saved-plan',1)",
                (WHEN,),
            )
        if old_revision in ("0030_google_plan_scope_overlays", "0031_google_plan_series"):
            source.execute(
                "INSERT INTO google_plan_scope_overlay "
                "(id,destination_id,master_id,provider_cutoff,native_task_id,native_cutoff,changes_json,reset) "
                "VALUES ('private-policy','destination','master',?,'series',?,'{\"title\":\"Private\"}',0)",
                (WHEN, WHEN),
            )
        source.execute(
            "INSERT INTO session "
            "(id,task_id,start_time,end_time,duration_seconds,kind,provenance,scheduled_session_id,revision) "
            "VALUES ('native-work',?,?,?,3600,'recorded_work','manual','saved-plan',2)",
            (TASK, WHEN, END),
        )
        if old_revision == "0031_google_plan_series":
            source.execute(
                "INSERT INTO google_plan_series "
                "(id,task_id,destination_id,event_id,payload_json,native_json,mutation_json,state) "
                "VALUES ('master','series','destination','master-event','{}','{}','{}','update_uncertain')"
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
            name: ",".join('"' + row[1] + '"' for row in source.execute(f'PRAGMA table_info("{name}")'))
            for name in names
        }
        before = {
            name: sorted(source.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        with closing(sqlite3.connect(copy)) as target:
            source.backup(target)
    run_on(copy, "-m", "alembic", "upgrade", "head")
    with closing(sqlite3.connect(copy)) as target:
        assert target.execute("PRAGMA foreign_key_check").fetchall() == []
        assert target.execute("SELECT version_num FROM alembic_version").fetchall() == [
            ("0032_google_calendar_actions",)
        ]
        assert target.execute("SELECT COUNT(*) FROM google_plan_series").fetchone() == (
            1 if old_revision == "0031_google_plan_series" else 0,
        )
        assert target.execute("SELECT COUNT(*) FROM google_calendar_action").fetchone() == (0,)
        if old_revision in ("0030_google_plan_scope_overlays", "0031_google_plan_series"):
            assert target.execute("SELECT local_only FROM google_plan_scope_overlay").fetchall() == [(1,)]
        else:
            assert target.execute("SELECT COUNT(*) FROM google_plan_scope_overlay").fetchone() == (0,)
        after = {
            name: sorted(target.execute(f'SELECT {columns[name]} FROM "{name}"').fetchall(), key=repr) for name in names
        }
        assert after == before
    run_on(
        copy,
        "-c",
        """
from fastapi.testclient import TestClient
from timetrace.main import create_daemon_app
with TestClient(create_daemon_app()) as client:
    assert client.get('/health').json()['status'] == 'ok'
    assert client.get('/google-calendar/recurring-plans').json() == {'occurrences': []}
    assert client.get('/scheduled-sessions/saved-plan').json()['title'] == 'Preserve title'
""",
    )


def test_occurrence_migration_fresh_chain_has_foreign_keys_and_default_policy(tmp_path):
    fresh = tmp_path / "fresh.db"
    run_on(fresh, "-m", "alembic", "upgrade", "head")
    with closing(sqlite3.connect(fresh)) as db:
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert db.execute("SELECT version_num FROM alembic_version").fetchone() == ("0032_google_calendar_actions",)
        db.execute(
            "INSERT INTO google_calendar_source (id,account_id,calendar_id,name,access_role,selected,stale) "
            "VALUES ('source','account','calendar','Plans','owner',0,0)"
        )
        db.execute(
            "INSERT INTO google_calendar_destination (id,role,source_id,enabled) "
            "VALUES ('destination','plans','source',0)"
        )
        db.execute(
            "INSERT INTO google_plan_occurrence "
            "(id,destination_id,event_id,master_id,event_json,master_json) "
            "VALUES ('occurrence','destination','event','master','{}','{}')"
        )
        assert db.execute("SELECT local_only,plan_id FROM google_plan_occurrence").fetchone() == (0, None)
