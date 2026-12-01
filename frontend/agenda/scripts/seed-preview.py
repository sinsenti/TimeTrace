"""Seed a disposable loopback daemon over HTTP; never run against the normal daemon."""

import argparse
import json
import os
import tempfile
from datetime import date, datetime, time, timedelta
from pathlib import Path
from urllib.request import Request, urlopen
from uuid import uuid4
from zoneinfo import ZoneInfo


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--day", type=date.fromisoformat, required=True)
    parser.add_argument("--timezone", type=ZoneInfo, required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dense", action="store_true")
    mode.add_argument("--full", action="store_true", help="seed the fictional field guide across core workspaces")
    args = parser.parse_args()
    today = datetime.now(args.timezone).date()
    if args.day >= today:
        parser.error("--day must be historical to seed confirmed work")
    projection_day = today + timedelta(days=2)
    port = int(os.environ["TIMETRACE_PORT"])
    db = Path(os.environ["TIMETRACE_DB_FILE"])
    if (
        port == 8002
        or not db.is_absolute()
        or db.parent.resolve().parent != Path(tempfile.gettempdir()).resolve()
        or not db.parent.name.startswith("timetrace-react-agenda-")
    ):
        parser.error("use a disposable timetrace-react-agenda-* directory and non-8002 port")

    def api(path, payload=None, method=None):
        body = json.dumps(payload).encode() if payload is not None else None
        req = Request(f"http://127.0.0.1:{port}{path}", body, {"Content-Type": "application/json"}, method=method)
        with urlopen(req, timeout=15) as response:
            return json.load(response)

    if Path(api("/health")["db_file"]) != db or api("/api/tasks?status=all&limit=1") or api("/timers")["timers"]:
        parser.error("the daemon must point at the declared disposable database and have no tasks or timers")
    if args.full:
        from timetrace.preview_seed import seed_full_reference

        seed_full_reference(api, args.day, args.timezone, today)
        print(f"Seeded the fictional field guide through {args.day} ({args.timezone.key}).")
        return

    def at(hour, minute=0, offset=0):
        return datetime.combine(args.day + timedelta(days=offset), time(hour, minute), args.timezone).isoformat()

    def task(title, priority, **extra):
        return api("/api/tasks", {"title": title, "priority": priority, **extra})["id"]

    def entry(path, start, end, task_id, notes):
        return api(path, {"start_time": start, "end_time": end, "task_id": task_id, "notes": notes})

    reading = task("Reading references", "high")
    writing = task("Writing the field notes", "medium")
    planning = task("Planning the field visit", "high")
    task(
        "Morning review",
        "low",
        is_recurring=True,
        recurrence_rule="daily",
        recurrence_rrule="FREQ=DAILY;COUNT=1",
        recurrence_dtstart=datetime.combine(projection_day, time(8), args.timezone).isoformat(),
        recurrence_duration_minutes=25,
        recurrence_timezone=args.timezone.key,
    )

    entry("/recorded-work", at(23, 30, -1), at(0, 30), reading, "Carry-in work spans local midnight.")
    entry("/recorded-work", at(14), at(14, 15), None, "Unassigned synthetic field notes.")
    entry("/sessions", at(11), at(11, 15), writing, "Imported legacy history; provenance is unknown.")
    plan = entry("/scheduled-sessions", at(9), at(10), planning, "Bring synthetic field notes.")
    api(
        f"/scheduled-sessions/{plan['id']}",
        {"start_time": at(9, 30), "end_time": at(10, 30), "expected_revision": plan["revision"]},
        method="PUT",
    )
    api("/timers", {"task_id": reading, "operation_id": str(uuid4())})
    paused = api("/timers", {"task_id": writing, "operation_id": str(uuid4())})["timer"]
    api(f"/timers/{paused['id']}/pause", {"operation_id": str(uuid4()), "expected_revision": paused["revision"]})

    if args.dense:
        for index in range(110):
            task_id = task(f"Field exercise {index + 1:03d}", "low")
            entry("/scheduled-sessions", at(12, index % 10), at(12, index % 10 + 15), task_id, "")
            entry("/recorded-work", at(14, index % 20), at(14, index % 20 + 10), task_id, "Synthetic dense-day entry.")
    print(f"Seeded synthetic Agenda for {args.day} ({args.timezone.key}); dense={args.dense}")
    print(f"Virtual occurrence on {projection_day}")


if __name__ == "__main__":
    main()
