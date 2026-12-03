"""Local #143 qualification: real all-day routes, migrations and built React on PostgreSQL."""

from datetime import datetime
from pathlib import Path
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy.exc import DBAPIError
from sqlmodel import Session, create_engine, text
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.hosted import HOSTED_REVISION
from timetrace.db.hosted_migrate import migrate_hosted
from timetrace.db.models import Session as Work
from timetrace.db.models import Task
from timetrace.hosted import create_hosted_app


@pytest.fixture
def event_runtime_url(pg_engine):
    migrate_hosted(pg_engine.url)
    role = f"events_143_{uuid4().hex}"
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        conn.exec_driver_sql(
            f"CREATE ROLE {role} LOGIN PASSWORD 'synthetic-only' "
            "NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS"
        )
        conn.exec_driver_sql(f"GRANT USAGE ON SCHEMA {schema} TO {role}")
        conn.exec_driver_sql(f"GRANT SELECT ON ALL TABLES IN SCHEMA {schema} TO {role}")
        conn.exec_driver_sql(f"GRANT INSERT, UPDATE, DELETE ON {schema}.local_all_day_event TO {role}")
    try:
        yield pg_engine.url.set(username=role, password="synthetic-only")
    finally:
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"DROP OWNED BY {role}")
            conn.exec_driver_sql(f"DROP ROLE {role}")


def events(app, start="2026-03-01", end="2026-04-01"):
    result = app.get("/all-day-events", params={"start": start, "end": end})
    assert result.status_code == 200, result.text
    return result.json()


def change(app, event, *, fields=None, scope="this", action="edit", confirmation=None):
    return app.post(
        f"/all-day-events/{event['id']}/change",
        json={
            "revision": event["revision"],
            "fields": fields or {},
            "scope": scope,
            "action": action,
            "confirmation": confirmation,
        },
    )


def report(app):
    response = app.post(
        "/analytics/query",
        json={
            "timezone": "America/Los_Angeles",
            "query": {
                "source": "recorded_work",
                "measure": "elapsed_recorded_time",
                "date_range": {"preset": "custom", "start_date": "2026-03-01", "end_date": "2026-03-31"},
                "group_by": [],
            },
        },
    )
    assert response.status_code == 200, response.text
    result = response.json()
    result["meta"].pop("elapsed_ms", None)
    assert result["meta"].pop("measurement_at")
    return result


def test_event_crud_exceptions_revision_and_work_exclusion(event_runtime_url):
    with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as app:
        baseline = report(app)
        result = app.post(
            "/all-day-events",
            json={
                "title": "Field trip",
                "notes": "Synthetic",
                "start_date": "2026-03-07",
                "end_date": "2026-03-10",
                "repeat": {"frequency": "weekly", "count": 4},
            },
        )
        assert result.status_code == 201, result.text
        original = events(app)
        assert [row["start_date"] for row in original] == ["2026-03-07", "2026-03-14", "2026-03-21", "2026-03-28"]
        # Half-open DATE overlap, not midnight instants or local-day slicing.
        assert events(app, "2026-03-09", "2026-03-10") == [original[0]]
        assert events(app, "2026-03-10", "2026-03-11") == []
        assert change(app, original[1], fields={"start_date": "2026-03-16", "notes": "Moved"}).status_code == 200
        assert change(app, original[2], action="delete").status_code == 409
        current = events(app)
        assert change(app, current[2], action="delete").status_code == 200
        current = events(app)
        assert change(app, current[0], fields={"title": "Coastal trip"}, scope="all").status_code == 200
        current = events(app)
        assert [row["start_date"] for row in current] == ["2026-03-07", "2026-03-16", "2026-03-28"]
        assert current[1]["end_date"] == "2026-03-19"
        assert current[1]["notes"] == "Moved"
        assert report(app) == baseline
        assert app.get("/agenda?start=2026-03-01T00:00:00Z&end=2026-04-01T00:00:00Z").json()["items"] == []
    with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as replacement:
        assert events(replacement) == current
        assert change(replacement, current[-1], action="delete", scope="following").status_code == 200
        remaining = events(replacement)
        assert len(remaining) == 2
        preview = change(replacement, remaining[0], fields={"repeat": None}, scope="all").json()
        assert preview["confirmation"]
        assert events(replacement) == remaining
        confirmed = change(
            replacement, remaining[0], fields={"repeat": None}, scope="all", confirmation=preview["confirmation"]
        )
        assert confirmed.status_code == 200
        assert len(events(replacement)) == 1
        assert change(replacement, events(replacement)[0], action="delete", scope="all").status_code == 200
        assert events(replacement) == []
        assert report(replacement) == baseline
    runtime = create_engine(event_runtime_url)
    try:
        with runtime.connect() as conn:
            assert conn.scalar(text("SELECT count(*) FROM session")) == 0
            assert conn.scalar(text("SELECT count(*) FROM scheduled_session")) == 0
        for statement in (
            "INSERT INTO task (id) VALUES ('forbidden')",
            "DELETE FROM session",
            "CREATE TABLE forbidden (id int)",
        ):
            with pytest.raises(DBAPIError), runtime.begin() as conn:
                conn.execute(text(statement))
    finally:
        runtime.dispose()


