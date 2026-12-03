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
        yield client


def test_title_tiers_typo_literal_and_unicode_are_complete_before_limit(launcher_client):
    client = launcher_client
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
