"""PostgreSQL timer state for the initial hosted slice."""

import json
from contextlib import contextmanager

from sqlmodel import text

from timetrace.core.exceptions import ConflictError


class PostgresTimerStore:
    """One owner, one transaction-scoped row lock; never owns the commit."""

    def __init__(self, db):
        self.db = db

    @contextmanager
    def locked(self):
        self.reserve()
        yield

    def reserve(self):
        self._load(for_update=True)
        # Hosted transitions finalize state and receipts in one transaction. An unfinished
        # file-era receipt is an import/recovery gate, never authority to replay its JSON.
        unfinished = self.db.execute(
            text("SELECT 1 FROM mutation_operation WHERE file_finalized = false LIMIT 1")
        ).first()
        if unfinished is not None:
            raise ConflictError(
                "Hosted timer state contains unfinished receipts; reconcile the source before import.",
                code="reconciliation_required",
            )

    def _load(self, *, for_update=False):
        sql = "SELECT state FROM hosted_timer_state WHERE id = 1"
        if for_update:
            sql += " FOR UPDATE"
        state = self.db.execute(text(sql)).scalar_one_or_none()
        if (
            not isinstance(state, dict)
            or state.get("version") != 2
            or type(state.get("revision")) is not int
            or state["revision"] < 0
            or not isinstance(state.get("timers"), dict)
            or "pending_operation" not in state
            or state["pending_operation"] is not None
            or state.get("idle_detection_enabled") is not False
        ):
            raise ConflictError("Hosted timer state is unavailable.", code="reconciliation_required")
        return state

    def read(self):
        return self._load()

    def inspect(self):
        return self.read()

    def write(self, state):
        self.db.execute(
            text("UPDATE hosted_timer_state SET state = CAST(:state AS jsonb) WHERE id = 1"),
            {"state": json.dumps(state)},
        )