def test_event_invalid_writes_and_local_only_capability(event_runtime_url):
    with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as app:
        for start, end in (("2026-03-08", "2026-03-08"), ("2026-03-08T01:00:00Z", "2026-03-09")):
            assert (
                app.post("/all-day-events", json={"title": "Invalid", "start_date": start, "end_date": end}).status_code
                == 422
            )
        assert app.get("/all-day-events?start=2026-03-08&end=2026-03-08").status_code == 400
        assert app.get("/all-day-events?start=2026-03-08&end=2028-03-08").status_code == 400
        assert events(app) == []
        assert app.post("/all-day-events/invalid/change", json={"revision": 1}).status_code == 404
        assert app.get("/google-calendar/status").status_code == 404
        window = {"start": "2026-03-01T00:00:00Z", "end": "2026-04-01T00:00:00Z"}
        before = app.get("/agenda", params=window).json()["items"]
        assert before == []
        before_report = report(app)
        assert before_report["meta"]["cohort_count"] == 0
        assert before_report["total"] == 0
        # #146 mounts reviewed recording on this enabled composition; malformed input must not write.
        assert app.post("/recorded-work", json={}).status_code == 422
        assert app.get("/agenda", params=window).json()["items"] == before
        after_report = report(app)
        assert after_report["meta"]["cohort_count"] == 0
        assert after_report["total"] == 0
    with TestClient(create_hosted_app(event_runtime_url)) as default:
        assert default.get("/all-day-events?start=2026-03-01&end=2026-04-01").status_code == 404
        assert default.post("/all-day-events", json={}).status_code == 404
        assert default.get("/all-day-events-preview").status_code == 404
        assert default.post("/recorded-work", json={}).status_code == 404


def test_event_migration_upgrades_frozen_workspace_without_changing_history(pg_engine):
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "src/timetrace/db/hosted_migrations"))
    with pg_engine.begin() as conn:
        config.attributes["connection"] = conn
        command.upgrade(config, "0002_hosted_workspace_reads")
        with Session(conn) as seed:
            seed.add(Task(id="keep", title="Keep"))
            seed.flush()
            seed.add(
                Work(
                    id="history",
                    task_id="keep",
                    start_time=datetime(2020, 1, 1),
                    end_time=datetime(2020, 1, 1, 1),
                    duration_seconds=3600,
                    kind="recorded_work",
                    provenance="manual",
                )
            )
            seed.commit()
        before = conn.execute(text("SELECT * FROM session")).all()
    migrate_hosted(pg_engine.url)
    migrate_hosted(pg_engine.url)
    with pg_engine.connect() as conn:
        assert conn.execute(text("SELECT * FROM session")).all() == before
        assert conn.scalar(text("SELECT title FROM task WHERE id='keep'")) == "Keep"
        assert conn.scalar(text("SELECT count(*) FROM local_all_day_event")) == 0
        assert conn.scalar(text("SELECT version_num FROM timetrace_hosted_version")) == HOSTED_REVISION


