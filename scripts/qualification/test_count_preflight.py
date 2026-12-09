"""Focused offline controls (no application imports or services)."""

import json
import tempfile
import unittest
from pathlib import Path
from xml.etree import ElementTree as ET

from count_preflight import (
    EARLY,
    OLD_ORDER,
    PACKAGE,
    REST,
    SERIAL,
    InvalidReceipt,
    audit,
    audit_routing_and_order,
    junit_identity,
    promote,
)


class CountPreflightTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.root = Path(root.name)
        self.partition = {phase: [f"tests/test_{index}.py::test_base"] for index, phase in enumerate(OLD_ORDER)}
        self.serial = "tests/test_ui.py::TestFocus::test_browser[a::b]"
        self.worker = "tests/test_dashboard.py::test_roster[postgres]"
        self.partition[SERIAL].append(self.serial)
        self.partition[REST].append(self.worker)
        self.full = [node for nodes in self.partition.values() for node in nodes]
        self.focus = [*self.partition[PACKAGE], self.serial, self.worker]

    def plan(self, **overrides):
        return promote(
            **(
                {
                    "partition": self.partition,
                    "reviewed": self.full,
                    "collected": self.full,
                    "reviewed_focus": self.focus,
                    "collected_focus": self.focus,
                }
                | overrides
            ),
        )

    def write_phase(self, phase, nodes, *, exit_code=0, outcome=None):
        (self.root / f"{phase}.exit").write_text(str(exit_code))
        suite = ET.Element("testsuite")
        for node in nodes:
            classname, name = junit_identity(node)
            case = ET.SubElement(suite, "testcase", classname=classname, name=name)
            if outcome:
                ET.SubElement(case, outcome)
        ET.ElementTree(suite).write(self.root / f"{phase}.xml")

    def write_plan(self, plan):
        for name, nodes in plan.items():
            self.write_phase(name, nodes)

    def test_promoted_cases_are_first_and_no_longer_in_their_original_slow_phases(self):
        plan = self.plan()
        self.assertEqual(tuple(plan)[:3], EARLY)
        self.assertEqual(plan[PACKAGE], self.partition[PACKAGE])
        self.assertEqual(plan[EARLY[1]], [self.serial])
        self.assertEqual(plan[EARLY[2]], [self.worker])
        self.assertNotIn(self.serial, plan[SERIAL])
        self.assertNotIn(self.worker, plan[REST])
        self.assertCountEqual([node for phase in plan.values() for node in phase], self.full)
        self.write_plan(plan)
        audit(self.root, plan, self.full, self.focus)

    def test_rejects_missing_duplicate_or_substituted_collection(self):
        for key, nodes in [("collected", self.full), ("collected_focus", self.focus)]:
            for broken in [nodes[:-1], [*nodes, nodes[-1]], [*nodes[:-1], nodes[0]], [*nodes[:-1], "new"]]:
                with self.subTest(key=key, broken=broken), self.assertRaises(InvalidReceipt):
                    self.plan(**{key: broken})

    def test_rejects_overlap_in_source_and_promoted_partition(self):
        broken = self.partition | {SERIAL: [*self.partition[SERIAL], self.worker]}
        with self.assertRaisesRegex(InvalidReceipt, "original partition"):
            self.plan(partition=broken)
        plan = self.plan()
        plan[SERIAL].append(self.serial)
        with self.assertRaisesRegex(InvalidReceipt, "planned collection"):
            audit(self.root, plan, self.full, self.focus)

    def test_rejects_missing_duplicate_substituted_or_wrong_phase_junit(self):
        plan = self.plan()
        self.write_plan(plan)
        for nodes in [[], [self.serial, self.serial], ["tests/test_ui.py::test_different"], [self.worker]]:
            self.write_phase(EARLY[1], nodes)
            with self.subTest(nodes=nodes), self.assertRaisesRegex(InvalidReceipt, "JUnit"):
                audit(self.root, plan, self.full, self.focus, early_only=True)

    def test_early_failure_or_skip_cannot_be_a_full_pass(self):
        plan = self.plan()
        self.write_phase(PACKAGE, plan[PACKAGE], exit_code=1, outcome="failure")
        with self.assertRaisesRegex(InvalidReceipt, "nonzero raw exit"):
            audit(self.root, plan, self.full, self.focus)
        self.write_plan(plan)
        for outcome in ("failure", "error", "skipped"):
            self.write_phase(EARLY[1], [self.serial], outcome=outcome)
            with self.subTest(outcome=outcome), self.assertRaisesRegex(InvalidReceipt, "outcome"):
                audit(self.root, plan, self.full, self.focus)

    def test_early_pass_cannot_be_a_full_pass_without_later_phase_receipts(self):
        plan = self.plan()
        for phase in EARLY:
            self.write_phase(phase, plan[phase])
        audit(self.root, plan, self.full, self.focus, early_only=True)
        with self.assertRaises(FileNotFoundError):
            audit(self.root, plan, self.full, self.focus)

    def test_actual_ports_order_and_single_phone_capture(self):
        for index, phase in enumerate((*EARLY, "staged-wire-181", *OLD_ORDER[1:])):
            (self.root / f"{phase}.started.utc").write_text(f"2026-12-08T10:{index:02}:00Z")
            (self.root / f"{phase}.finished.utc").write_text(f"2026-12-08T10:{index:02}:50Z")
        (self.root / "staged-wire-181.exit").write_text("0")
        (self.root / "primary.address").write_text("127.0.0.1:32109")
        (self.root / "worker-ports").write_text("32110,32111")
        for phase, rows in [
            (EARLY[1], [(None, 32109)]),
            (EARLY[2], [("gw1", 32111)]),
            (REST, [("gw0", 32110), ("gw1", 32111)]),
        ]:
            log = self.root / "case-logs" / phase
            log.mkdir(parents=True)
            for i, (worker, port) in enumerate(rows):
                (log / f"{i}.pg.json").write_text(json.dumps({"worker": worker, "port": port}))
        receipt = self.root / f"{PACKAGE}-packaged-phone-browser.jsonl"
        receipt.write_text(
            "\n".join(
                map(
                    json.dumps,
                    [
                        {"event": "capture-start"},
                        {"event": "navigation", "destination": "/revision-preview"},
                        {"event": "capture-end"},
                    ],
                )
            )
        )
        audit_routing_and_order(self.root)
        duplicate = self.root / "extra-packaged-phone-browser.jsonl"
        duplicate.write_text(receipt.read_text())
        with self.assertRaisesRegex(InvalidReceipt, "one authoritative"):
            audit_routing_and_order(self.root)
        duplicate.unlink()
        lost = self.root / "case-logs" / REST / "1.pg.json"
        original = lost.read_text()
        lost.unlink()
        with self.assertRaisesRegex(InvalidReceipt, "both actual"):
            audit_routing_and_order(self.root)
        lost.write_text(original)
        (self.root / "staged-wire-181.started.utc").write_text("2026-12-08T10:00:20Z")
        with self.assertRaisesRegex(InvalidReceipt, "out-of-order"):
            audit_routing_and_order(self.root)

    def test_junit_identity_retains_class_and_parameter_separator(self):
        self.assertEqual(junit_identity(self.serial), ("tests.test_ui.TestFocus", "test_browser[a::b]"))


if __name__ == "__main__":
    unittest.main()
