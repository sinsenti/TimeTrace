"""Opt-in cold-path durations for the guarded synthetic Preview; no request fields."""

import json
from time import perf_counter_ns


def _ms(elapsed_ns: int) -> float:
    return round(elapsed_ns / 1_000_000, 3)


def _emit(event: dict) -> None:
    # Vercel captures stdout. An unavailable log sink must not block readiness.
    try:
        print("tt-preview-startup " + json.dumps(event), flush=True)
    except OSError, ValueError:
        pass


def record_construction(entry_ns: int, factory_ns: int) -> None:
    _emit(
        {
            "phase": "construct",
            "entry_to_factory_ms": _ms(factory_ns - entry_ns),
            "factory_ms": _ms(perf_counter_ns() - factory_ns),
        }
    )


def measure_readiness(check) -> None:
    started = perf_counter_ns()
    connect_ms = None
    success = False

    def connected(elapsed_ns: int) -> None:
        nonlocal connect_ms
        connect_ms = _ms(elapsed_ns)

    try:
        check(connected)
        success = True
    finally:
        _emit(
            {
                "phase": "readiness",
                "ok": success,
                "readiness_ms": _ms(perf_counter_ns() - started),
                "connect_ms": connect_ms,
            }
        )
