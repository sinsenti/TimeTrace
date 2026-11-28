"""Export just the preview's daemon operations and their referenced models."""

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

    operations = {
        "/agenda": ("get",),
        "/api/tasks/launcher": ("get",),
        "/timers": ("get",),
        "/scheduled-sessions": ("post",),
        "/scheduled-sessions/{plan_id}": ("get", "put"),
        "/agenda/occurrences/{occurrence_id}": ("get",),
        "/scheduled-sessions/{plan_id}/extend": ("post",),
        "/scheduled-sessions/{plan_id}/removal-preview": ("get",),
        "/scheduled-sessions/{plan_id}/removal": ("post",),
        "/operations/{operation_id}": ("get",),
    }
    paths = {
        path: {method: schema["paths"][path][method] for method in methods} for path, methods in operations.items()
    }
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
