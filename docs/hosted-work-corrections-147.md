# Saved-work correction and explicit association (#147)

The local-only `workspace_ui=True` qualification shell reuses `WorkCorrection` and the
single exact saved-work inspector in Calendar/Agenda. Supported edits adjust a saved start
or exclude an exact interval, with the existing signed before/retained-after review.
`set_start` changes the start only, not the end: it is not whole-interval translation.
Original plans and current schedules do not move. Exclusion retains the original work ID
on the first fragment; history and ratings retain their original identity.

**Change scheduled-session association** deliberately selects a persisted plan ID or
**Detach from scheduled session**. A separate authoritative review shows the full work
identity/revision and before/after association. Attach requires a matching non-null task;
it never assigns a task or infers ownership from time. Plan/work revisions are checked
under the shared planning/timer reservation. Both affected plan revisions advance on
reassociation, without changing original/current endpoints. A changed input, work row or
plan invalidates approval. No new deletion or note-writing capability is enabled here.

Association writes use the same durable timer intent/operation receipt funnel as corrections,
including immutable before snapshots and append-only `work_correction` history. PostgreSQL
commits work, history, plan revisions, timer state and receipt together. SQLite retains its
existing explicit initialization, file intent and reconciliation boundary. Hosted has no
Google/AI tables or writers; those dependencies are not manufactured or queried.

The shared per-tab operation journal blocks a new write after an uncertain acknowledgment.
On reload, the existing bootstrap reads the exact operation receipt without replaying the
write. Missing receipt stays unresolved. Association retry controls perform readback only;
API clients may explicitly replay the exact approved request, while a changed payload is
rejected. Post-ACK refreshes read saved state, including work outside the visible cohort.

## Signing configuration and restore prerequisite

Hosted corrections/associations require `TIMETRACE_HOSTED_CORRECTION_SECRET`: a dedicated,
stable, server-only high-entropy secret of at least 32 bytes. Missing/short configuration
fails closed; there is no filesystem or SQLite fallback. The key is never included in
API responses, timer JSON, receipts or logs. All replacement processes must receive the
same key. Production provisioning is **not** performed by this ticket. #155 backup/restore
must back up/restore this secret separately using the deployment's secret store; losing or
rotating it invalidates outstanding signed previews (obtain a new review), not finalized
receipts. Synthetic test configuration is not a deployment credential.

No schema change or frozen migration edit is required. Restricted runtime adds INSERT on
`work_correction` to the #146 role. Default/API-only and cloud factories retain no correction
or association routes. No cloud/provider, personal storage, issue writes or push is involved.

## Bounded evidence

`tests/test_hosted_work_corrections.py` exercises public SQLite/PostgreSQL parity for exact
start/exclusion, original identity/lineage, explicit attach/detach, stale/tampered reviews,
wrong-task refusal, exact receipts/replays, absent hosted secret, default factory gating,
receipt-insert rollback and concurrent correction/association ordering. PostgreSQL fixtures
migrate fresh synthetic schemas and use a restricted runtime role; permission revocation is
the explicit persistence-fault boundary. The shared timer funnel maps that SQL fault to
`409 reconciliation_required`, not the manual-recording handler's 503.

`tests/test_hosted_work_corrections_browser.py` uses built React, real FastAPI/PostgreSQL and
Chromium: exact out-of-window work selection; a signed preview from process A commits on
replacement B; a real association commit loses only its browser acknowledgment; replacement
C recovers through the receipt without a second POST, followed by explicit detach and reload.
The original missing-button RED and the first recovery-test expectation failure remain failed
invocations: the latter expected a manual check, but existing bootstrap had already read the
receipt. No success response was fabricated. Checks are local synthetic qualification, not
owner acceptance, cross-device/offline recovery, other browsers or Production readiness.
