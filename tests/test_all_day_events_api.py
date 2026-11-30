import sqlite3
from contextlib import closing

import pytest
from test_agenda_migration import run_on


def test_local_event_covers_its_dates_without_google(client):
    result = client.post(
        "/all-day-events",
        json={"title": "Conference", "start_date": "2026-06-01", "end_date": "2026-06-04"},
    )
    assert result.status_code == 201
    event = result.json()
    assert event["title"] == "Conference"
    assert event["start_date"] == "2026-06-01"
    assert event["end_date"] == "2026-06-04"

    def events(start, end):
        response = client.get("/all-day-events", params={"start": start, "end": end})
        assert response.status_code == 200
        return response.json()

    assert events("2026-06-03", "2026-06-04") == [event]
    assert events("2026-06-04", "2026-06-05") == []


def test_monthly_count_ignores_dates_that_do_not_exist(client):
    result = client.post(
        "/all-day-events",
        json={
            "title": "End of month",
            "start_date": "2026-01-31",
            "end_date": "2026-02-02",
            "repeat": {"frequency": "monthly", "count": 3},
        },
    )
    assert result.status_code == 201
    listed = client.get("/all-day-events", params={"start": "2026-01-01", "end": "2026-07-01"})
    assert [(event["start_date"], event["end_date"]) for event in listed.json()] == [
        ("2026-01-31", "2026-02-02"),
        ("2026-03-31", "2026-04-02"),
        ("2026-05-31", "2026-06-02"),
    ]


def _weekly(client):
    result = client.post(
        "/all-day-events",
        json={
            "title": "Recycling",
            "start_date": "2026-05-04",
            "end_date": "2026-05-05",
            "repeat": {"frequency": "weekly"},
        },
    )
    assert result.status_code == 201
    return _may(client)


def _may(client):
    result = client.get("/all-day-events", params={"start": "2026-05-01", "end": "2026-06-01"})
    assert result.status_code == 200
    return {event["start_date"]: event for event in result.json()}


def _change(client, event, fields, scope="this", action="edit"):
    return client.post(
        f"/all-day-events/{event['id']}/change",
        json={"revision": event["revision"], "scope": scope, "action": action, "fields": fields},
    )


def test_change_weekday_preserves_a_move_and_a_skip(client):
    dates = _weekly(client)
    moved = _change(client, dates["2026-05-18"], {"start_date": "2026-05-20"})
    assert moved.status_code == 200
    skipped = _change(client, _may(client)["2026-05-25"], {}, action="delete")
    assert skipped.status_code == 200
    result = _change(client, _may(client)["2026-05-11"], {"start_date": "2026-05-12"}, scope="following")
    assert result.status_code == 200
    assert list(_may(client)) == ["2026-05-04", "2026-05-12", "2026-05-20"]


def test_cadence_change_keeps_unmatched_move_without_canceling_new_slots(client):
    dates = _weekly(client)
    assert _change(client, dates["2026-05-18"], {"start_date": "2026-05-20", "notes": "On holiday week"}).is_success
    assert _change(client, _may(client)["2026-05-25"], {}, action="delete").is_success
    assert _change(
        client, _may(client)["2026-05-11"], {"repeat": {"frequency": "monthly"}}, scope="following"
    ).is_success
    assert list(_may(client)) == ["2026-05-04", "2026-05-11", "2026-05-20"]
    june = client.get("/all-day-events?start=2026-06-01&end=2026-07-01").json()
    assert [row["start_date"] for row in june] == ["2026-06-11"]
    moved = _may(client)["2026-05-20"]
    assert moved["notes"] == "On holiday week"
    assert _change(client, moved, {}, scope="following", action="delete").is_success
    assert list(_may(client)) == ["2026-05-04", "2026-05-11"]
    assert client.get("/all-day-events?start=2026-06-01&end=2026-07-01").json() == []


def test_restoring_cadence_reattaches_moves_and_skips_to_their_original_dates(client):
    dates = _weekly(client)
    assert _change(client, dates["2026-05-18"], {"start_date": "2026-05-20"}).is_success
    assert _change(client, _may(client)["2026-05-25"], {}, action="delete").is_success
    for cadence in ("monthly", "weekly"):
        result = _change(client, _may(client)["2026-05-11"], {"repeat": {"frequency": cadence}}, scope="following")
        assert result.status_code == 200 and result.json()["confirmation"] is None
    assert list(_may(client)) == ["2026-05-04", "2026-05-11", "2026-05-20"]


def test_moving_the_start_of_a_date_limited_series_previews_the_shorter_result(client):
    event = client.post(
        "/all-day-events",
        json={
            "title": "Short series",
            "start_date": "2026-05-04",
            "end_date": "2026-05-05",
            "repeat": {"frequency": "weekly", "until": "2026-05-25"},
        },
    ).json()
    result = _change(client, event, {"start_date": "2026-05-11", "end_date": "2026-05-12"}, scope="all")
    assert result.status_code == 200
    assert result.json()["confirmation"]
    assert result.json()["next_after"] == ["2026-05-11", "2026-05-18", "2026-05-25"]
    assert list(_may(client)) == ["2026-05-04", "2026-05-11", "2026-05-18", "2026-05-25"]


