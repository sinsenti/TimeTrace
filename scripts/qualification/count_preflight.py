"""Offline planner and JUnit cross-check for the counted-preflight qualification pilot.

This does not provision resources, execute tests, or replace the terminal audit.
"""

import argparse
import json
from collections import Counter
from datetime import datetime
from pathlib import Path
from xml.etree import ElementTree as ET

PACKAGE = "python-preview-package"
SERIAL = "python-resource-serial"
REST = "python-rest"
EARLY = (PACKAGE, "python-affected-serial", "python-affected-worker")
OLD_ORDER = (
    PACKAGE,
    "python-history-export-181",
    "python-upgrade-10k",
    "python-size-10k",
    "python-restore-155",
    SERIAL,
    REST,
)


class InvalidReceipt(ValueError):
    """The plan or its evidence does not reconcile."""


def require_exact(label, expected, actual):
    expected, actual = Counter(expected), Counter(actual)
    if expected != actual:
        raise InvalidReceipt(f"{label}: missing {dict(expected - actual)}; extra {dict(actual - expected)}")


def require_unique(label, nodes):
    if not nodes or any(count != 1 for count in Counter(nodes).values()):
        raise InvalidReceipt(f"{label}: empty or duplicate node IDs")


def promote(partition, reviewed, collected, reviewed_focus, collected_focus):
    """Promote the frozen early set, keeping the original scheduling/environment families."""
    require_unique("reviewed collection", reviewed)
    require_unique("reviewed focus", reviewed_focus)
    require_exact("live collection", reviewed, collected)
    require_exact("live focus", reviewed_focus, collected_focus)
    if set(partition) != set(OLD_ORDER) or any(not nodes for nodes in partition.values()):
        raise InvalidReceipt("unexpected or empty source phase")
    require_exact("original partition", reviewed, [node for nodes in partition.values() for node in nodes])
    focus = set(reviewed_focus)
    early_serial = [node for node in partition[SERIAL] if node in focus]
    early_worker = [node for node in partition[REST] if node in focus]
    require_exact("allowed focus ownership", reviewed_focus, partition[PACKAGE] + early_serial + early_worker)
    if not early_serial or not early_worker:
        raise InvalidReceipt("expected both serial and worker-owned affected cases")
    plan = {PACKAGE: partition[PACKAGE], EARLY[1]: early_serial, EARLY[2]: early_worker}
    for phase in OLD_ORDER[1:]:
        plan[phase] = [node for node in partition[phase] if node not in focus]
        if not plan[phase]:
            raise InvalidReceipt(f"empty remaining phase: {phase}")
    require_exact("promoted partition", reviewed, [node for nodes in plan.values() for node in nodes])
    return plan


def junit_identity(node):
    """Use the same module/class and parameter split as pytest's JUnit formatter."""
    head, bracket, params = node.partition("[")
    module, *classes, name = head.split("::")
    return ".".join([module.removesuffix(".py").replace("/", "."), *classes]), name + bracket + params


def audit_phase(root, phase, nodes, *, require_pass):
    """Match one successful command and its individual JUnit outcomes against its plan."""
    if (root / f"{phase}.exit").read_text().strip() != "0":
        raise InvalidReceipt(f"{phase}: nonzero raw exit")
    cases = list(ET.parse(root / f"{phase}.xml").iter("testcase"))
    require_exact(
        f"{phase} JUnit", map(junit_identity, nodes), [(case.get("classname"), case.get("name")) for case in cases]
    )
    forbidden = ("failure", "error", "skipped") if require_pass else ("failure", "error")
    if any(case.find(tag) is not None for case in cases for tag in forbidden):
        raise InvalidReceipt(f"{phase}: forbidden JUnit outcome")


def audit(root, plan, reviewed, reviewed_focus, *, early_only=False):
    require_unique("reviewed collection", reviewed)
    require_unique("reviewed focus", reviewed_focus)
    if tuple(plan) != (*EARLY, *OLD_ORDER[1:]) or any(not nodes for nodes in plan.values()):
        raise InvalidReceipt("missing, empty or reordered run phase")
    require_exact("planned collection", reviewed, [node for nodes in plan.values() for node in nodes])
    require_exact("planned early cases", reviewed_focus, [node for phase in EARLY for node in plan[phase]])
    for phase in EARLY if early_only else plan:
        audit_phase(root, phase, plan[phase], require_pass=phase in EARLY)


