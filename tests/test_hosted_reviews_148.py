"""Task/day reflection via the real opt-in PostgreSQL workspace HTTP contract."""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

from timetrace.db.models import ScheduledSession, Task
from timetrace.db.models import Session as Work
from timetrace.hosted import create_hosted_app


@pytest.fixture
def review_runtime_url(pg_engine, task_runtime_url):
    schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
    with pg_engine.begin() as conn:
        for table in ("taskreview", "ratingdefinition", "ratingentry", "dayreview"):
            privileges = "INSERT, UPDATE, DELETE" if table in {"ratingdefinition", "ratingentry"} else "INSERT, UPDATE"
            conn.exec_driver_sql(f"GRANT {privileges} ON {schema}.{table} TO {task_runtime_url.username}")
    return task_runtime_url


def test_task_review_and_signed_scale_reopen_without_changing_work(review_runtime_url, pg_engine):
    with Session(pg_engine) as seed:
        task = Task(title="Reflection coast")
        seed.add(task)
        seed.flush()
        work = Work(
            task_id=task.id,
            kind="recorded_work",
            provenance="manual",
            notes="Unchanged field observations",
            tags="#field",
            start_time=datetime(2000, 10, 29, 0, 30, 0, 123456),
            end_time=datetime(2000, 10, 29, 1, 0, 1, 654321),
            duration_seconds=1801.530865,
        )
        seed.add(work)
        seed.commit()
        task_id, work_id = task.id, work.id
    with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as app:
        before = app.get(f"/recorded-work/{work_id}").json()
        scale = app.post(
            "/rating-definitions",
            json={
                "name": "Clarity",
                "target_type": "task",
                "min_score": -2,
                "max_score": 2,
                "is_required": True,
            },
        )
        assert scale.status_code == 201, scale.text
        scale_id = scale.json()["id"]
        review = {"task_id": task_id, "difficulty": 4, "what_went_well": "Observed patterns", "blockers": "Rain"}
        saved = app.post("/api/task-reviews", json=review)
        assert saved.status_code == 201, saved.text
        rating = {"rating_definition_id": scale_id, "target_type": "task", "target_id": task_id, "score": 0}
        rated = app.post("/rating-entries", json=rating)
        assert rated.status_code == 201, rated.text
        for score in (-2, 2):
            changed = app.post("/rating-entries", json={**rating, "score": score})
            assert changed.status_code == 201
            assert changed.json()["id"] == rated.json()["id"]
        assert app.post("/rating-entries", json={**rating, "score": 3}).status_code == 400
        edited = app.post("/api/task-reviews", json={**review, "what_went_well": "Revised patterns"})
        assert edited.status_code == 201
        assert edited.json()["id"] == saved.json()["id"]
    with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as replacement:
        reopened = replacement.get(f"/api/tasks/{task_id}/stats").json()
        assert reopened["task_review"]["what_went_well"] == "Revised patterns"
        assert reopened["task_review"]["id"] == saved.json()["id"]
        assert [(r["id"], r["score"]) for r in reopened["custom_ratings"]] == [(rated.json()["id"], 2)]
        assert replacement.get(f"/api/task-reviews/{task_id}").json()["id"] == saved.json()["id"]
        assert replacement.get("/rating-definitions").json()[0]["min_score"] == -2
        assert replacement.get(f"/recorded-work/{work_id}").json() == before
        assert replacement.get(f"/api/tasks/{task_id}").json()["status"] == "To Do"


