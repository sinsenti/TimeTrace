"""Opt-in regression at the built React / ASGI / disposable PostgreSQL seam."""

import os
from pathlib import Path

import pytest
from hosted_task_browser_support import hosted_task_browser
from sqlalchemy.engine import make_url

PROBE = Path(__file__).resolve().parents[1] / "scripts/preview-readiness/probe.js"


@pytest.fixture
def busy_target():
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1" or not os.getenv("TIMETRACE_READINESS_STAGE"):
        pytest.skip("requires a disposable PostgreSQL busy fixture and a committed full Preview stage")
    stage = Path(os.environ["TIMETRACE_READINESS_STAGE"]).resolve()
    runtime = make_url(os.environ["TIMETRACE_READINESS_DATABASE_URL"])
    assert (
        (runtime.drivername, runtime.host, runtime.database, runtime.username)
        == (
            "postgresql+psycopg",
            "127.0.0.1",
            "tt_spike",
            "tt_bench",
        )
        and runtime.port
        and not runtime.query
    )
    return stage, runtime, os.environ["TIMETRACE_READINESS_DAY"]


def test_visible_agenda_shell_is_not_ready_and_in_flight_poll_does_not_block(tmp_path, busy_target):
    stage, runtime, day = busy_target
    with hosted_task_browser(runtime, tmp_path, preview_stage=stage) as (page, origin, _):
        page.add_init_script(PROBE.read_text() + "\nttPreviewReadiness.observe();")
        held = {}
        timer_reads = 0

        def hold_history(route):
            held["history"] = route

        def hold_first_poll(route):
            nonlocal timer_reads
            timer_reads += 1
            if timer_reads == 2:
                held["poll"] = route
            else:
                route.fallback()

        page.route(f"{origin}/agenda?**", hold_history)
        page.route(f"{origin}/timers", hold_first_poll)
        page.goto(f"{origin}/agenda-preview?date={day}", wait_until="domcontentloaded")
        page.get_by_role("heading", name="History & Plans", exact=True).wait_for()
        page.get_by_text("Loading day…", exact=True).wait_for()
        page.wait_for_event("request", predicate=lambda req: req.url.endswith("/timers") and timer_reads == 1)
        pending = page.evaluate("ttPreviewReadiness.snapshot()")
        assert held.keys() == {"history", "poll"}
        assert pending["shellMs"] is not None and pending["readyMs"] is None
        held["history"].fallback()
        page.wait_for_function("ttPreviewReadiness.snapshot().readyMs !== null")
        ready = page.evaluate("ttPreviewReadiness.snapshot()")
        assert ready["readyMs"] >= pending["observedMs"]
        assert ready["outcome"] == "PASS"
        assert any(call["route"] == "agenda" and call["status"] == 200 for call in ready["api"]["throughReady"])
        assert all(call["route"] != "timers" for call in ready["api"]["polls"])
        with page.expect_response(lambda response: response.url == f"{origin}/timers"):
            held["poll"].fallback()
        page.wait_for_function("ttPreviewReadiness.snapshot().api.polls.length > 0")
        assert page.evaluate("ttPreviewReadiness.snapshot().readyMs") == ready["readyMs"]


def test_statistics_first_visible_report_does_not_mark_dashboard_settled(tmp_path, busy_target):
    stage, runtime, day = busy_target
    with hosted_task_browser(runtime, tmp_path, preview_stage=stage) as (page, origin, _):
        page.add_init_script(PROBE.read_text() + "\nttPreviewReadiness.observe();")
        held = []

        def hold_one_widget(route):
            if not held:
                held.append(route)
            else:
                route.fallback()

        page.route(f"{origin}/analytics/query", hold_one_widget)
        page.goto(f"{origin}/stats-preview?date={day}", wait_until="domcontentloaded")
        page.wait_for_function("ttPreviewReadiness.snapshot()?.firstWidgetMs != null")
        partial = page.evaluate("ttPreviewReadiness.snapshot()")
        assert partial["readyMs"] is None and 0 < partial["widgetsReady"] < partial["widgets"]
        assert partial["api"]["throughFirstWidget"][-1]["route"] == "widget"
        held[0].fallback()
        page.wait_for_function("ttPreviewReadiness.snapshot().readyMs !== null")
        settled = page.evaluate("ttPreviewReadiness.snapshot()")
        assert settled["widgetsReady"] == settled["widgets"]
        assert settled["firstWidgetMs"] == partial["firstWidgetMs"] < settled["readyMs"]
        assert len(settled["api"]["throughFirstWidget"]) < len(settled["api"]["throughReady"])
