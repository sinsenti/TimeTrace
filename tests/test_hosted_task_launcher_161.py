"""Task to time uses the same public ranking contract on SQLite and PostgreSQL."""

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_task_management import runtime_url as runtime_url
from test_hosted_task_management import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import Task
from timetrace.db.session import get_session
from timetrace.hosted import create_hosted_app
from timetrace.main import create_daemon_app


@pytest.fixture(params=["sqlite", "postgres"])
def launcher_client(request, db):
    if request.param == "postgres":
        url = request.getfixturevalue("runtime_url")
        engine = request.getfixturevalue("pg_engine")
        app = create_hosted_app(url, workspace_ui=True)
    else:
        engine = db.get_bind()
        app = create_daemon_app()

        def session():
            with Session(engine) as connection:
                yield connection

        app.dependency_overrides[get_session] = session
    with Session(engine) as seed:
        seed.add_all([Task(title=title) for title in ["Reading", "READ", "Notes on read", "100%_complete", "Straße"]])
        seed.commit()
    with TestClient(app) as client:
        yield client, engine


def test_title_tiers_typo_literal_and_unicode_are_complete_before_limit(launcher_client):
    client, seed_engine = launcher_client
    for query, expected in [
        ("read", [("READ", "exact"), ("Reading", "prefix"), ("Notes on read", "contains")]),
        ("raeding", [("Reading", "fuzzy")]),
        ("%_", [("100%_complete", "contains")]),
        ("STRASSE", [("Straße", "exact")]),
        ("nothing-matches", []),
    ]:
        response = client.get("/api/tasks/launcher", params={"q": query, "limit": 3})
        assert response.status_code == 200, response.text
        assert [(row["title"], row["match_kind"]) for row in response.json()["suggestions"]] == expected


def test_empty_search_uses_real_schedule_and_recent_union_work_with_browser_zone_warning(launcher_client, monkeypatch):
    from datetime import UTC, datetime, timedelta

    from timetrace.core.timezones import _reset_caches
    from timetrace.db.models import ScheduledSession
    from timetrace.db.models import Session as Work

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            value = datetime(2026, 12, 3, 12, tzinfo=UTC)
            return value.astimezone(tz) if tz else value.replace(tzinfo=None)

    monkeypatch.setenv("TZ", "UTC")
    _reset_caches()
    monkeypatch.setattr("timetrace.services.task_launcher_service.datetime", Clock)
    client, seed_engine = launcher_client
    # Public creation remains the normal path; seed just the controlled synthetic evidence.
    owners = {}
    for title, priority in [
        ("Zulu current", "low"),
        ("Zulu soon", "low"),
        ("Zulu worked", "high"),
        ("Alpha high", "high"),
    ]:
        read = client.get("/api/tasks?status=all")
        response = client.post(
            "/api/tasks",
            json={"title": title, "priority": priority},
            headers={"If-Match": read.headers["etag"]} if "etag" in read.headers else {},
        )
        assert response.status_code == 201, response.text
        owners[title] = response.json()["id"]
    # The fixture exposes only public API reads; route dependency sessions are the fixture input seam.
    now = datetime(2026, 12, 3, 12)
    with Session(seed_engine) as seed:
        for title, start, end in [
            ("Zulu current", now - timedelta(minutes=10), now + timedelta(minutes=10)),
            ("Zulu soon", now + timedelta(minutes=20), now + timedelta(minutes=40)),
        ]:
            seed.add(
                ScheduledSession(
                    task_id=owners[title], start_time=start, end_time=end, original_start=start, original_end=end
                )
            )
        for start, end in [
            (now - timedelta(days=1, hours=3), now - timedelta(days=1, hours=1)),
            (now - timedelta(days=1, hours=2), now - timedelta(days=1)),
        ]:
            seed.add(
                Work(
                    task_id=owners["Zulu worked"],
                    start_time=start,
                    end_time=end,
                    duration_seconds=int((end - start).total_seconds()),
                    kind="recorded_work",
                    provenance="manual",
                )
            )
        seed.commit()
    response = client.get("/api/tasks/launcher", params={"limit": 4, "timezone": "America/Los_Angeles"})
    assert response.status_code == 200, response.text
    result = response.json()
    assert [row["title"] for row in result["suggestions"]] == ["Zulu current", "Zulu soon", "Zulu worked", "Alpha high"]
    assert [row["scheduled_state"] for row in result["suggestions"]] == ["now", "soon", None, None]
    assert result["suggestions"][2]["recorded_hours"] == 3
    assert result["timezone"] == "UTC"
    assert result["warnings"] == ["Recorded-time ranking uses the daemon timezone, not the requested browser timezone."]
    _reset_caches()