def test_day_review_and_rating_reopen_by_exact_local_date(review_runtime_url):
    day = "2000-10-29"
    with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as app:
        scale = app.post(
            "/rating-definitions", json={"name": "Energy", "target_type": "day", "min_score": 0, "max_score": 4}
        ).json()
        body = {
            "date_str": day,
            "rating": 5,
            "highlights": "Synthetic highlight",
            "friction": "Wind",
            "notes": "Day notes",
        }
        saved = app.post("/revision/day-review", json=body)
        assert saved.status_code == 200, saved.text
        rating = app.post(
            "/rating-entries",
            json={"rating_definition_id": scale["id"], "target_type": "day", "target_id": day, "score": 0},
        )
        assert rating.status_code == 201
        edited = app.post("/revision/day-review", json={**body, "rating": 2, "notes": "Edited day notes"})
        assert edited.status_code == 200
        assert edited.json()["id"] == saved.json()["id"]
    with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as replacement:
        summary = replacement.get("/revision/day-summary", params={"date_str": day})
        assert summary.status_code == 200, summary.text
        assert summary.json()["day_review"]["notes"] == "Edited day notes"
        assert summary.json()["day_review"]["rating"] == 2
        assert [(r["id"], r["score"]) for r in summary.json()["custom_ratings"]] == [(rating.json()["id"], 0)]
        assert replacement.get("/revision/day-history").json()[0]["date_str"] == day
        assert replacement.post("/revision/day-review", json={**body, "date_str": "2000-02-30"}).status_code == 422


def test_scales_preserve_unsupported_history_and_session_writes_stay_unavailable(review_runtime_url, pg_engine):
    from timetrace.db.models import RatingDefinition, RatingEntry

    with Session(pg_engine) as seed:
        shared = RatingDefinition(name="Shared history", target_type="task")
        imported = RatingDefinition(name="Imported context", target_type="imported")
        seed.add_all([shared, imported])
        seed.flush()
        historical = RatingEntry(
            rating_definition_id=shared.id, target_type="session", target_id="original-work", score=7
        )
        seed.add(historical)
        seed.commit()
        shared_id, imported_id, entry_id = shared.id, imported.id, historical.id
    with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as app:
        for definition_id in (shared_id, imported_id):
            edited = app.put(f"/rating-definitions/{definition_id}", json={"name": "Changed"})
            assert edited.status_code == 409, edited.text
            assert edited.json()["code"] == "hosted_rating_context_unsupported"
            assert app.delete(f"/rating-definitions/{definition_id}").status_code == 409
        assert app.post("/rating-definitions", json={"name": "Session", "target_type": "session"}).status_code == 400
        session_body = {
            "rating_definition_id": shared_id,
            "target_type": "session",
            "target_id": "original-work",
            "score": 1,
        }
        assert app.post("/rating-entries", json=session_body).status_code == 400
        assert app.delete("/rating-entries?target_type=session&target_id=original-work").status_code in (404, 405)
        rows = app.get("/rating-entries?target_type=session&target_id=original-work").json()
        assert [(row["id"], row["score"]) for row in rows] == [(entry_id, 7)]
        assert rows[0]["definition"]["name"] == "Shared history"
        assert {d["name"] for d in app.get("/rating-definitions").json()} == {"Shared history", "Imported context"}
        assert app.post("/sessions", json={}).status_code == 404
        assert app.put("/sessions/original-work", json={"notes": "No"}).status_code == 404
    with TestClient(create_hosted_app(review_runtime_url)) as default:
        assert default.post("/api/task-reviews", json={"task_id": "absent"}).status_code == 404
        assert default.post("/revision/day-review", json={"date_str": "2000-10-29"}).status_code == 404
        assert default.post("/rating-entries", json=session_body).status_code == 404


