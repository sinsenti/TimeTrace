"""Public daemon seams used by the read-only Statistics preview."""

from datetime import datetime
from zoneinfo import ZoneInfo


def test_unbuilt_statistics_preview_links_to_exact_current_dashboard(client, monkeypatch, tmp_path):
    from timetrace.interfaces.api.routers import web

    monkeypatch.setattr(web, "STATIC_DIR", tmp_path)
    dashboard = client.get("/api/dashboards").json()[0]
    query = f"dashboard={dashboard['id']}"
    response = client.get(f"/stats-preview?{query}")
    assert response.status_code == 503
    assert f'href="/stats?{query}"' in response.text
    assert client.get("/stats").status_code == 200


def test_saved_statistics_reads_keep_filters_comparison_and_independent_scalars(client):
    def post(path, payload, status):
        response = client.post(path, json=payload)
        assert response.status_code == status, response.text
        return response.json()

    task_a, task_b = [post("/api/tasks", {"title": title}, 201)["id"] for title in ("Field A", "Field B")]
    work_ids = []
    for day, task, start, end, tags in [
        ("05", task_a, "09:00", "09:30", "#a #b"),
        ("05", task_a, "09:00", "10:30", "#a #b"),
        ("05", task_b, "09:00", "10:00", "#a"),
        ("04", task_a, "09:00", "10:00", "#a"),
    ]:
        work_ids.append(
            post(
                "/recorded-work",
                {
                    "task_id": task,
                    "start_time": f"2000-01-{day}T{start}:00Z",
                    "end_time": f"2000-01-{day}T{end}:00Z",
                    "tags": tags,
                },
                201,
            )["id"]
        )
    work = [client.get(f"/recorded-work/{identifier}").json() for identifier in work_ids]
    # Use the daemon's actual local day for these fixed instants (09:00 UTC can be
    # on the previous local day in far-west zones). Relative comparison stays one day.
    probe = post("/analytics/query", {"query": {"source": "sessions", "measure": "session_count"}}, 200)
    zone = ZoneInfo(probe["meta"]["timezone"])
    local_day = datetime.fromisoformat("2000-01-05T09:00:00Z").astimezone(zone).date().isoformat()
    dashboard = post("/api/dashboards", {"name": "Saved field checks"}, 201)
    path = f"/api/dashboards/{dashboard['id']}"
    date_range = {"preset": "custom", "start_date": local_day, "end_date": local_day}
    recorded = {"source": "recorded_work", "date_range": date_range}
    sessions = {
        "source": "sessions",
        "measure": "sum_duration",
        "date_range": date_range,
        "group_by": ["tag"],
        "filters": [{"field": "tag", "op": "in", "values": ["#a", "#b"]}],
    }
    queries = [
        {**recorded, "measure": "elapsed_recorded_time", "chart": "tile"},
        {**recorded, "measure": "recorded_task_time", "chart": "table", "group_by": ["task"], "limit": 1},
        {**sessions, "tag_attribution": "fan_out", "comparison": {"mode": "previous_period"}},
        {**sessions, "tag_attribution": "split_evenly"},
        {**sessions, "group_by": [], "filters": [], "chart": "tile", "comparison": {"mode": "previous_period"}},
    ]
    ids = [
        post(f"{path}/widgets", {"title": "Saved report", "spec": {"mode": "structured", "query": query}}, 201)["id"]
        for query in queries
    ]
    detail = client.get(path).json()
    assert [widget["id"] for widget in detail["widgets"]] == ids
    different_zone = "Pacific/Honolulu" if zone.key != "Pacific/Honolulu" else "Etc/UTC"
    results = [
        post(
            "/analytics/query",
            {"first_day_of_week": 0, "timezone": different_zone, "query": widget["spec"]["query"]},
            200,
        )
        for widget in detail["widgets"]
    ]
    elapsed, task_time, fan_out, split, compared_tile = results
    assert [elapsed["total"], task_time["total"]] == [1.5, 2.5]
    assert task_time["meta"]["truncated"] and [row["value"] for row in task_time["rows"]] == [1.5]
    assert [compared_tile["total"], compared_tile["comparison_total"], compared_tile["rows"][0]["delta"]] == [3, 1, 2]
    assert fan_out["comparison"]["alignment"] == "by_key"
    assert {row["keys"][0]: row["comparison_value"] for row in fan_out["rows"]} == {"#a": 1, "#b": None}
    assert [fan_out["total"], split["total"]] == [None, None]
    assert [fan_out["meta"]["totals_overlap"], split["meta"]["totals_overlap"]] == [True, False]
    assert {row["keys"][0]: row["value"] for row in fan_out["rows"]} == {"#a": 3, "#b": 2}
    assert {row["keys"][0]: row["value"] for row in split["rows"]} == {"#a": 2, "#b": 1}
    assert all(result["meta"]["first_day_of_week"] == 0 for result in results)
    assert all(result["meta"]["timezone"] == zone.key and result["meta"]["warnings"] for result in results)
    assert client.get(path).json() == detail
    assert [client.get(f"/recorded-work/{row['id']}").json() for row in work] == work