def test_scoped_rename_uses_original_slot_and_preserves_explicit_fields(client):
    dates = _weekly(client)
    assert _change(client, dates["2026-05-18"], {"start_date": "2026-05-06", "title": "Special recycling"}).is_success
    assert _change(
        client, _may(client)["2026-05-06"], {"title": "New title", "notes": "New notes"}, scope="following"
    ).is_success
    current = _may(client)
    assert current["2026-05-04"]["title"] == "Recycling"
    assert current["2026-05-11"]["title"] == "Recycling"
    assert current["2026-05-06"]["title"] == "Special recycling"
    assert current["2026-05-06"]["notes"] == "New notes"
    assert current["2026-05-25"]["title"] == "New title"
    assert _change(client, current["2026-05-06"], {}, scope="all", action="delete").is_success
    assert _may(client) == {}


def test_shortening_previews_removed_move_and_confirms_same_revision(client):
    dates = _weekly(client)
    assert _change(client, dates["2026-05-25"], {"start_date": "2026-05-23"}).is_success
    first = _may(client)["2026-05-04"]
    payload = {
        "revision": first["revision"],
        "scope": "all",
        "fields": {"repeat": {"frequency": "weekly", "count": 2}},
    }
    path = f"/all-day-events/{first['id']}/change"
    preview = client.post(path, json=payload).json()
    assert preview["confirmation"]
    assert preview["next_after"] == ["2026-05-04", "2026-05-11"]
    assert preview["removed_later_starts"][:2] == ["2026-05-18", "2026-06-01"]
    assert [row["start_date"] for row in preview["removed_exceptions"]] == ["2026-05-23"]
    assert "2026-05-23" in _may(client)  # Closing the preview does not save anything.
    result = client.post(path, json=payload | {"confirmation": preview["confirmation"]})
    assert result.status_code == 200 and result.json()["confirmation"] is None
    assert list(_may(client)) == ["2026-05-04", "2026-05-11"]
    assert client.post(path, json=payload | {"confirmation": preview["confirmation"]}).status_code == 409


@pytest.mark.parametrize(
    ("start", "end", "repeat", "window", "expected"),
    [
        (
            "2026-03-07",
            "2026-03-09",
            {"frequency": "daily", "until": "2026-03-08"},
            ("2026-03-09", "2026-03-10"),
            [("2026-03-08", "2026-03-10")],
        ),
        (
            "2024-02-29",
            "2024-03-01",
            {"frequency": "yearly", "count": 2},
            ("2028-02-28", "2028-03-02"),
            [("2028-02-29", "2028-03-01")],
        ),
        ("2024-02-29", "2024-03-01", {"frequency": "yearly", "count": 2}, ("2032-02-28", "2032-03-02"), []),
    ],
)
def test_repeat_end_limits_slot_starts_not_display_dates(client, start, end, repeat, window, expected):
    result = client.post(
        "/all-day-events",
        json={
            "title": "Repeat",
            "start_date": start,
            "end_date": end,
            "repeat": repeat,
        },
    )
    assert result.status_code == 201
    listed = client.get("/all-day-events", params=dict(zip(("start", "end"), window, strict=True)))
    assert [(row["start_date"], row["end_date"]) for row in listed.json()] == expected


def test_invalid_date_edit_does_not_change_series(client):
    item = _weekly(client)["2026-05-04"]
    assert _change(client, item, {"end_date": "2026-05-04"}, scope="all").status_code == 400
    assert _may(client)["2026-05-04"] == item


@pytest.mark.parametrize("upgrade", [False, True])
def test_local_events_survive_daemon_restart_on_migrated_database(tmp_path, upgrade):
    db = tmp_path / "events.db"
    if upgrade:
        run_on(db, "-m", "alembic", "upgrade", "0033_goal_direction")
        with closing(sqlite3.connect(db)) as original:
            original.execute(
                "INSERT INTO task (id,title,status,created_at) VALUES ('keep','Keep','To Do', '2020-01-01')"
            )
            original.commit()
            copy = tmp_path / "copy.db"
            with closing(sqlite3.connect(copy)) as target:
                original.backup(target)
        db = copy
    run_on(
        db,
        "-c",
        """
from fastapi.testclient import TestClient
from timetrace.main import create_daemon_app
with TestClient(create_daemon_app()) as client:
    event = client.post('/all-day-events', json={
        'title': 'Persist', 'start_date': '2026-05-04', 'end_date': '2026-05-05',
        'repeat': {'frequency': 'weekly'},
    })
    assert event.status_code == 201, event.text
    rows = client.get('/all-day-events?start=2026-05-11&end=2026-05-12').json()
    target = rows[0]
    assert client.post('/all-day-events/' + target['id'] + '/change', json={
        'revision': target['revision'], 'fields': {'start_date': '2026-05-12'},
    }).is_success
""",
    )
    run_on(
        db,
        "-c",
        """
from fastapi.testclient import TestClient
from timetrace.main import create_daemon_app
with TestClient(create_daemon_app()) as client:
    rows = client.get('/all-day-events?start=2026-05-11&end=2026-05-13').json()
    assert [(r['title'], r['start_date']) for r in rows] == [('Persist', '2026-05-12')]
    assert client.get('/timers').json()['timers'] == []
    assert client.get('/sessions').json() == []
""",
    )
    if upgrade:
        with closing(sqlite3.connect(db)) as upgraded:
            assert upgraded.execute("SELECT title FROM task WHERE id = 'keep'").fetchone() == ("Keep",)