def test_owned_scale_edits_and_deletion_use_existing_contract(review_runtime_url):
    with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as app:
        task = app.post("/api/tasks", json={"title": "Review lifecycle"}).json()
        scale = app.post("/rating-definitions", json={"name": "Clarity", "target_type": "task"}).json()
        path = f"/rating-definitions/{scale['id']}"
        rating = {"rating_definition_id": scale["id"], "target_type": "task", "target_id": task["id"], "score": 7}
        assert app.post("/rating-entries", json=rating).status_code == 201
        changed = app.put(path, json={"name": "Energy", "target_type": "day", "min_score": -1, "max_score": 1})
        assert changed.status_code == 200, changed.text
        # Historical values survive supported context/range changes; no rewrite into the new range.
        assert app.get(f"/rating-entries?target_type=task&target_id={task['id']}").json()[0]["score"] == 7
        assert app.post("/rating-entries", json=rating).status_code == 409
        assert (
            app.post("/rating-entries", json={**rating, "target_type": "day", "target_id": "2000-02-30"}).status_code
            == 400
        )
        assert (
            app.post(
                "/rating-entries", json={**rating, "target_type": "day", "target_id": "2000-10-29", "score": 0}
            ).status_code
            == 201
        )
        assert app.delete(path).status_code == 204
        assert app.get(f"/rating-entries?target_type=task&target_id={task['id']}").json() == []
        assert app.get("/rating-entries?target_type=day&target_id=2000-10-29").json() == []


