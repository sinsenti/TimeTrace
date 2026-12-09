"""Materialize pytest argument files from the verified promoted partition."""

import json
import sys
from pathlib import Path

from count_preflight import EARLY, OLD_ORDER, InvalidReceipt

root = Path(sys.argv[1])
plan = json.loads((root / "promoted.json").read_text())
if tuple(plan) != (*EARLY, *OLD_ORDER[1:]):
    raise InvalidReceipt("unexpected phase order")
for phase, nodes in plan.items():
    (root / f"{phase}.ids").write_text("\n".join(nodes) + "\n")
