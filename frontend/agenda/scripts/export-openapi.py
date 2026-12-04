"""Export the preview's local and supported hosted operations and referenced models."""

import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory


def export():
    with TemporaryDirectory(prefix="timetrace-openapi-") as directory:
        # App imports initialize settings and timer state. Never use ambient user paths.
        os.environ["TIMETRACE_DB_FILE"] = str(Path(directory) / "openapi.db")
        os.environ["TIMETRACE_TIMER_STATE_FILE"] = str(Path(directory) / "active_timer.json")
        from timetrace.main import create_daemon_app

        schema = create_daemon_app().openapi()

    from fastapi import FastAPI

    from timetrace.interfaces.api.routers.hosted_calendar import router as calendar_router
    from timetrace.interfaces.api.routers.workspace_preferences import router as preferences_router

    # Export the actual hosted handlers without constructing an engine or requiring the hosted extra.
    hosted_contract = FastAPI()
    from timetrace.interfaces.api.routers.hosted_statistics import router as statistics_router

    hosted_contract.include_router(statistics_router)
    hosted_contract.include_router(calendar_router)
    hosted_contract.include_router(preferences_router)
    hosted_schema = hosted_contract.openapi()
    for path in (
        "/api/workspace/capabilities",
        "/api/workspace/preferences",
        "/analytics/query/export",
        "/analytics/inspection",
        "/calendar/compatibility-rows",
    ):
        schema["paths"][path] = hosted_schema["paths"][path]
    schema["components"]["schemas"].update(hosted_schema["components"]["schemas"])

    operations = {
        "/analytics/inspection": ("post",),
        "/api/workspace/capabilities": ("get",),
        "/api/workspace/preferences": ("get", "put"),
        "/agenda": ("get",),
        "/calendar/compatibility-rows": ("get",),
        "/agenda/legacy/{session_id}": ("get",),
        "/all-day-events": ("get", "post"),
        "/all-day-events/{occurrence_id}/change": ("post",),
        "/habits": ("get", "post"),
        "/habits/{habit_id}": ("put", "delete"),
        "/habits/{habit_id}/log": ("post",),
        "/habits/{habit_id}/stats": ("get",),
        "/weekly-review": ("get",),
        "/api/dashboards": ("get", "post"),
        "/api/dashboards/starters": ("post",),
        "/api/dashboards/reorder": ("post",),
        "/api/dashboards/{dashboard_id}": ("get", "put", "delete"),
        "/api/dashboards/{dashboard_id}/reset": ("post",),
        "/api/dashboards/{dashboard_id}/widgets": ("post",),
        "/api/dashboards/{dashboard_id}/widgets/{widget_id}": ("put", "delete"),
        "/api/dashboards/{dashboard_id}/widgets/reorder": ("post",),
        "/analytics/capabilities": ("get",),
        "/analytics/query": ("post",),
        "/analytics/query/export": ("post",),
        "/analytics/sql": ("post",),
        "/analytics/sql/schema": ("get",),
        "/api/agenda/export": ("get",),
        "/api/ai/settings": ("get", "put"),
        "/api/ai/status": ("get",),
        "/api/ai/conversations": ("get", "post"),
        "/api/ai/conversations/{conversation_id}": ("get", "patch", "delete"),
        "/api/ai/conversations/{conversation_id}/messages": ("post",),
        "/api/ai/insights/weekly-review/current": ("get",),
        "/api/ai/drafts/batches": ("get",),
        "/api/ai/drafts/batches/{batch_id}": ("get",),
        "/api/ai/drafts/batches/{batch_id}/accept": ("post",),
        "/api/ai/drafts/batches/{batch_id}/reject": ("post",),
        "/api/ai/drafts/batches/{batch_id}/undo": ("post",),
        "/api/ai/drafts/batches/{batch_id}/reapply": ("post",),
        "/api/ai/drafts/overlay": ("get",),
        "/api/ai/instruction-proposals/{proposal_id}": ("get",),
        "/api/ai/instruction-proposals/{proposal_id}/accept": ("post",),
        "/api/ai/instruction-proposals/{proposal_id}/reject": ("post",),
        "/api/ai/providers": ("get", "post"),
        "/api/ai/providers/catalog": ("get",),
        "/api/ai/providers/test": ("post",),
        "/api/ai/providers/{config_id}": ("put", "delete"),
        "/api/ai/providers/{config_id}/models": ("get",),
        "/api/ai/providers/{config_id}/activate": ("post",),
        "/api/tasks/launcher": ("get",),
        "/api/tasks": ("get", "post"),
        "/api/tasks/{task_id}": ("get", "put", "delete"),
        "/api/tasks/{task_id}/tree": ("get",),
        "/api/tasks/{task_id}/stats": ("get",),
        "/api/tasks/{task_id}/clear-scheduled-sessions": ("post",),
        "/api/tasks/statuses": ("get", "post"),
        "/api/tasks/statuses/{status_id}": ("put", "delete"),
        "/api/tasks/completed": ("delete",),
        "/api/task-reviews": ("post",),
        "/timers": ("get", "post"),
        "/timers/{timer_id}/{action}": ("post",),
        "/timers/{timer_id}/discard": ("post",),
        "/timers/{timer_id}/focus-action": ("post",),
        "/timers/{timer_id}/focus-settings": ("post",),
        "/timer-focus/defaults": ("get", "post"),
        "/timer-focus/initialize": ("post",),
        "/timer-notifications": ("get",),
        "/timer-notifications/capability": ("get",),
        "/timer-notifications/{event_id}/ack": ("post",),
        "/goals": ("get", "post"),
        "/goals/{goal_id}": ("put",),
        "/goal-reporting-context": ("get", "put"),
        "/timers/{timer_id}/stop-review": ("post",),
        "/timers/{timer_id}/stop-preview": ("post",),
        "/timers/{timer_id}/stop-commit": ("post",),
        "/operations/{operation_id}": ("get",),
        "/idle/toggle": ("post",),
        "/scheduled-sessions": ("post",),
        "/scheduled-sessions/{plan_id}": ("get", "put"),
        "/agenda/occurrences/{occurrence_id}": ("get",),
        "/scheduled-sessions/{plan_id}/extend": ("post",),
        "/scheduled-sessions/{plan_id}/removal-preview": ("get",),
        "/scheduled-sessions/{plan_id}/removal": ("post",),
        "/timers/correction-initialize": ("post",),
        "/timers/{timer_id}/correction-preview": ("post",),
        "/timers/{timer_id}/correction": ("post",),
        "/recorded-work-progress": ("get",),
        "/recorded-work": ("post",),
        "/recorded-work/preview": ("post",),
        "/google-calendar/record-and-publish": ("post",),
        "/recorded-work/{work_id}": ("get", "delete"),
        "/recorded-work/{work_id}/note": ("patch",),
        "/recorded-work/{work_id}/association-preview": ("post",),
        "/recorded-work/{work_id}/association": ("post",),
        "/recorded-work/{work_id}/correction-preview": ("post",),
        "/recorded-work/{work_id}/correction": ("post",),
        "/revision/day-history": ("get",),
        "/revision/day-summary": ("get",),
        "/revision/day-review": ("post",),
        "/rating-definitions": ("get", "post"),
        "/rating-definitions/{def_id}": ("put", "delete"),
        "/rating-entries": ("get", "post", "delete"),
        "/sessions": ("get",),
        "/sessions/{session_id}": ("get", "put", "delete"),
    }
    paths = {
        path: {method: schema["paths"][path][method] for method in methods} for path, methods in operations.items()
    }
    # The same client serves both stores. Hosted task writes additionally require the
    # ETag read with the draft; the daemon deliberately keeps its existing wire behavior.
    for path, methods in {
        "/api/tasks": ("post",),
        "/api/tasks/{task_id}": ("put", "delete"),
        "/api/tasks/{task_id}/clear-scheduled-sessions": ("post",),
        "/api/tasks/statuses": ("post",),
        "/api/tasks/statuses/{status_id}": ("put", "delete"),
    }.items():
        for method in methods:
            paths[path][method].setdefault("parameters", []).append(
                {
                    "name": "if-match",
                    "in": "header",
                    "required": False,
                    "description": "Hosted task workspace snapshot precondition; unused by the local daemon.",
                    "schema": {"anyOf": [{"type": "string"}, {"type": "null"}]},
                }
            )
    models = {}

    def visit(node):
        if isinstance(node, dict):
            if "$ref" in node:
                prefix = "#/components/schemas/"
                ref = node["$ref"]
                if not ref.startswith(prefix):
                    raise ValueError(f"Unexpected OpenAPI reference: {ref}")
                name = ref.removeprefix(prefix)
                if name not in models:
                    models[name] = schema["components"]["schemas"][name]
                    visit(models[name])
            for value in node.values():
                visit(value)
        elif isinstance(node, list):
            for value in node:
                visit(value)

    visit(paths)
    return {
        "openapi": schema["openapi"],
        "info": schema["info"],
        "paths": paths,
        "components": {"schemas": models},
    }


if __name__ == "__main__":
    print(json.dumps(export(), sort_keys=True))
