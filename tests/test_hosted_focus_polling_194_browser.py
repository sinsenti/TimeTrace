"""Built React -> real FastAPI -> disposable PostgreSQL / SQLite Focus notice traffic."""

from collections import Counter
from contextlib import ExitStack
from urllib.parse import urlsplit

import pytest
from hosted_task_browser_support import hosted_task_browser
from sqlite_daemon_browser_support import sqlite_browser_daemon
from test_hosted_focus_goals_150_browser import focus_runtime_url as focus_runtime_url
from test_hosted_preferences_151_browser import browser as browser
from test_hosted_task_create import task_runtime_url as task_runtime_url
from test_postgres_spike import pg_engine as pg_engine

NOTICES = "/timer-notifications"
CAPABILITY = "/timer-notifications/capability"
DEFAULTS = "/timer-focus/defaults"
TIMERS = "/timers"
READS = {NOTICES, CAPABILITY, DEFAULTS, TIMERS}


def observe_reads(page):
    seen = []

    def record(request):
        path = urlsplit(request.url).path
        if request.method == "GET" and path in READS:
            seen.append(path)

    page.on("request", record)
    return seen


def response_for(path, method="GET"):
    return lambda response: urlsplit(response.url).path == path and response.request.method == method


def control_visibility(page):
    # Model tab visibility without headless Chromium's foreground/background timer throttling.
    page.add_init_script("""Object.defineProperties(document, {
        visibilityState: { get: () => window.testVisibility ?? 'visible' },
        hidden: { get: () => document.visibilityState === 'hidden' }
    });""")


def visibility(page, value):
    page.evaluate(
        "value => { window.testVisibility = value; document.dispatchEvent(new Event('visibilitychange')); }", value
    )


def tick(page, reads, *expected):
    start = len(reads)
    with ExitStack() as stack:
        responses = [stack.enter_context(page.expect_response(response_for(path), timeout=6000)) for path in expected]
    assert all(response.value.ok for response in responses)
    return Counter(reads[start:])


@pytest.mark.parametrize("focus_page", [False, True], ids=["agenda", "focus"])
def test_hosted_passive_poll_reads_only_notices_alongside_independent_timer_reads(
    focus_runtime_url, tmp_path, focus_page
):
    from playwright.sync_api import expect

    with hosted_task_browser(focus_runtime_url, tmp_path) as (page, origin, _):
        control_visibility(page)
        reads = observe_reads(page)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        with page.expect_response(response_for(NOTICES)) as startup_notice:
            page.goto(origin + ("/timer-settings-preview" if focus_page else "/agenda-preview"))
        assert startup_notice.value.ok
        if focus_page:
            expect(page.get_by_role("button", name="Add goal", exact=True)).to_be_enabled()
            page.get_by_role("button", name="Focus & breaks", exact=True).click()
            expect(page.get_by_role("button", name="Edit routine", exact=True)).to_be_enabled()
        else:
            expect(page.get_by_role("heading", name="History & Plans", exact=True)).to_be_visible()
        startup = Counter(reads)
        first = tick(page, reads, NOTICES, TIMERS)
        second = tick(page, reads, NOTICES, TIMERS)
        visibility(page, "hidden")
        hidden = [tick(page, reads, TIMERS), tick(page, reads, TIMERS)]
        visibility(page, "visible")
        resumed = tick(page, reads, NOTICES, TIMERS)
        trace = (startup, first, second, hidden, resumed)
        print(f"{'Focus' if focus_page else 'Agenda'} browser GET counts: {trace}")
        steady = Counter({NOTICES: 1, TIMERS: 1})
        assert trace == (
            steady + (Counter({DEFAULTS: 1, CAPABILITY: 1}) if focus_page else Counter()),
            steady,
            steady,
            [Counter({TIMERS: 1}), Counter({TIMERS: 1})],
            steady,
        )
        assert not errors