def test_filtered_tiers_preserve_parent_completion_flags_literal_tags_and_full_identity(launcher_client):
    client, _engine = launcher_client

    def write(path, body):
        read = client.get("/api/tasks?status=all")
        response = client.post(
            path, json=body, headers={"If-Match": read.headers["etag"]} if "etag" in read.headers else {}
        )
        assert response.status_code == 201, response.text
        return response.json()

    write("/api/tasks/statuses", {"name": "Shelved", "is_completed": True})
    parent = write("/api/tasks", {"title": "Parent"})
    expected = write(
        "/api/tasks", {"title": "READ", "priority": "low", "tags": "Study%_work", "parent_id": parent["id"]}
    )
    done = write(
        "/api/tasks", {"title": "Reading shelved", "priority": "low", "tags": "Study%_work", "status": "Shelved"}
    )
    write("/api/tasks", {"title": "Reading high", "priority": "high", "tags": "Study%_work"})
    params = {"q": "read", "view": "priority", "priority": "low", "tag_contains": "%_", "limit": 1}
    response = client.get("/api/tasks/launcher", params=params)
    assert response.status_code == 200, response.text
    rows = response.json()["suggestions"]
    assert [(row["id"], row["match_kind"], row["parent_title"]) for row in rows] == [
        (expected["id"], "exact", "Parent")
    ]
    response = client.get("/api/tasks/launcher", params={**params, "include_completed": True, "limit": 50})
    assert response.status_code == 200, response.text
    assert [(row["id"], row["completed"]) for row in response.json()["suggestions"]] == [
        (expected["id"], False),
        (done["id"], True),
    ]
    for params in [{"limit": 51}, {"q": "x" * 201}, {"view": "unknown"}, {"priority": "unknown"}]:
        assert client.get("/api/tasks/launcher", params=params).status_code == 422


def test_unicode_words_and_edit_thresholds_keep_lossless_fuzzy_candidates(launcher_client):
    client, engine = launcher_client
    with Session(engine) as seed:
        seed.add_all(
            [Task(title=title) for title in ["Notes\u00a0Reading", "Rexd", "ŉotes", "abcdef", "ab", "Άλφα", "ﬃ"]]
        )
        seed.commit()
    for query, title, kind in [
        ("raeding", "Notes\u00a0Reading", "fuzzy"),
        ("red", "Rexd", "fuzzy"),
        ("ʼNOTES", "ŉotes", "exact"),
        ("abXYef", "abcdef", "fuzzy"),
        ("ΆΛΦΑ", "Άλφα", "exact"),
        ("FFI", "ﬃ", "exact"),
    ]:
        response = client.get("/api/tasks/launcher", params={"q": query, "limit": 50})
        assert response.status_code == 200, response.text
        assert (title, kind) in [(row["title"], row["match_kind"]) for row in response.json()["suggestions"]]
    rows = client.get("/api/tasks/launcher", params={"q": "ac"}).json()["suggestions"]
    assert "ab" not in [row["title"] for row in rows]  # no fuzzy tier below three characters


def test_long_saved_title_remains_searchable_without_an_index_size_rejection(launcher_client):
    client, _engine = launcher_client
    read = client.get("/api/tasks?status=all")
    import string
    from random import Random

    suffix = "".join(Random(161).choices(string.ascii_letters + string.digits, k=4000))
    response = client.post(
        "/api/tasks",
        json={"title": "Notes " + suffix},
        headers={"If-Match": read.headers["etag"]} if "etag" in read.headers else {},
    )
    assert response.status_code == 201, response.text
    saved = response.json()
    response = client.get("/api/tasks/launcher", params={"q": "notes", "limit": 50})
    assert response.status_code == 200, response.text
    assert saved["id"] in [row["id"] for row in response.json()["suggestions"]]
