#!/usr/bin/env python3
"""Opt-in busy synthetic Preview benchmark; stdout is sanitized JSON Lines only."""

import argparse
import contextlib
import datetime as dt
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlencode
from uuid import UUID

PROBE = Path(__file__).with_name("probe.js").read_text()


def routes(args):
    day = str(args.day)
    week = str(args.day - dt.timedelta(days=args.day.weekday()))
    return {
        "agenda": ("/agenda-preview", {"date": day}),
        "calendar": ("/calendar-preview", {"date": day, "view": "timeGridDay"}),
        "tasks": ("/tasks-preview", {"view": args.tasks_view}),
        "taskDetail": ("/task-detail-preview", {"task": str(args.task)}),
        "statistics": ("/stats-preview", {"date": day}),
        "habits": ("/habits-preview", {}),
        "revision": ("/revision-preview", {"date": day}),
        "focus": ("/timer-settings-preview", {"date": day}),
        "preferences": ("/settings-preview", {}),
        "weekly": ("/weekly-review-preview", {"week_start": week}),
    }


def sequence(args):
    for index in range(args.warm + 1):
        for route, (path, params) in routes(args).items():
            yield (
                route,
                f"{path}?{urlencode(params)}" if params else path,
                ("initial-visit" if index == 0 else "warm-navigation"),
                index,
            )
    if args.warm_reloads:
        for route, (path, params) in routes(args).items():
            url = f"{path}?{urlencode(params)}" if params else path
            yield route, url, "reload-primer", 0
            for index in range(1, args.warm + 1):
                yield route, url, "warm-reload", index


def emit(args, route, phase, sample, report):
    print(
        json.dumps(
            {
                **report,
                "route": route,
                "phase": phase,
                "sample": sample,
                "run": args.run,
                "environment": "frankfurt-preview" if args.origin else "loopback-postgresql",
                "network": "unshaped-host-network" if args.origin else "unshaped-loopback",
                "region": "fra1" if args.origin else None,
                "sha": args.sha,
                "fixture": "busy-165",
                "historyAnchor": str(args.day),
                "tasksView": args.tasks_view,
            },
            allow_nan=False,
            separators=(",", ":"),
        ),
        flush=True,
    )


@contextlib.contextmanager
def local_server(args):
    from sqlalchemy.engine import make_url

    raw = os.getenv("TIMETRACE_READINESS_DATABASE_URL", "")
    database = make_url(raw)
    if (
        (database.drivername, database.host, database.database, database.username)
        != (
            "postgresql+psycopg",
            "127.0.0.1",
            "tt_spike",
            "tt_bench",
        )
        or not database.port
        or database.query
    ):
        raise ValueError("requires the disposable loopback tt_bench role")
    stage = args.stage.resolve()
    assets = stage / "deploy/vercel/workspace-assets"
    python = stage / ".venv/bin/python"
    if not python.is_file() or not (assets / "workspace-manifest.json").is_file():
        raise ValueError("requires a built full Preview stage")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    script = (
        "from pathlib import Path; import uvicorn; from timetrace.hosted import create_hosted_app; "
        f"uvicorn.run(create_hosted_app(workspace_ui=True, preview_origin={origin!r}, "
        f"workspace_assets=Path({str(assets)!r})), host='127.0.0.1', port={port}, access_log=False)"
    )
    with tempfile.TemporaryDirectory(prefix="tt-preview-readiness-") as temp:
        env = {
            **os.environ,
            "PYTHONPATH": str(stage / "src"),
            "TIMETRACE_HOSTED_DATABASE_URL": raw,
            "TIMETRACE_DB_FILE": str(Path(temp) / "never.sqlite"),
            "TIMETRACE_IDLE_DETECTION_ENABLED": "false",
            "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
            "LANGSMITH_TRACING": "false",
        }
        with subprocess.Popen(
            [str(python), "-P", "-c", script], env=env, cwd=temp, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        ) as process:
            try:
                for _ in range(150):
                    if process.poll() is not None:
                        break
                    try:
                        with socket.create_connection(("127.0.0.1", port), timeout=0.1):
                            break  # TCP only: don't warm schema/middleware with a health request.
                    except OSError:
                        time.sleep(0.1)
                else:
                    raise RuntimeError("server did not start")
                if process.poll() is not None:
                    raise RuntimeError("server exited")
                yield origin
            finally:
                if process.poll() is None:
                    process.terminate()
                    try:
                        process.wait(timeout=10)
                    except subprocess.TimeoutExpired:
                        process.kill()


