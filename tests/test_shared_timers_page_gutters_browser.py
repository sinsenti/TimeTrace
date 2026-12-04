"""Built React timer navigation and responsive page alignment on disposable databases."""

import os
import re
from urllib.parse import urlsplit

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_agenda_layout_163_browser import sqlite_agenda_browser
from test_hosted_manual_recording import recording_runtime_url as recording_runtime_url
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_postgres_spike import pg_engine as pg_engine


@pytest.mark.parametrize("backend", ["sqlite", "postgres"])
@pytest.mark.parametrize("width", [1920, 768, 390, 360])
def test_shared_timer_entry_and_responsive_content(request, tmp_path, backend, width):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 after building React")
    pytest.importorskip("playwright.sync_api")
    from playwright.sync_api import expect

    runtime = request.getfixturevalue("recording_runtime_url") if backend == "postgres" else None
    workspace = (
        hosted_task_browser(runtime, tmp_path, width=width) if runtime else sqlite_agenda_browser(tmp_path, width)
    )
    with workspace as (page, origin, _restart):
        traffic, errors = [], []
        page.on("request", lambda req: traffic.append((req.method, urlsplit(req.url).path)))
        page.on("pageerror", lambda error: errors.append(str(error)))
        task = page.request.post(origin + "/api/tasks", data={"title": "Shared timer witness"})
        assert task.ok
        task_id = task.json()["id"]
        panel = page.locator("details").filter(has=page.locator("summary", has_text=re.compile(r"^Timers\b")))
        summary = panel.locator(":scope > summary")
        selected = panel.get_by_role("group", name="Selected timer", exact=True)
        gutter = max(12, min(width * 0.02, 24))
        label_inset = None

        def timer_label_inset():
            # Measure the actual label against the visible control surface, not the page gutter.
            return summary.evaluate("""summary => {
                let surface = summary;
                while (surface.parentElement && getComputedStyle(surface).backgroundColor === "rgba(0, 0, 0, 0)") {
                    surface = surface.parentElement;
                }
                const text = document.createTreeWalker(summary, NodeFilter.SHOW_TEXT);
                while (text.nextNode() && !text.currentNode.textContent.startsWith("Timers")) continue;
                const label = document.createRange();
                label.setStart(text.currentNode, 0);
                label.setEnd(text.currentNode, "Timers".length);
                return label.getBoundingClientRect().left - surface.getBoundingClientRect().left;
            }""")

        def navigate(label, path):
            if width >= 600:
                nav = page.get_by_role("navigation", name="TimeTrace destinations", exact=True)
            else:
                nav = page.get_by_role("navigation", name="TimeTrace mobile navigation", exact=True)
                if label not in {"Agenda", "Calendar", "Tasks"}:
                    nav.get_by_role("button", name="More", exact=True).click()
                    nav = page.get_by_role("navigation", name="More TimeTrace pages", exact=True)
            nav.get_by_role("link", name=label, exact=True).click()
            page.wait_for_url(re.compile(path + r"(?:\?.*)?$"))

        def starts_timer(response):
            return response.url == origin + "/timers" and response.request.method == "POST"

        destinations = [
            ("Tasks", "/tasks-preview", ".tasks-workspace", None),
            ("Statistics", "/stats-preview", ".statistics-dashboard-header", 1312),
            ("Habits", "/habits-preview", ".habit-workspace-header", 1132),
            ("Revision", "/revision-preview", ".revision-toolbar", 1232),
            ("Focus & goals", "/timer-settings-preview", ".focus-settings-content", 1072),
            ("Preferences", "/settings-preview", ".preferences-workspace", 1200),
            ("Weekly review", "/weekly-review-preview", ".weekly-reader", 1180),
            ("Task details", f"/task-detail-preview?task={task_id}", ".td-summary", 1104),
            ("Calendar", "/calendar-preview", ".calendar-workspace", None),
            ("Agenda", "/agenda-preview", ".agenda-preview-body", None),
        ]
        for label, path, selector, desktop_content_width in destinations:
            if label in {"Tasks", "Task details"}:
                page.goto(origin + path)
            else:
                navigate(label, path)
            content = page.locator(selector)
            expect(content).to_be_visible()
            box = content.bounding_box()
            if desktop_content_width and width == 1920:
                expected_edge = (width - desktop_content_width) / 2
                assert box["x"] == pytest.approx(expected_edge, abs=1), path
                assert width - box["x"] - box["width"] == pytest.approx(expected_edge, abs=1), path
            else:
                assert box["x"] == pytest.approx(gutter, abs=1), path
                if desktop_content_width:
                    assert width - box["x"] - box["width"] == pytest.approx(gutter, abs=1), path
            is_wide_reader = desktop_content_width is not None and width == 1920
            app_bar = page.locator(".preview-app-bar").bounding_box()
            assert (app_bar["x"], app_bar["width"]) == pytest.approx((0, width), abs=1), path
            brand = page.locator(".preview-brand").bounding_box()
            assert brand["x"] == pytest.approx(gutter, abs=1), path
            chrome_edge = box["x"] if is_wide_reader else gutter
            if label not in {"Agenda", "Calendar"}:
                title = page.get_by_role("heading", level=1, name=label, exact=True)
                expect(title).to_be_visible()
                title_box = title.bounding_box()
                assert title_box["x"] == pytest.approx(chrome_edge, abs=1), path
                if desktop_content_width is not None:
                    assert title_box["width"] == pytest.approx(box["width"], abs=1), path
            assert page.evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth"), path
            if path == "/agenda-preview":
                expect(summary).to_have_count(0)
                expect(page.get_by_role("region", name="Task to time", exact=True)).to_be_visible()
                if width < 600:
                    expect(page.get_by_role("group", name="Selected timer", exact=True)).to_be_visible()
                    dock = page.get_by_role("group", name="Selected timer", exact=True)
                    assert dock.evaluate("node => getComputedStyle(node).position") == "fixed"
                continue
            expect(summary).to_have_count(1)
            timer_box = summary.bounding_box()
            assert timer_box["x"] == pytest.approx(chrome_edge, abs=1), path
            if desktop_content_width is not None:
                assert timer_box["width"] == pytest.approx(box["width"], abs=1), path
            expect(panel).not_to_have_attribute("open", "")
            compare_inset = label in {"Habits", "Preferences", "Calendar", "Revision"}
            if compare_inset:
                inset = timer_label_inset()
                if label_inset is None:
                    label_inset = inset
                assert inset == pytest.approx(label_inset, abs=1), path
                assert timer_box["height"] >= 44, path
            expect(page.get_by_role("region", name="Task to time", exact=True)).to_have_count(0)
            if label == "Focus & goals":
                page.get_by_role("link", name="Go to active timers", exact=True).click()
            else:
                summary.focus()
                page.keyboard.press("Enter")
            expect(panel.get_by_role("region", name="Task to time", exact=True)).to_be_visible()
            if desktop_content_width is not None:
                open_box = summary.bounding_box()
                assert (open_box["x"], open_box["width"]) == pytest.approx((box["x"], box["width"]), abs=1), path
            expect(page.get_by_role("region", name="Task to time", exact=True)).to_have_count(1)
            expect(page.get_by_role("heading", name="Active timers", exact=True)).to_have_count(1)
            if compare_inset:
                assert timer_label_inset() == pytest.approx(label_inset, abs=1), path
                summary.click(position={"x": timer_box["width"] - 3, "y": 20})
                expect(panel).not_to_have_attribute("open", "")
                summary.press("Space")
                expect(panel).to_have_attribute("open", "")
            assert page.evaluate("document.documentElement.scrollWidth === document.documentElement.clientWidth"), path
            if path == "/tasks-preview":
                panel.get_by_label("Search by task title", exact=True).fill("Shared timer witness")
                with page.expect_response(starts_timer) as start:
                    panel.get_by_role("button", name="Start timer for Shared timer witness", exact=True).click()
                timer = start.value.json()["timer"]
                assert timer["task_id"] == task_id
                timer_id = timer["id"]
                # Wait for the authoritative follow-up read, not only the POST.
                expect(selected.get_by_role("button", name="Pause", exact=True)).to_be_enabled()
            elif path == "/stats-preview":
                expect(selected).to_contain_text("Shared timer witness")
                with page.expect_response(starts_timer) as start:
                    panel.get_by_role("button", name="Start unassigned", exact=True).click()
                other_id = start.value.json()["timer"]["id"]
                expect(selected).to_contain_text("Unassigned")
                expect(selected.get_by_role("button", name="Pause", exact=True)).to_be_enabled()
                panel.get_by_role("button", name=f"Select Shared timer witness · {timer_id[-8:]}").click()
                expect(selected).to_contain_text("Shared timer witness")
            else:
                expect(selected).to_contain_text("Shared timer witness")
            if path == "/habits-preview":
                selected.get_by_role("button", name="Pause", exact=True).click()
                expect(selected.get_by_role("button", name="Resume", exact=True)).to_be_enabled()
                assert page.request.get(origin + f"/timers/{other_id}").json()["state"] == "running"
                navigate("Tasks", "/tasks-preview")
                expect(summary).to_have_text("Timers (2)")
                expect(panel).not_to_have_attribute("open", "")
                card = page.get_by_role("article", name="Shared timer witness", exact=True)
                expect(card).to_be_visible()
                if width < 600:
                    first_card_y = card.bounding_box()["y"]
                    print(f"{backend} {width}px: first Tasks card with a paused timer at y={first_card_y:g}")
                    assert first_card_y < 720

        navigate("Weekly review", "/weekly-review-preview")
        summary.click()
        stop = selected.get_by_role("button", name="Stop & record", exact=True)
        stop.click()
        review = page.get_by_role("dialog").filter(has=page.get_by_role("button", name="Save actual time", exact=True))
        expect(review).to_be_visible()
        review.get_by_role("button", name="Cancel — leave paused", exact=True).click()
        assert page.request.get(origin + f"/timers/{timer_id}").json()["state"] == "paused"

        navigate("Preferences", "/settings-preview")
        expect(summary).to_have_text("Timers (2) · Review needed")
        expect(panel).to_have_attribute("open", "")
        assert timer_label_inset() == pytest.approx(label_inset, abs=1)
        expect(stop).to_be_visible()
        stop.click()
        commit = f"/timers/{timer_id}/stop-commit"
        with page.expect_response(lambda res: res.url == origin + commit and res.request.method == "POST") as saved:
            review.get_by_role("button", name="Save actual time", exact=True).click()
        assert saved.value.ok
        operation_id = saved.value.request.post_data_json["operation_id"]
        receipt = page.request.get(origin + f"/operations/{operation_id}")
        assert receipt.ok
        assert receipt.json()["status"] == "finalized"
        recorded_ids = receipt.json()["result"]["recorded_work_ids"]
        assert recorded_ids and recorded_ids == saved.value.json()["recorded_work_ids"]
        expect(review).not_to_be_visible()
        expect(summary).to_have_text("Timers (1)")
        assert page.request.get(origin + f"/timers/{other_id}").json()["state"] == "running"
        assert traffic.count(("POST", f"/timers/{timer_id}/pause")) == 1
        assert traffic.count(("POST", commit)) == 1
        assert not any(method == "POST" and path.startswith(f"/timers/{other_id}/") for method, path in traffic)
        if runtime:
            expect(page.get_by_role("button", name="Assistant", exact=True)).to_have_count(0)
            assert not any(path.startswith(("/api/ai/", "/api/google/")) for _, path in traffic)
        assert not errors, errors