def test_all_day_shell_only_advertises_supported_workflow(event_runtime_url, tmp_path, monkeypatch):
    from timetrace.interfaces.api.routers import web

    assets = tmp_path / "react-agenda"
    assets.mkdir()
    (assets / "index.html").write_text(
        '<html><head></head><body><script src="/static/js/multiple_timers.js"></script></body></html>'
    )
    monkeypatch.setattr(web, "STATIC_DIR", str(tmp_path))
    with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as app:
        shell = app.get("/all-day-events-preview")
        assert shell.status_code == 200
        assert 'name="timetrace-workspace" content="hosted-native-plans"' in shell.text
        assert "multiple_timers.js" in shell.text
        assert app.get("/calendar-preview").status_code == 200


def test_event_competing_writers_use_revision_compare_and_swap(event_runtime_url):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as app:
        event = app.post(
            "/all-day-events", json={"title": "Original", "start_date": "2026-03-07", "end_date": "2026-03-08"}
        ).json()
    barrier = Barrier(2)

    def edit(title):
        with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as app:
            barrier.wait(timeout=10)
            result = change(app, event, fields={"title": title})
            return title, result.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(edit, ["One", "Two"]))
    assert sorted(status for _, status in results) == [200, 409]
    winner = next(title for title, status in results if status == 200)
    with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as app:
        saved = events(app)
        assert len(saved) == 1 and saved[0]["title"] == winner and saved[0]["revision"] == 2


