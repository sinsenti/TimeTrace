"""#154: built React denial/deep-link probes, real loopback API and disposable PG.

Only capability failure responses are faked; supported page/API responses are real.
This deliberately excludes #152 Statistics/SQL dispatch and #153 Weekly Review.
"""

import re
from urllib.parse import urlsplit

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_exclusion_guards_154 import DEFERRED_PREFIXES, SYNTHETIC_ID
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


def excluded_request(url):
    path = urlsplit(url).path
    return any(path == prefix or path.startswith(prefix + "/") for prefix in DEFERRED_PREFIXES) or (
        path.startswith("/timer-notifications/") and path.endswith(("/claim", "/result"))
    )


def seed_stale_browser_state(context):
    context.add_init_script("""localStorage.setItem('timetrace_user_settings', JSON.stringify({
        appearance: 'light', idleDetectorEnabled: true, sql_enabled: true,
        google: true, assistant: true, daemon: true}));
      sessionStorage.setItem('timetrace_assistant_drawer', JSON.stringify({open: true,
        selected: '00000000-0000-7000-8000-000000000154'}));""")


def assert_deferred_controls_absent(page):
    # Include hidden accessible controls: CSS concealment alone is not exclusion.
    for role, name in (
        ("button", r"Assistant|Connect(?: Google Calendar)?|Allow browser notifications.*"),
        ("link", r"Assistant|AI (?:settings|providers)|Google Calendar"),
        ("checkbox", r".*(?:idle|inactivity|sound|SQL).*"),
        ("tab", r"AI|Providers|Google Calendar"),
    ):
        assert page.get_by_role(role, name=re.compile(name, re.I), include_hidden=True).count() == 0
    assert page.get_by_role("dialog", name=re.compile("Assistant|Google", re.I), include_hidden=True).count() == 0


@pytest.mark.parametrize("width", [1440, 390], ids=["desktop", "phone-layout"])
def test_built_available_pages_ignore_deferred_deep_links_and_storage(plan_runtime_url, tmp_path, width):
    with hosted_task_browser(plan_runtime_url, tmp_path, width=width) as (page, origin, _restart):
        expect = pytest.importorskip("playwright.sync_api").expect
        seed_stale_browser_state(page.context)
        errors, requests, failures = [], [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: requests.append((request.method, request.url)))
        page.on(
            "response",
            lambda response: failures.append((response.status, response.url)) if response.status >= 400 else None,
        )
        assistant = f"assistant_chat={SYNTHETIC_ID}"
        destinations = [
            ("/settings/ai", "Workspace Preferences"),
            ("/settings?category=providers", "Workspace Preferences"),
            ("/settings-preview?category=ai", "Workspace Preferences"),
            ("/settings-preview?category=providers", "Workspace Preferences"),
            ("/settings-preview?category=google", "Workspace Preferences"),
            ("/settings-preview?google=complete#google-calendar", "Workspace Preferences"),
            (f"/tasks-preview?{assistant}", "Tasks"),
            (f"/agenda-preview?date=2090-05-04&{assistant}", "Agenda"),
            (f"/calendar-preview?date=2090-05-04&view=timeGridDay&{assistant}", "Calendar"),
            (f"/timer-settings-preview?tab=focus&{assistant}", "Focus & goals"),
        ]
        for path, heading in destinations:
            response = page.goto(origin + path)
            assert response.status == 200
            page.get_by_role("heading", name=heading, exact=True).wait_for()
            page.wait_for_load_state("networkidle")
            page.keyboard.press("Control+Shift+A")
            assert_deferred_controls_absent(page)
            if heading == "Workspace Preferences":
                expect(page.get_by_role("button", name="Save workspace Preferences", exact=True)).to_be_enabled()
                page.get_by_text(
                    "Google Calendar, Assistant, raw SQL and daemon inactivity settings are unavailable on hosted.",
                    exact=True,
                ).wait_for()
            elif heading == "Tasks":
                page.get_by_role("button", name="Create task", exact=True).click()
                page.get_by_role("dialog", name="Create task", exact=True).wait_for()
                expect(page.get_by_label("Task title", exact=True)).to_be_editable()
                assert_deferred_controls_absent(page)
                page.get_by_role("dialog", name="Create task", exact=True).get_by_role(
                    "button", name="Cancel", exact=True
                ).click()
            elif heading in {"Agenda", "Calendar"}:
                if heading == "Calendar" and width == 390:
                    page.get_by_role("button", name="Calendar options", exact=True).click()
                    options = page.get_by_role("dialog", name="Calendar options", exact=True)
                    expect(options.get_by_role("button", name="Add all-day event", exact=True)).to_be_enabled()
                    assert_deferred_controls_absent(page)
                    options.get_by_role("button", name="Close Calendar options", exact=True).click()
                else:
                    expect(page.get_by_role("button", name="Add all-day event", exact=True)).to_be_enabled()
            else:
                page.get_by_role("button", name="Edit routine", exact=True).click()
                expect(
                    page.get_by_role("combobox", name=re.compile("^When time is up")).locator("option")
                ).to_have_text(
                    [
                        "Notify me; keep recording",
                    ]
                )
                assert_deferred_controls_absent(page)
                page.get_by_role("button", name="Close editor", exact=True).click()
            if width == 390:
                page.get_by_role("button", name="More", exact=True).click()
                page.get_by_role("dialog", name="More pages", exact=True).wait_for()
                assert_deferred_controls_absent(page)
                page.get_by_role("button", name="Close", exact=True).click()

        # Actual history restoration and reload do not revive the retained drawer.
        page.go_back()
        page.get_by_role("heading", name="Calendar", exact=True).wait_for()
        page.go_forward()
        page.get_by_role("heading", name="Focus & goals", exact=True).wait_for()
        page.reload()
        page.get_by_role("heading", name="Focus & goals", exact=True).wait_for()
        page.wait_for_load_state("networkidle")
        assert_deferred_controls_absent(page)
        assert not [(method, url) for method, url in requests if excluded_request(url)]
        assert all(method in {"GET", "HEAD"} for method, _ in requests), requests
        assert errors == failures == []


