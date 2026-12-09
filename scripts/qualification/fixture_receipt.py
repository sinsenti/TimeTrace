"""Opt-in pytest plugin to separate fixture setup costs in a local serial pilot."""

import hashlib
import json
import os
import time
from pathlib import Path

import pytest


@pytest.hookimpl(hookwrapper=True)
def pytest_fixture_setup(fixturedef, request):
    start = time.perf_counter()
    result = yield
    elapsed = time.perf_counter() - start
    worker = os.getenv("PYTEST_XDIST_WORKER") or "serial"
    nodeid = request.node.nodeid
    fixture = fixturedef.argname
    key = hashlib.sha256(f"{worker}:{nodeid}:{fixture}".encode()).hexdigest()
    directory = Path(os.environ["TT_FIXTURE_RECEIPTS"])
    with (directory / f"{key}.json").open("x") as receipt:
        json.dump(
            {
                "nodeid": nodeid,
                "fixture": fixture,
                "worker": worker,
                "scope": fixturedef.scope,
                "setup_seconds": elapsed,
                "failed": result.excinfo is not None,
            },
            receipt,
        )
        receipt.write("\n")