def run_local(args):
    from playwright.sync_api import TimeoutError as BrowserTimeout
    from playwright.sync_api import sync_playwright

    failed = False
    with local_server(args) as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv("TIMETRACE_TEST_CHROME"))
        phone = args.width == 390
        page = browser.new_page(
            viewport={"width": args.width, "height": 844 if phone else 1000},
            is_mobile=phone,
            has_touch=phone,
            timezone_id=args.zone,
        )
        page.add_init_script(PROBE + "\nttPreviewReadiness.observe();")
        for route, path, phase, index in sequence(args):
            try:
                if phase == "warm-reload":
                    page.reload(wait_until="commit")
                else:
                    page.goto(origin + path, wait_until="commit")
                page.wait_for_function(
                    "ttPreviewReadiness.snapshot()?.outcome !== 'PENDING' && Boolean(ttPreviewReadiness.snapshot())",
                    timeout=18000,
                )
                report = page.evaluate("ttPreviewReadiness.snapshot()")
            except BrowserTimeout:
                report = {"outcome": "FAIL", "reason": "navigation-or-observation-timeout"}
            if report.get("viewport", {}).get("width") != args.width and report["outcome"] == "PASS":
                report = {"outcome": "UNRUN", "reason": "viewport-mismatch"}
            failed |= report["outcome"] != "PASS"
            emit(args, route, phase, index, report)
        browser.close()
    return int(failed)


def orca(*arguments):
    # Never print raw action effects: they can include URLs and visible text.
    cli = os.getenv("ORCA_CLI_COMMAND", "orca-ide" if sys.platform == "linux" else "orca")
    response = subprocess.run([cli, *arguments, "--json"], capture_output=True, timeout=30, check=False)
    reply = json.loads(response.stdout)
    if not reply.get("ok"):
        raise RuntimeError("Orca browser action unavailable")
    return reply["result"]


def run_hosted(args):
    if args.width == 390:
        for route in routes(args):
            emit(args, route, "initial-visit", 0, {"outcome": "UNRUN", "reason": "orca-viewport-resets-on-navigation"})
        return 2
    page = orca("tab", "create", "--url", "about:blank")["browserPageId"]
    failed = False
    try:
        for route, path, phase, index in sequence(args):
            if phase == "warm-reload":
                orca("reload", "--page", page)
            else:
                orca("goto", "--page", page, "--url", args.origin + path)
            expression = f"""(async () => {{
                if (location.origin !== {json.dumps(args.origin)}) {{
                    return {{outcome:'UNRUN',reason:'owner-session-unavailable'}};
                }}
                {PROBE}
                let result = ttPreviewReadiness.observe({{expectedRoute:{json.dumps(route)},timing:'post-navigation'}});
                while (result.outcome === 'PENDING') {{
                    await new Promise(resolve => setTimeout(resolve, 100));
                    result = ttPreviewReadiness.snapshot();
                }}
                if (document.querySelector('.timer-panel[data-has-timer=true]'))
                    return {{outcome:'UNRUN',reason:'requires-empty-synthetic-timer-state'}};
                return result;
            }})()"""
            report = json.loads(orca("eval", "--page", page, "--expression", expression)["result"])
            if report["outcome"] == "PASS" and report.get("viewport", {}).get("width", 0) < 1000:
                report = {"outcome": "UNRUN", "reason": "desktop-viewport-unavailable"}
            emit(args, route, phase, index, report)
            if report["outcome"] == "UNRUN" or (route == "agenda" and report["outcome"] != "PASS"):
                return 2  # Do not keep navigating if the synthetic session cannot be established.
            failed |= report["outcome"] != "PASS"
    finally:
        orca("tab", "close", "--page", page)
    return int(failed)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--stage", type=Path, help="built committed local full Preview stage")
    target.add_argument("--origin", help="exact protected synthetic Vercel deployment origin, existing owner session")
    parser.add_argument("--sha", required=True, help="operator-verified full deployed or staged Git SHA")
    parser.add_argument("--day", required=True, type=dt.date.fromisoformat)
    parser.add_argument(
        "--task", required=True, type=UUID, help="exact synthetic task in the busy fixture (not exported)"
    )
    parser.add_argument(
        "--width",
        type=int,
        choices=(1440, 390),
        default=1440,
        help="local CSS viewport; hosted desktop uses the actual Orca window",
    )
    parser.add_argument(
        "--zone",
        choices=("UTC", "America/Los_Angeles"),
        default="America/Los_Angeles",
        help="local browser timezone; hosted retains the existing browser timezone",
    )
    parser.add_argument("--warm", type=int, choices=range(1, 21), default=5, metavar="1..20")
    parser.add_argument(
        "--warm-reloads", action="store_true", help="sample warm reloads separately after navigation rounds"
    )
    parser.add_argument("--tasks-view", choices=("kanban", "outline"), default="kanban")
    parser.add_argument("--run", type=int, choices=(1, 2), default=1)
    args = parser.parse_args()
    if not re.fullmatch(r"[a-f0-9]{40}", args.sha):
        parser.error("--sha requires the full lowercase Git SHA")
    if args.origin and not re.fullmatch(r"https://[a-z0-9-]+\.vercel\.app", args.origin):
        parser.error("--origin requires a protected Vercel deploy origin with no path, query or credentials")
    try:
        return run_hosted(args) if args.origin else run_local(args)
    except Exception, KeyboardInterrupt:
        print(
            "Benchmark interrupted or setup unavailable; remaining cases UNRUN. No raw diagnostics exported.",
            file=sys.stderr,
        )
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