def audit_routing_and_order(root):
    """Independently verify the actual worker routes and disjoint staged order."""
    previous_end = None
    for phase in (*EARLY, "staged-wire-181", *OLD_ORDER[1:]):
        start, end = [
            datetime.fromisoformat((root / f"{phase}.{edge}.utc").read_text().strip())
            for edge in ("started", "finished")
        ]
        if start > end or (previous_end is not None and previous_end > start):
            raise InvalidReceipt(f"{phase}: overlapping or out-of-order execution")
        previous_end = end
    if (root / "staged-wire-181.exit").read_text().strip() != "0":
        raise InvalidReceipt("staged wire probe did not pass")
    primary = int((root / "primary.address").read_text().strip().removeprefix("127.0.0.1:"))
    gw0, gw1 = map(int, (root / "worker-ports").read_text().strip().split(","))
    if len({primary, gw0, gw1}) != 3 or not all(0 < port < 65536 for port in (primary, gw0, gw1)):
        raise InvalidReceipt("invalid or shared PostgreSQL ports")
    for phase in (EARLY[1], EARLY[2], REST):
        rows = [json.loads(p.read_text()) for p in (root / "case-logs" / phase).glob("*.pg.json")]
        routes = {(row["worker"], row["port"]) for row in rows}
        allowed = {("gw0", gw0), ("gw1", gw1)}
        if phase == EARLY[1] and routes != {(None, primary)}:
            raise InvalidReceipt(f"{phase}: expected primary PostgreSQL only")
        if phase == EARLY[2] and (len(rows) != 1 or not routes <= allowed):
            raise InvalidReceipt(f"{phase}: expected one actual worker PostgreSQL route")
        if phase == REST and routes != allowed:
            raise InvalidReceipt(f"{phase}: expected both actual worker PostgreSQL routes")
    capture = root / f"{PACKAGE}-packaged-phone-browser.jsonl"
    if set(root.glob("*-packaged-phone-browser.jsonl")) != {capture}:
        raise InvalidReceipt("expected exactly one authoritative package phone capture")
    rows = [json.loads(line) for line in capture.read_text().splitlines()]
    events = [row["event"] for row in rows]
    if (
        not events
        or events[0] != "capture-start"
        or events[-1] != "capture-end"
        or events.count("capture-start") != 1
        or events.count("capture-end") != 1
        or not any(row["event"] == "navigation" and row.get("destination") == "/revision-preview" for row in rows)
    ):
        raise InvalidReceipt("package phone capture is incomplete")


def read_ids(path):
    return path.read_text().splitlines()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reviewed", type=Path, help="reviewed full inventory (.ids)")
    parser.add_argument("reviewed_focus", type=Path, help="reviewed affected inventory (.ids)")
    sub = parser.add_subparsers(dest="action", required=True)
    build = sub.add_parser("plan")
    build.add_argument("partition", type=Path, help="original reviewed ownership output (JSON)")
    build.add_argument("collected", type=Path, help="live full collection (.ids)")
    build.add_argument("collected_focus", type=Path, help="live affected collection (.ids)")
    verify = sub.add_parser("audit")
    verify.add_argument("plan", type=Path)
    verify.add_argument("receipts", type=Path)
    mode = verify.add_mutually_exclusive_group()
    mode.add_argument("--early-only", action="store_true", help="audit the early gate, not the whole suite")
    mode.add_argument("--routing-and-order", action="store_true", help="also require full routing and timing receipts")
    args = parser.parse_args()
    try:
        reviewed = read_ids(args.reviewed)
        focus = read_ids(args.reviewed_focus)
        if args.action == "plan":
            plan = promote(
                json.loads(args.partition.read_text()),
                reviewed,
                read_ids(args.collected),
                focus,
                read_ids(args.collected_focus),
            )
            print(json.dumps(plan, indent=2))
        else:
            audit(args.receipts, json.loads(args.plan.read_text()), reviewed, focus, early_only=args.early_only)
            if args.routing_and_order:
                audit_routing_and_order(args.receipts)
            if args.early_only:
                print("Early JUnit coverage verified; full suite not established.")
            else:
                print("Full JUnit identity and exit cross-check passed; terminal audit still required.")
    except (ValueError, KeyError, OSError, ET.ParseError) as err:
        parser.exit(1, f"{err}\n")


if __name__ == "__main__":
    main()
