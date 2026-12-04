"""One exact saved-work inspector, built React and replacement PostgreSQL server."""

import pytest
from hosted_task_browser_support import hosted_task_browser
from test_hosted_manual_recording import draft_for
from test_hosted_native_plans import plan_runtime_url as plan_runtime_url
from test_hosted_work_corrections import correction_secret as correction_secret
from test_hosted_work_corrections import pg_engine as pg_engine
from test_hosted_work_corrections import recording_runtime_url as recording_runtime_url


@pytest.mark.parametrize("mode,width", [("calendar", 1440), ("agenda", 1440), ("agenda", 390)])
def test_exact_inspector_correction_and_explicit_attachment_survive_replacement(
    recording_runtime_url, tmp_path, mode, width
):
    from playwright.sync_api import expect

    with hosted_task_browser(recording_runtime_url, tmp_path, width=width) as (page, origin, restart):
        page.set_default_timeout(7000)
        errors, writes, reads = [], [], []
        page.on("request", lambda request: reads.append(request.url) if request.method == "GET" else None)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("request", lambda request: writes.append(request.url) if request.method == "POST" else None)
        task = page.request.post(origin + "/api/tasks", data={"title": "Correction fieldwork"}).json()
        plan = page.request.post(
            origin + "/scheduled-sessions",
            data={"task_id": task["id"], "start_time": "2025-01-02T09:00:00Z", "end_time": "2025-01-02T10:00:00Z"},
        ).json()
        draft = draft_for(plan, linked=False)
        approval = page.request.post(origin + "/recorded-work/preview", data=draft).json()
        work = page.request.post(
            origin + "/recorded-work",
            data={**draft, "operation_id": "seed-work", "consent_token": approval["consent_token"]},
        ).json()
        page.goto(origin + f"/{mode}-preview?date=2025-01-03&entry={work['id']}")
        inspector = page.get_by_role("region", name="Recorded work details", exact=True)
        inspector.get_by_role("button", name="Adjust saved actual time", exact=True).click()
        dialog = page.get_by_role("dialog", name="Correct saved time", exact=True)
        dialog.get_by_role("button", name="Preview correction", exact=True).click()
        dialog.get_by_role("button", name="Enable time adjustments", exact=True).click()
        dialog.get_by_role("button", name="Preview correction", exact=True).click()
        expect(dialog.get_by_role("region", name="Signed correction preview")).to_be_visible()
        restart()  # A signed preview from process A must commit on process B.
        dialog.get_by_role("button", name="Apply approved correction", exact=True).click()
        expect(dialog).not_to_be_visible()
        corrected = page.request.get(origin + "/recorded-work/" + work["id"]).json()
        assert corrected["start_time"] == "2025-01-02T08:54:37.123456Z"
        assert corrected["end_time"] == work["end_time"]
        assert corrected["scheduled_session_id"] is None
        inspector.get_by_role("button", name="Change scheduled-session association", exact=True).click()
        association = page.get_by_role("dialog", name="Change scheduled-session association", exact=True)
        association.get_by_label("Scheduled session ID", exact=True).fill(plan["id"])
        association.get_by_role("button", name="Preview association", exact=True).click()
        expect(association.get_by_role("region", name="Association review")).to_contain_text(plan["id"])
        captured = {}

        def lose_reply(route):
            response = route.fetch()
            assert response.status == 200, response.text()
            captured.update(response.json())
            route.abort("failed")

        page.route(origin + f"/recorded-work/{work['id']}/association", lose_reply)
        association.get_by_role("button", name="Apply reviewed association", exact=True).click()
        expect(association.get_by_role("alert")).to_contain_text("not acknowledged")
        page.unroute(origin + f"/recorded-work/{work['id']}/association", lose_reply)
        restart()
        page.reload()
        # Shared timer bootstrap automatically reads the retained operation receipt; never replays it.
        expect(inspector).to_contain_text(plan["id"])
        assert origin + "/operations/" + captured["operation_id"] in reads
        expect(page.get_by_role("button", name="Check saved association", exact=True)).to_have_count(0)
        current = page.request.get(origin + "/recorded-work/" + work["id"]).json()
        assert current["revision"] == 3
        assert current["start_time"] == corrected["start_time"]
        assert current["end_time"] == work["end_time"]
        assert captured["associated_work_id"] == work["id"]
        inspector.get_by_role("button", name="Change scheduled-session association", exact=True).click()
        association.get_by_label("Detach from scheduled session", exact=True).check()
        association.get_by_role("button", name="Preview association", exact=True).click()
        association.get_by_role("button", name="Apply reviewed association", exact=True).click()
        expect(association).not_to_be_visible()
        page.reload()
        expect(inspector).to_contain_text("Linked scheduled session: None")
        final = page.request.get(origin + "/recorded-work/" + work["id"]).json()
        assert final["id"] == work["id"] and final["revision"] == 4
        assert final["scheduled_session_id"] is None
        assert page.request.get(origin + "/scheduled-sessions/" + plan["id"]).json() == {**plan, "revision": 3}
        assert len([url for url in writes if url.endswith("/association")]) == 2
        assert not any("google-calendar" in url for url in writes)
        assert errors == []