@pytest.mark.parametrize("width", [1280, 390])
def test_built_reviews_survive_reload_and_process_replacement(review_runtime_url, pg_engine, tmp_path, width):
    import os
    import re
    import socket
    import subprocess
    import sys
    import time

    import httpx

    if os.getenv("TIMETRACE_REVIEW_BROWSER") != "1":
        pytest.skip("opt in with TIMETRACE_REVIEW_BROWSER=1 after building React")
    playwright = pytest.importorskip("playwright.sync_api")
    with Session(pg_engine) as seed:
        task = Task(title="Browser reflection coast", description="Synthetic description", estimated_minutes=60)
        seed.add(task)
        seed.flush()
        plan = ScheduledSession(
            task_id=task.id,
            title="Unchanged plan",
            original_start=datetime(2000, 10, 29, 0, 0),
            original_end=datetime(2000, 10, 29, 1, 0),
            start_time=datetime(2000, 10, 29, 0, 15),
            end_time=datetime(2000, 10, 29, 1, 15),
        )
        seed.add(plan)
        seed.flush()
        work = Work(
            task_id=task.id,
            scheduled_session_id=plan.id,
            kind="recorded_work",
            provenance="manual",
            notes="Unchanged evidence",
            start_time=datetime(2000, 10, 29, 0, 30, 0, 123456),
            end_time=datetime(2000, 10, 29, 1, 0, 1, 654321),
            duration_seconds=1801.530865,
        )
        seed.add(work)
        seed.commit()
        task_id, work_id, plan_id = task.id, work.id, plan.id
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    env = {
        **os.environ,
        "TIMETRACE_HOSTED_DATABASE_URL": review_runtime_url.render_as_string(hide_password=False),
        "TIMETRACE_DB_FILE": str(tmp_path / "unused.sqlite"),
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
            context = browser.new_context(timezone_id="UTC", viewport={"width": width, "height": 900})
            page = context.new_page()
            errors, failures, writes = [], [], []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on(
                "response",
                lambda response: failures.append((response.status, response.url)) if response.status >= 400 else None,
            )
            page.on(
                "request",
                lambda request: (
                    writes.append((request.method, request.url)) if request.method not in {"GET", "HEAD"} else None
                ),
            )

            def local_only(route):
                assert route.request.url.startswith(origin + "/"), "Unexpected off-origin browser request"
                route.continue_()

            page.route("**/*", local_only)
            before_response = page.request.get(origin + f"/recorded-work/{work_id}")
            assert before_response.status == 200
            before = before_response.json()
            plan_response = page.request.get(origin + f"/scheduled-sessions/{plan_id}")
            assert plan_response.status == 200
            before_plan = plan_response.json()
            agenda_path = origin + "/agenda?start=2000-10-29T00:00:00Z&end=2000-10-30T00:00:00Z"
            agenda_response = page.request.get(agenda_path)
            assert agenda_response.status == 200
            before_items = agenda_response.json()["items"]
            page.goto(origin + "/revision-preview?date=2000-10-29&tab=ratings")
            for name, target in (("Clarity", "task"), ("Energy", "day")):
                page.get_by_role("button", name="New Rating Scale", exact=True).click()
                dialog = page.get_by_role("dialog", name="New Rating Scale", exact=True)
                dialog.get_by_label("Rating Title / Name", exact=True).fill(name)
                dialog.get_by_role("combobox", name=re.compile("^Target Context")).select_option(target)
                dialog.get_by_label("Minimum score", exact=True).fill("-2")
                dialog.get_by_label("Maximum score", exact=True).fill("2")
                with page.expect_response(
                    lambda response: (
                        response.request.method == "POST" and response.url == origin + "/rating-definitions"
                    )
                ) as result:
                    dialog.get_by_role("button", name="Save scale", exact=True).click()
                assert result.value.status == 201
                playwright.expect(dialog).not_to_be_visible()
            # Follow the real board link, not a bespoke test-only review page.
            page.get_by_role(
                "navigation", name="TimeTrace mobile navigation" if width == 390 else "TimeTrace destinations"
            ).get_by_role("link", name="Tasks", exact=True).click()
            page.get_by_role("link", name="Browser reflection coast", exact=True).click()
            page.get_by_role("textbox", name=re.compile("^What went well")).fill("Detail review one")
            page.get_by_role("combobox", name=re.compile("^Difficulty")).select_option("4")
            page.get_by_role("slider").press("Home")
            page.get_by_role("button", name="Save task review", exact=True).click()
            playwright.expect(page.get_by_text("Review saved. Later edits stay unsaved.", exact=True)).to_be_visible()
            page.get_by_role("textbox", name=re.compile("^What went well")).fill("Detail review edited")
            page.get_by_role("slider").press("End")
            page.get_by_role("button", name="Save task review", exact=True).click()
            playwright.expect(page.get_by_text("Review saved. Later edits stay unsaved.", exact=True)).to_be_visible()
            page.reload()
            playwright.expect(page.get_by_role("textbox", name=re.compile("^What went well"))).to_have_value(
                "Detail review edited"
            )
            playwright.expect(page.get_by_role("slider")).to_have_value("2")
            # #179 restores guarded task editing, not the legacy scheduling editor.
            assert page.get_by_role("button", name="Schedule session", exact=True).count() == 0
            playwright.expect(page.get_by_role("button", name="Delete task", exact=True)).to_be_visible()
            playwright.expect(page.get_by_role("button", name="Save task changes", exact=True)).to_be_disabled()
            playwright.expect(
                page.get_by_role("link", name="Open exact entry in Agenda", exact=False)
            ).to_have_attribute("href", f"/agenda-preview?date=2000-10-29&entry={work_id}")
            if width == 390:
                page.get_by_role("button", name="More", exact=True).click()
                page.get_by_role("navigation", name="More TimeTrace pages").get_by_role(
                    "link", name="Revision", exact=True
                ).click()
            else:
                page.get_by_role("navigation", name="TimeTrace destinations").get_by_role(
                    "link", name="Revision", exact=True
                ).click()
            if width == 390:
                page.get_by_role("combobox", name="Section", exact=False).select_option("tasks")
            else:
                page.get_by_role("link", name="Task Inspector", exact=True).click()
            page.get_by_role("button", name=f"Browser reflection coast · {task_id[-8:]}", exact=True).click()
            playwright.expect(page.get_by_role("textbox", name=re.compile("^What went well"))).to_have_value(
                "Detail review edited"
            )
            page.get_by_role("textbox", name=re.compile("^What went well")).fill("Revision task edited")
            page.get_by_role("slider").press("Home")
            page.get_by_role("button", name="Save post-mortem", exact=True).click()
            playwright.expect(page.get_by_text("Saved submitted values.", exact=True)).to_be_visible()
            if width == 390:
                page.get_by_role("combobox", name="Section", exact=False).select_option("day")
            else:
                page.get_by_role("link", name="Day workspace", exact=True).click()
            page.get_by_label("Review date", exact=True).fill("2000-10-29")
            day = page.get_by_role("article", name="Day review 2000-10-29", exact=True)
            day.get_by_role("textbox", name=re.compile("^Highlights")).fill("Day highlight one")
            day.get_by_role("combobox", name=re.compile("^Overall day rating")).select_option("5")
            day.get_by_role("slider", name="Energy", exact=True).press("Home")
            day.get_by_role("slider", name="Energy", exact=True).press("ArrowRight")
            day.get_by_role("slider", name="Energy", exact=True).press("ArrowRight")
            day.get_by_role("button", name="Save day review", exact=True).click()
            playwright.expect(day.get_by_text("Saved submitted values.", exact=True)).to_be_visible()
            day.get_by_role("textbox", name=re.compile("^Highlights")).fill("Day highlight edited")
            day.get_by_role("combobox", name=re.compile("^Overall day rating")).select_option("2")
            day.get_by_role("slider", name="Energy", exact=True).press("End")
            day.get_by_role("button", name="Save day review", exact=True).click()
            playwright.expect(day.get_by_text("Saved submitted values.", exact=True)).to_be_visible()
            for restart in (False, True):
                if restart:
                    first.terminate()
                    assert first.wait(timeout=15) == -15
                    replacement = launch()
                    assert replacement.pid != first.pid
                page.reload()
                playwright.expect(day.get_by_role("textbox", name=re.compile("^Highlights"))).to_have_value(
                    "Day highlight edited"
                )
                playwright.expect(day.get_by_role("combobox", name=re.compile("^Overall day rating"))).to_have_value(
                    "2"
                )
                playwright.expect(day.get_by_role("slider", name="Energy", exact=True)).to_have_value("2")
                task_read = page.request.get(origin + f"/api/tasks/{task_id}/stats")
                assert task_read.status == 200
                assert task_read.json()["task_review"]["what_went_well"] == "Revision task edited"
                assert [r["score"] for r in task_read.json()["custom_ratings"]] == [-2]
                read = page.request.get(origin + f"/recorded-work/{work_id}")
                assert read.status == 200
                assert read.json() == before
                assert page.request.get(origin + f"/scheduled-sessions/{plan_id}").json() == before_plan
                assert page.request.get(agenda_path).json()["items"] == before_items
            assert page.get_by_role("link", name="Sessions Review", exact=True).count() == 0
            assert page.get_by_role("button", name="Assistant", exact=True).count() == 0
            page.goto(origin + "/revision-preview?date=2000-10-29&tab=sessions&session=" + work_id)
            playwright.expect(page.get_by_role("article", name="Day review 2000-10-29", exact=True)).to_be_visible()
            assert page.get_by_role("dialog").count() == 0
            assert page.get_by_role("button", name="Save session", exact=False).count() == 0
            playwright.expect(page.get_by_role("link", name="Open in Calendar", exact=True)).to_have_count(1)
            page.goto(origin + f"/task-detail-preview?task={task_id}&return=%2Fcalendar-preview")
            playwright.expect(page.get_by_role("heading", name="Browser reflection coast", exact=True)).to_be_visible()
            playwright.expect(page.get_by_role("link", name="Return to source", exact=True)).to_have_attribute(
                "href", "/calendar-preview"
            )
            playwright.expect(page.get_by_role("textbox", name=re.compile("^What went well"))).to_have_value(
                "Revision task edited"
            )
            playwright.expect(page.get_by_role("slider")).to_have_value("-2")
            assert errors == []
            assert failures == []
            assert len(writes) == 12, writes  # two scales; three task reviews/ratings; two day reviews/ratings
            assert all(
                url.split(origin)[1]
                in {"/rating-definitions", "/api/task-reviews", "/rating-entries", "/revision/day-review"}
                for _, url in writes
            )
            context.close()
            browser.close()
            assert not (tmp_path / "unused.sqlite").exists()
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)
        log.close()


