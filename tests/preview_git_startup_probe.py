"""Run the sealed Git ASGI entrypoint in the stage interpreter, without a lifespan or health warmup."""

import os
import re
import sys
from pathlib import Path
from runpy import run_path
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.engine import make_url

from timetrace.db import hosted


def main():
    runtime = make_url(os.environ["TIMETRACE_FULL_PREVIEW_LOCAL_TEST_URL"])
    assert (runtime.drivername, runtime.host, runtime.database, runtime.username) == (
        "postgresql+psycopg",
        "127.0.0.1",
        "timetrace_full_preview",
        "timetrace_full_runtime",
    )
    assert runtime.port and not runtime.query
    states = {}

    def observe(phase):
        states[phase] = any(name == "langgraph" or name.startswith("langgraph.") for name in sys.modules)

    connections = []
    real_engine = hosted.hosted_engine

    def loopback_engine(url):
        # Substitute only after the actual Git entrypoint validates TLS/URL and the asset seal.
        assert url.host == "ep-synthetic-pooler.us-east-2.aws.neon.tech"
        assert url.query["sslmode"] == "verify-full" and url.query["sslrootcert"]
        engine = real_engine(runtime)
        event.listen(engine, "checkout", lambda *_: connections.append(None))
        return engine

    observe("before Git entrypoint")
    assert not any(states.values()), states
    origin = "https://timetrace-synthetic.vercel.app"
    entrypoint = Path("deploy/vercel/git_app.py")
    with patch.object(hosted, "hosted_engine", side_effect=loopback_engine) as engine_factory:
        app = run_path(str(entrypoint))["app"]
        observe("after Git entrypoint")
        assert not connections, "Preview construction opened a database connection"
        client = TestClient(app, base_url=origin)
        shell = client.get("/agenda-preview")
        observe("after document request")
        if "VERCEL_GIT_COMMIT_REF" not in os.environ:
            assert shell.status_code == 404
            health = client.get("/health")
            assert health.status_code == 503 and health.json() == {"detail": "Preview unavailable."}
            assert health.headers["cache-control"] == "no-store"
            engine_factory.assert_not_called()
            assert not connections
        else:
            assert shell.status_code == 200 and 'content="hosted-native-plans"' in shell.text
            assert shell.headers["cache-control"] == "no-store" and connections
            asset_path = re.search(r'src="(/static/react-agenda/assets/[^"?]+\.js)"', shell.text)
            assert asset_path is not None, "no built entry script in Preview document"
            asset = client.get(asset_path[1])
            observe("after built asset request")
            assert asset.status_code == 200 and asset.headers["cache-control"] == "no-store"
            assert (
                asset.content
                == (entrypoint.parent / "workspace-assets" / asset_path[1].removeprefix("/static/")).read_bytes()
            )
            agenda = client.get(
                "/agenda",
                params={"start": "2026-12-05T00:00:00Z", "end": "2026-12-06T00:00:00Z", "include_task_titles": "true"},
            )
            observe("after Agenda read")
            assert agenda.status_code == 200 and agenda.headers["cache-control"] == "no-store"
            assert isinstance(agenda.json()["items"], list) and isinstance(agenda.json()["task_titles"], dict)
            for path in ("/api/ai/status", "/google-calendar/status", "/analytics/sql", "/docs", "/idle/status"):
                assert client.get(path).status_code == 404, path
    assert not any(states.values()), f"Assistant graph loaded without a local turn: {states}"


if __name__ == "__main__":
    main()
