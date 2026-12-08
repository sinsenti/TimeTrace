"""Git-connected Vercel entrypoint; manual staged builds use app.py instead."""

import sys
from pathlib import Path
from time import perf_counter_ns

entry_ns = perf_counter_ns()

# Vercel bundles the source tree separately from its locked dependencies. Do not
# install the project wheel into the function: it also carries operator tooling.
source = Path(__file__).resolve().parents[2] / "src"
if source.is_dir():
    sys.path.insert(0, str(source))

from timetrace.hosted_preview import create_full_preview_app  # noqa: E402

app = create_full_preview_app(Path(__file__).with_name("workspace-assets"), entry_ns=entry_ns)