def test_upgrade_from_frozen_workspace_preserves_reviews_and_work(pg_engine):
    from datetime import timedelta
    from pathlib import Path
    from uuid import uuid4

    from alembic import command
    from alembic.config import Config
    from test_hosted_workspace_reads import add_workspace_fixture

    from timetrace.db.hosted import HOSTED_REVISION, HOSTED_VERSION_TABLE
    from timetrace.db.hosted_migrate import migrate_hosted

    config = Config()
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "src/timetrace/db/hosted_migrations"))
    with pg_engine.begin() as conn:
        config.attributes["connection"] = conn
        command.upgrade(config, "0002_hosted_workspace_reads")
    values = {name: str(uuid4()) for name in ("task", "child", "plan", "work", "review", "definition", "rating")}
    values.update(start=datetime(2090, 5, 4), past=datetime(2000, 10, 29))
    with Session(pg_engine) as seed:
        add_workspace_fixture(seed, values)
    paths = [
        f"/api/tasks/{values['task']}/stats",
        f"/recorded-work/{values['work']}",
        f"/scheduled-sessions/{values['plan']}",
    ]
    # The old revision cannot pass current startup; use HTTP reads without lifespan only to
    # capture old rows before the controlled operator migration, not as a runtime recipe.
    old = TestClient(create_hosted_app(pg_engine.url))
    old_responses = [old.get(path) for path in paths]
    assert all(response.status_code == 200 for response in old_responses)
    before = [response.json() for response in old_responses]
    old.close()
    migrate_hosted(pg_engine.url)
    migrate_hosted(pg_engine.url)
    with TestClient(create_hosted_app(pg_engine.url, workspace_ui=True)) as app:
        for path, expected in zip(paths, before, strict=True):
            response = app.get(path)
            assert response.status_code == 200
            assert response.json() == expected
        day = app.post("/revision/day-review", json={"date_str": "2000-10-29", "notes": "After upgrade"})
        assert day.status_code == 200
        assert app.get("/revision/day-summary?date_str=2000-10-29").json()["day_review"]["id"] == day.json()["id"]
        assert (
            app.get(
                "/agenda",
                params={
                    "start": "2090-05-04T00:00:00Z",
                    "end": (values["start"] + timedelta(days=3)).isoformat() + "Z",
                },
            ).status_code
            == 200
        )
    with pg_engine.connect() as conn:
        assert conn.exec_driver_sql(f"SELECT version_num FROM {HOSTED_VERSION_TABLE}").scalar() == HOSTED_REVISION


