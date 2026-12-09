"""Compare reviewed work-assignment subprocess cases without changing release ownership."""

import argparse
import json
import os
import subprocess
import time
from pathlib import Path

from count_preflight import InvalidReceipt, audit_phase, require_unique

ALLOWED = (
    "tests/test_work_assignment_durability.py::test_process_crash_assignment_fixed_intent_and_competing_writer_matrix[",
    "tests/test_work_assignment_durability.py::test_series_writers_cannot_strand_an_accepted_assignment[",
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ids", type=Path, help="independently reviewed exact argument file (at least two variants)")
    parser.add_argument("receipt_plugin", type=Path, help="original receipt_plugin.py from the private harness")
    parser.add_argument("output", type=Path, help="new private empty path outside the worktree")
    parser.add_argument(
        "--quiet-host", action="store_true", help="execute only after confirming competing work stopped"
    )
    args = parser.parse_args()
    root = Path.cwd()
    output = args.output.resolve()
    if output.is_relative_to(root) or output.exists():
        parser.error("use a new private output path outside the worktree")
    receipt_plugin = args.receipt_plugin.resolve(strict=True)
    if receipt_plugin.name != "receipt_plugin.py":
        parser.error("expected receipt_plugin.py")
    if (
        subprocess.check_output(["git", "branch", "--show-current"], text=True).strip()
        != "qualification-runtime-research"
    ):
        parser.error("run only on the qualification-runtime-research worktree")
    if subprocess.check_output(["git", "status", "--porcelain"], text=True).strip():
        parser.error("pilot requires an exact clean candidate")
    nodes = args.ids.read_text().splitlines()
    require_unique("pilot", nodes)
    if len(nodes) < 2 or not all(n.startswith(ALLOWED) and n.endswith("]") for n in nodes):
        parser.error("select at least two exact, reviewed work-assignment variants")
    # Reverse the order of the matched pairs so comparison is not always warm-biased.
    schedule = ("serial-a", "parallel-a", "parallel-b", "serial-b")
    if not args.quiet_host:
        print(json.dumps({"nodes": nodes, "schedule": schedule, "status": "UNRUN"}, indent=2))
        return
    os.umask(0o077)
    output.mkdir()
    (output / "candidate.sha").write_text(subprocess.check_output(["git", "rev-parse", "HEAD"], text=True))
    (output / "reviewed.ids").write_text("\n".join(nodes) + "\n")
    summaries = []
    for phase in schedule:
        scratch = output / phase
        scratch.mkdir()
        for name in ("home", "tmp", "state"):
            (scratch / name).mkdir()
        report_dir = scratch / "case-logs"
        env = {
            "PATH": os.environ["PATH"],
            "LANG": "C.UTF-8",
            "HOME": str(scratch / "home"),
            "TMPDIR": str(scratch / "tmp"),
            "TIMETRACE_DB_FILE": str(scratch / "state" / "unused.sqlite"),
            "TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED": "false",
            "LANGSMITH_TRACING": "false",
            "PYTHONPATH": str(receipt_plugin.parent),
            "PYTHONDONTWRITEBYTECODE": "1",
            "TT_RECEIPT_CASES": str(report_dir),
        }
        parallel = phase.startswith("parallel")
        workers = ["-n", "2", "--dist=worksteal", "--max-worker-restart=0"] if parallel else ["-n", "0"]
        command = [
            str(root / ".venv/bin/python"),
            "-P",
            "-m",
            "pytest",
            "-p",
            "receipt_plugin",
            "-q",
            "--durations=25",
            *workers,
            f"--junitxml={output / f'{phase}.xml'}",
            f"@{output / 'reviewed.ids'}",
        ]
        (scratch / "command.json").write_text(json.dumps(command))
        start = time.monotonic()
        with (scratch / "pytest.log").open("x") as log:
            rc = subprocess.run(command, env=env, stdout=log, stderr=subprocess.STDOUT, check=False).returncode
        wall = time.monotonic() - start
        (output / f"{phase}.exit").write_text(f"{rc}\n")
        (scratch / "wall-seconds").write_text(f"{wall:.3f}\n")
        audit_phase(output, phase, nodes, require_pass=True)
        reports = [json.loads(p.read_text()) for p in report_dir.glob("*.call.json")]
        if {r["worker"] for r in reports} != ({"gw0", "gw1"} if parallel else {None}):
            raise InvalidReceipt(f"{phase}: wrong worker evidence")
        if sorted(r["nodeid"] for r in reports if r["outcome"] == "passed") != sorted(nodes):
            raise InvalidReceipt(f"{phase}: case report mismatch")
        summaries.append({"phase": phase, "wall_seconds": wall})
    print(json.dumps(summaries, indent=2))


if __name__ == "__main__":
    main()
