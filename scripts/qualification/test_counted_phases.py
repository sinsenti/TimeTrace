"""Exercise the private supervisor's phase loop without launching resource processes."""

import subprocess
import tempfile
import unittest
from pathlib import Path


class CountedPhaseTests(unittest.TestCase):
    def run_phase_loop(self, fail=""):
        shell = Path(__file__).with_name("counted_phases.sh").resolve()
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "worker-ports").write_text("32110,32111\n")
            return subprocess.run(
                [
                    "bash",
                    "-uc",
                    """R="$2" QUAL_PYTHON=/must-not-execute FAIL="$3"
source "$1"
step() { printf '%s\\t' "$@"; printf '\\n'; [[ "$1" != "$FAIL" ]] || return 7; }
run_staged_wire() { step staged-wire-181; }
run_counted_python""",
                    "control",
                    str(shell),
                    tmp,
                    fail,
                ],
                text=True,
                capture_output=True,
                check=False,
            )

    def test_runs_once_in_order_with_isolated_workers_and_single_phone_observer(self):
        p = self.run_phase_loop()
        self.assertEqual(p.returncode, 0, p.stderr)
        rows = [line.rstrip("\t").split("\t") for line in p.stdout.splitlines()]
        phases = {row[0]: row[1:] for row in rows}
        self.assertEqual(
            list(phases),
            [
                "counted-manifest-before",
                "python-preview-package",
                "python-affected-serial",
                "python-affected-worker",
                "counted-early-audit",
                "staged-wire-181",
                "python-history-export-181",
                "python-upgrade-10k",
                "python-size-10k",
                "python-restore-155",
                "python-resource-serial",
                "python-rest",
                "counted-full-audit",
            ],
        )
        self.assertEqual(len(phases), len(rows))
        self.assertEqual(
            [name for name, args in phases.items() if "browser_observe" in args], ["python-preview-package"]
        )
        self.assertEqual([name for name, args in phases.items() if "-x" in args], list(phases)[1:4])
        self.assertEqual(
            [name for name, args in phases.items() if "--dist=worksteal" in args],
            [
                "python-affected-worker",
                "python-rest",
            ],
        )
        for name in ("python-affected-worker", "python-rest"):
            self.assertIn("TIMETRACE_SPIKE_POSTGRES_WORKER_PORTS=32110,32111", phases[name])
        self.assertIn("--routing-and-order", phases["counted-full-audit"])

    def test_early_failure_or_rejected_audit_prevents_wire_and_later_tests(self):
        for failure in ("python-preview-package", "python-affected-serial", "counted-early-audit"):
            with self.subTest(failure=failure):
                p = self.run_phase_loop(fail=failure)
                self.assertEqual(p.returncode, 7, p.stderr)
                self.assertNotIn("staged-wire-181", p.stdout)
                self.assertNotIn("python-rest", p.stdout)
                self.assertNotIn("counted-full-audit", p.stdout)

    def test_later_failure_still_gathers_rest_but_cannot_audit_as_pass(self):
        p = self.run_phase_loop(fail="python-restore-155")
        self.assertEqual(p.returncode, 7, p.stderr)
        self.assertIn("python-rest", p.stdout)
        self.assertNotIn("counted-full-audit", p.stdout)