def test_review_update_denied_by_runtime_role_is_not_reported_saved(review_runtime_url, pg_engine):
    with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as app:
        task = app.post("/api/tasks", json={"title": "No false review success"}).json()
        original = {"task_id": task["id"], "what_went_well": "Original"}
        assert app.post("/api/task-reviews", json=original).status_code == 201
        schema = pg_engine.url.query["options"].split("search_path=")[1].split()[0]
        with pg_engine.begin() as conn:
            conn.exec_driver_sql(f"REVOKE UPDATE ON {schema}.taskreview FROM {review_runtime_url.username}")
        rejected = app.post("/api/task-reviews", json={**original, "what_went_well": "Not saved"})
        assert rejected.status_code == 503
        assert rejected.json() == {"detail": "Hosted database unavailable."}
        assert app.get(f"/api/task-reviews/{task['id']}").json()["what_went_well"] == "Original"


def test_revision_compatibility_route_preserves_selected_date_and_task(review_runtime_url, tmp_path, monkeypatch):
    from timetrace.interfaces.api.routers import web

    assets = tmp_path / "react-agenda"
    assets.mkdir()
    (assets / "index.html").write_text("<html><head></head><body></body></html>")
    monkeypatch.setattr(web, "STATIC_DIR", str(tmp_path))
    with TestClient(create_hosted_app(review_runtime_url, workspace_ui=True)) as app:
        response = app.get("/revision?date=2000-10-29&tab=tasks&task=exact-task", follow_redirects=False)
        assert response.headers["location"] == "/revision-preview?date=2000-10-29&tab=tasks&task=exact-task"
        assert app.get(response.headers["location"]).status_code == 200