def test_calendar_start_from_exact_plan_reveals_shared_timers(tmp_path):
    if os.getenv("TIMETRACE_TASK_BROWSER") != "1":
        pytest.skip("set TIMETRACE_TASK_BROWSER=1 after building React")
    expect = pytest.importorskip("playwright.sync_api").expect

    with sqlite_agenda_browser(tmp_path, 1440) as (page, origin, _restart):
        task = page.request.post(origin + "/api/tasks", data={"title": "Linked plan witness"})
        assert task.ok
        day = "2090-05-04"
        plan = page.request.post(
            origin + "/scheduled-sessions",
            data={"task_id": task.json()["id"], "start_time": f"{day}T08:00:00Z", "end_time": f"{day}T09:00:00Z"},
        )
        assert plan.ok
        plan_id = plan.json()["id"]
        page.goto(f"{origin}/calendar-preview?date={day}&view=timeGridDay&entry={plan_id}")
        summary = page.locator("summary", has_text=re.compile(r"^Timers\b"))
        expect(summary).to_have_text("Timers")
        page.get_by_role("button", name="Start working", exact=True).click()
        expect(summary).to_be_focused()
        expect(summary).to_have_text("Timers (1)")
        expect(page.get_by_role("group", name="Selected timer", exact=True)).to_contain_text("Linked plan witness")
        active = page.request.get(origin + "/timers").json()["timers"]
        assert len(active) == 1 and active[0]["scheduled_session_id"] == plan_id