def test_hosted_editor_and_due_notice_recover_independently(focus_runtime_url, tmp_path):
    from playwright.sync_api import expect

    wall_clock = tmp_path / "focus-wall-clock"
    wall_clock.write_text("2026-11-23T10:00:00+00:00")

    def set_wall_clock(instant):
        replacement = wall_clock.with_suffix(".next")
        replacement.write_text(instant)
        replacement.replace(wall_clock)

    with hosted_task_browser(focus_runtime_url, tmp_path, focus_wall_clock=wall_clock) as (page, origin, _):
        page.add_init_script("""window.notificationCalls = [];
            window.Notification = class {
                static get permission() { notificationCalls.push('permission'); return 'granted'; }
                static requestPermission() { notificationCalls.push('requestPermission'); }
                constructor() { notificationCalls.push('construct'); }
            };""")
        writes, errors = [], []
        page.on("request", lambda request: writes.append(request) if request.method == "POST" else None)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(origin + "/timer-settings-preview?tab=focus")
        expect(page.get_by_text("Hosted Focus checks this open, visible page only.", exact=False)).to_be_visible()
        page.get_by_role("button", name="Edit routine", exact=True).click()
        page.get_by_label("Enable focus routine", exact=True).check()
        page.get_by_label("Work period (minutes)", exact=True).fill("1")
        with page.expect_response(response_for(DEFAULTS)) as readback:
            with page.expect_response(response_for(DEFAULTS, "POST")) as save:
                page.get_by_role("button", name="Save routine", exact=True).click()
        assert save.value.ok and readback.value.ok
        defaults = readback.value.json()
        assert (defaults["enabled"], defaults["work_minutes"], defaults["sound_enabled"]) == (True, 1, False)
        expect(page.get_by_text("Future defaults saved. Existing timers are unchanged.", exact=True)).to_be_visible()
        expect(page.get_by_text("1 min", exact=True)).to_be_visible()

        started = page.request.post(origin + TIMERS, data={"operation_id": "194-browser-start"})
        assert started.ok, started.text()
        timer = started.json()["timer"]
        # Keep browser polling and the real evaluator. The test only advances the child
        # process's wall clock, and observes an actual pre-boundary browser poll first.
        take_break = page.get_by_role("button", name="Take break", exact=True)
        with page.expect_response(response_for(NOTICES), timeout=6000) as before_due:
            set_wall_clock("2026-11-23T10:00:59+00:00")
        assert before_due.value.ok
        assert not [notice for notice in before_due.value.json()["notices"] if notice["timer_id"] == timer["id"]]
        still_working = page.request.get(origin + TIMERS).json()["timers"][0]
        assert (still_working["elapsed_seconds"], still_working["focus"]["phase"]) == (59, "work")
        expect(take_break).to_have_count(0)
        set_wall_clock("2026-11-23T10:01:00+00:00")
        expect(take_break).to_be_enabled(timeout=75000)
        dismiss = page.get_by_role("button", name="Dismiss notice", exact=True)
        expect(dismiss).to_be_visible()
        due = page.request.get(origin + TIMERS).json()["timers"][0]
        assert due["id"] == timer["id"] and due["state"] == "running"
        assert due["focus"]["phase"] == "work_due"
        assert due["revision"] > timer["revision"]

        # Fail only the browser's next notice GET before delivery, keeping the previous card.
        read_error = page.get_by_text("Notification status unavailable; recording is unchanged.", exact=True)
        page.route(origin + NOTICES, lambda route: route.abort(), times=1)
        expect(read_error).to_be_visible(timeout=6000)
        expect(dismiss).to_be_visible()
        expect(read_error).to_be_hidden(timeout=6000)

        notices = page.request.get(origin + NOTICES).json()["notices"]
        assert len(notices) == 1 and notices[0]["timer_id"] == timer["id"]
        notice_id = notices[0]["id"]
        ack = f"{NOTICES}/{notice_id}/ack"

        def lose_ack_response(route):
            assert route.fetch().ok  # The real server committed, but the browser cannot know that.
            route.abort()

        page.route(origin + ack, lose_ack_response, times=1)
        dismiss.click()
        expect(page.get_by_text("Could not confirm dismissal.", exact=False)).to_be_visible()
        expect(dismiss).to_be_hidden(timeout=6000)
        final = page.request.get(origin + NOTICES).json()["notices"]
        assert [(notice["id"], notice["acknowledged"]) for notice in final] == [(notice_id, True)]
        assert page.request.get(origin + TIMERS).json()["timers"][0]["revision"] == due["revision"]

        action = f"{TIMERS}/{timer['id']}/focus-action"
        with page.expect_response(response_for(action, "POST")) as take_break_response:
            take_break.click()
        assert take_break_response.value.ok
        expect(page.get_by_role("button", name="Resume work", exact=True)).to_be_visible()
        assert [urlsplit(request.url).path for request in writes] == [DEFAULTS, ack, action]
        payload = writes[-1].post_data_json
        assert payload["expected_revision"] == due["revision"]
        assert payload["expected_generation"] == due["focus"]["generation"]
        assert page.evaluate("window.notificationCalls") == []
        assert not errors


def test_sqlite_agenda_keeps_desktop_notice_companions(browser, tmp_path):
    from playwright.sync_api import expect

    with sqlite_browser_daemon(tmp_path / "local.sqlite") as origin:
        context = browser.new_context(timezone_id="UTC")
        try:

            def local_only(route):
                assert route.request.url.startswith(origin + "/"), "Unexpected off-origin SQLite request"
                route.continue_()

            context.route("**/*", local_only)
            page = context.new_page()
            control_visibility(page)
            reads = observe_reads(page)
            with page.expect_response(response_for(DEFAULTS)) as startup_defaults:
                page.goto(origin + "/agenda-preview")
            assert startup_defaults.value.ok
            expect(page.get_by_role("heading", name="History & Plans", exact=True)).to_be_visible()
            companions = (TIMERS, DEFAULTS, CAPABILITY)

            def check_local(counts):
                # The local-only Notifications bell can also make its own notice read.
                assert counts[NOTICES] >= 1
                assert all(counts[path] == 1 for path in companions), counts

            check_local(Counter(reads))
            check_local(tick(page, reads, NOTICES, *companions))
            visibility(page, "hidden")
            # The local Focus notice poll never had the hosted visibility gate.
            check_local(tick(page, reads, NOTICES, *companions))
        finally:
            context.close()