@pytest.mark.parametrize("fault", ["unavailable", "missing", "contradictory"])
def test_built_deferred_entry_fails_closed_until_capabilities_confirmed(plan_runtime_url, tmp_path, fault):
    with hosted_task_browser(plan_runtime_url, tmp_path, width=390) as (page, origin, _restart):
        seed_stale_browser_state(page.context)
        errors, requests = [], []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: requests.append((request.method, request.url)))
        capabilities = {"preferences": True, "google": False, "assistant": False, "sql": False, "daemon": False}
        payload = (
            {"detail": "Synthetic capability outage"}
            if fault == "unavailable"
            else ({"preferences": True} if fault == "missing" else {**capabilities, "google": True})
        )
        page.route(
            "**/api/workspace/capabilities",
            lambda route: route.fulfill(
                status=503 if fault == "unavailable" else 200,
                json=payload,
            ),
        )
        page.goto(origin + f"/settings-preview?category=providers&assistant_chat={SYNTHETIC_ID}#google-calendar")
        page.get_by_role("button", name="Retry workspace", exact=True).wait_for()
        assert page.get_by_role("button", name="Save workspace Preferences", exact=True).count() == 0
        assert_deferred_controls_absent(page)
        page.keyboard.press("Control+Shift+A")
        assert_deferred_controls_absent(page)
        assert not any(url.endswith("/api/workspace/preferences") for _, url in requests)
        page.unroute("**/api/workspace/capabilities")
        page.get_by_role("button", name="Retry workspace", exact=True).click()
        page.get_by_role("heading", name="Workspace Preferences", exact=True).wait_for()
        page.wait_for_load_state("networkidle")
        assert_deferred_controls_absent(page)
        assert not [(method, url) for method, url in requests if excluded_request(url)]
        assert all(method in {"GET", "HEAD"} for method, _ in requests)
        assert errors == []