@pytest.mark.parametrize("zone", ["America/Los_Angeles", "Pacific/Kiritimati"])
def test_built_all_day_browser_crud_exceptions_and_restart(event_runtime_url, tmp_path, zone):
    import os
    import re
    import socket
    import subprocess
    import sys
    import time

    import httpx

    if os.getenv("TIMETRACE_EVENT_BROWSER") != "1":
        pytest.skip("opt in to built React qualification with TIMETRACE_EVENT_BROWSER=1")
    playwright = pytest.importorskip("playwright.sync_api")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_HOSTED_DATABASE_URL": event_runtime_url.render_as_string(hide_password=False),
        "TIMETRACE_DB_FILE": str(tmp_path / "unused.sqlite"),
        "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
        "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
        "LANGSMITH_TRACING": "false",
    }
    script = (
        "import uvicorn; from timetrace.hosted import create_hosted_app; "
        f"uvicorn.run(create_hosted_app(workspace_ui=True), host='127.0.0.1', port={port})"
    )
    processes = []
    log = (tmp_path / "server.log").open("w")

    def launch():
        process = subprocess.Popen([sys.executable, "-P", "-c", script], env=env, stdout=log, stderr=log)
        processes.append(process)
        for _ in range(150):
            assert process.poll() is None, (tmp_path / "server.log").read_text()
            try:
                if httpx.get(origin + "/health").status_code == 200:
                    return process
            except httpx.ConnectError:
                pass
            time.sleep(0.1)
        pytest.fail("scratch process failed to become ready")

    try:
        first = launch()
        with playwright.sync_playwright() as pw:
            browser = pw.chromium.launch(
                executable_path=os.getenv("TIMETRACE_TEST_CHROME", "/opt/google/chrome/chrome")
            )
            context = browser.new_context(timezone_id=zone)
            opposite = browser.new_context(
                timezone_id="Pacific/Kiritimati" if zone == "America/Los_Angeles" else "America/Los_Angeles"
            )
            page, peer = context.new_page(), opposite.new_page()
            errors, failures, writes = [], [], []
            for target in (page, peer):
                target.set_default_timeout(10000)
                target.on("pageerror", lambda error: errors.append(str(error)))
                target.on(
                    "response",
                    lambda response: (
                        failures.append((response.status, response.url)) if response.status >= 400 else None
                    ),
                )
                target.on(
                    "request",
                    lambda request: (
                        writes.append((request.method, request.url)) if request.method not in {"GET", "HEAD"} else None
                    ),
                )

                def local_only(route):
                    assert route.request.url.startswith(origin + "/"), "Unexpected off-origin browser request"
                    route.continue_()

                target.route("**/*", local_only)

            def show(day, target=page):
                target.goto(origin + "/all-day-events-preview?date=" + day)
                target.get_by_role("heading", name="Local all-day events", exact=True).wait_for()

            def row(title, target=page):
                return target.get_by_role("region", name="All day", exact=True).get_by_role(
                    "button", name=re.compile("^" + re.escape(title))
                )

            def dialog():
                return page.get_by_role("dialog")

            def click(name):
                dialog().get_by_role("button", name=name, exact=True).click()

            def save():
                with page.expect_response(
                    lambda response: response.request.method == "POST" and "/all-day-events" in response.url
                ) as result:
                    click("Save event")
                assert result.value.status in {200, 201}
                dialog().wait_for(state="detached")
                return result.value.json()

            def remove(scope=None):
                click("Delete")
                if scope:
                    dialog().get_by_role("combobox", name="Apply to", exact=True).select_option(scope)
                with page.expect_response(
                    lambda response: response.request.method == "POST" and response.url.endswith("/change")
                ) as result:
                    click("Delete event")
                assert result.value.status == 200
                dialog().wait_for(state="detached")

            def saved_dates():
                response = page.request.get(origin + "/all-day-events?start=2026-03-01&end=2026-04-01")
                assert response.status == 200
                return response.json()

            with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as app:
                baseline = report(app)
                assert baseline["meta"]["cohort_count"] == 0
            show("2026-03-07")
            page.get_by_role("button", name="Add all-day event").click()
            dialog().get_by_label("Title", exact=True).fill("Conference")
            dialog().get_by_label("Last day").fill("2026-03-09")
            dialog().get_by_role("textbox", name=re.compile("^Notes")).fill("Across DST")
            created = save()
            assert (created["start_date"], created["end_date"]) == ("2026-03-07", "2026-03-10")
            for target in (page, peer):
                show("2026-03-09", target)
                row("Conference", target).click()
                details = target.get_by_role("dialog")
                details.get_by_text("TimeTrace · All day · 2026-03-07 – 2026-03-09", exact=True).wait_for()
                details.get_by_text("Across DST", exact=True).wait_for()
                details.get_by_role("button", name="Close", exact=True).click()
                show("2026-03-10", target)
                # Wait for the authoritative read before testing the exclusive boundary.
                assert target.request.get(origin + "/all-day-events?start=2026-03-10&end=2026-03-11").json() == []
                assert row("Conference", target).count() == 0
            show("2026-03-07")
            row("Conference").click()
            click("Edit")
            dialog().get_by_label("Title", exact=True).fill("Changed conference")
            dialog().get_by_role("textbox", name=re.compile("^Notes")).fill("Saved notes")
            save()
            page.reload()
            row("Changed conference").click()
            dialog().get_by_text("Saved notes", exact=True).wait_for()
            remove()
            assert saved_dates() == []

            page.get_by_role("button", name="Add all-day event").click()
            dialog().get_by_label("Title", exact=True).fill("Recycling")
            dialog().get_by_role("combobox", name="Repeat", exact=True).select_option("weekly")
            save()
            show("2026-03-21")
            row("Recycling").click()
            click("Edit")
            dialog().get_by_label("Start date").fill("2026-03-23")
            save()
            show("2026-03-28")
            row("Recycling").click()
            remove()
            show("2026-03-14")
            row("Recycling").click()
            click("Edit")
            dialog().get_by_role("combobox", name="Apply to", exact=True).select_option("following")
            dialog().get_by_label("Start date").fill("2026-03-15")
            save()
            expected = saved_dates()
            assert [event["start_date"] for event in expected] == ["2026-03-07", "2026-03-15", "2026-03-23"]
            assert expected[-1]["id"].endswith(":2026-03-22")  # moved exception, original cadence shifted once
            with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as app:
                assert report(app) == baseline
                assert app.get("/agenda?start=2026-03-01T00:00:00Z&end=2026-04-01T00:00:00Z").json()["items"] == []
            first.terminate()
            assert first.wait(timeout=15) == -15
            replacement = launch()
            assert replacement.pid != first.pid
            for target in (page, peer):
                show("2026-03-23", target)
                row("Recycling", target).click()
                target.get_by_role("dialog").get_by_text("TimeTrace · All day · 2026-03-23", exact=True).wait_for()
                target.get_by_role("dialog").get_by_role("button", name="Close", exact=True).click()
            assert saved_dates() == expected
            with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as app:
                assert report(app) == baseline
            show("2026-03-15")
            row("Recycling").click()
            click("Edit")
            dialog().get_by_role("combobox", name="Apply to", exact=True).select_option("following")
            dialog().get_by_role("combobox", name="Repeat", exact=True).select_option("")
            click("Save event")
            dialog().get_by_role("heading", name="Review repeat change", exact=True).wait_for()
            click("Back")
            click("Cancel")
            assert saved_dates() == expected
            row("Recycling").click()
            click("Edit")
            dialog().get_by_role("combobox", name="Apply to", exact=True).select_option("following")
            dialog().get_by_role("combobox", name="Repeat", exact=True).select_option("")
            click("Save event")
            dialog().get_by_role("heading", name="Review repeat change", exact=True).wait_for()
            with page.expect_response(
                lambda response: response.request.method == "POST" and response.url.endswith("/change")
            ) as result:
                click("Confirm repeat change")
            assert result.value.status == 200
            dialog().wait_for(state="detached")
            assert [event["start_date"] for event in saved_dates()] == ["2026-03-07", "2026-03-15"]
            row("Recycling").click()
            remove("all")
            page.reload()
            assert saved_dates() == []
            assert errors == []
            assert failures == []
            assert writes and all(
                method == "POST" and url.startswith(origin + "/all-day-events") for method, url in writes
            )
            with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as app:
                assert report(app) == baseline
                assert app.get("/agenda?start=2026-03-01T00:00:00Z&end=2026-04-01T00:00:00Z").json()["items"] == []
            assert not (tmp_path / "unused.sqlite").exists()
            context.close()
            opposite.close()
            browser.close()
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)
        log.close()


def test_event_database_failure_never_reports_a_success_or_partial_change(pg_engine, event_runtime_url):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]

    def privilege(action, permission):
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(
                f"{action} {permission} ON {schema}.local_all_day_event "
                f"{'TO' if action == 'GRANT' else 'FROM'} {event_runtime_url.username}"
            )

    with TestClient(create_hosted_app(event_runtime_url, workspace_ui=True)) as app:
        body = {"title": "Keep", "start_date": "2026-03-07", "end_date": "2026-03-08"}
        privilege("REVOKE", "INSERT")
        response = app.post("/all-day-events", json=body)
        assert response.status_code == 503
        assert response.json() == {"detail": "Hosted database unavailable."}
        assert events(app) == []
        privilege("GRANT", "INSERT")
        event = app.post("/all-day-events", json=body).json()
        for permission, action in (("UPDATE", "edit"), ("DELETE", "delete")):
            privilege("REVOKE", permission)
            response = change(app, event, fields={"title": "Not saved"} if action == "edit" else {}, action=action)
            assert response.status_code == 503
            assert response.json() == {"detail": "Hosted database unavailable."}
            assert events(app) == [event]
            privilege("GRANT", permission)
