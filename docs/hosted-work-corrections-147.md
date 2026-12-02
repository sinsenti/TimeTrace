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

Executed bounded checks on the implementation revision:

- 17 new public API cases pass on SQLite/restricted disposable PostgreSQL, including
  manual-recording and reviewed-Stop consent invalidation after a saved correction.
- 99 shared correction/recovery/manual/Stop regression cases passed (3 intentional
  PostgreSQL-only SQLite variants skipped; 1 existing serialization warning) before
  the subsequent test-only concurrency/context additions.
- 50 hosted workspace/default-factory/migration/read/API cases passed (2 existing
  serialization warnings), including the then-current 15 correction cases. The final
  17-case correction invocation passes separately.
- 5 real Chromium workflows pass together: new correction/association process replacement
  and lost-ACK recovery, both #146 manual flows and both #145 reviewed-Stop flows.
- 14 focused generated-client/work/hosted/timer-display Node cases and 8 shared correction
  controller/presentation cases pass. Generated-client freshness, TypeScript, Vite build,
  changed Python Ruff/format, changed JS syntax and whitespace checks pass.

No full suite was invoked for this handoff. Independent review, broader #138 final-candidate
checks and owner release acceptance remain required. The branch includes integration base
`7395918e`; checking/merging `integration/hosted-release-73` reported already up to date.

## Independent-review repair checkpoint: unfinished imported receipts

The P1 review found that a valid hosted timer-state row plus a separate unfinished
file-era receipt could still accept a new association or correction mutation. This
checkpoint **depends on #150 repair `14c4a0f50bed90c33feba87738596a27176ee7db`**, specifically
its centralized unfinished-receipt refusal in `PostgresTimerStore.reserve`. That guard is
not duplicated here and the sibling branch is not merged into this worktree.

No extra association-preview guard call is needed: `association_preview` already enters
`_locked()` and `lock_planning_writer`, both of which reserve the PostgreSQL timer row.
Correction initialization/commit and association commit also enter `_locked()`. Once #150
is composed, the shared reservation refuses these paths before context consumption or
receipt replay. Existing correction preview already reserves and refuses unfinished receipts.

One additional source change belongs to #147: PostgreSQL operation lookup must **not**
reserve the writer row, because the new shared guard would otherwise hide the pending
receipt needed for diagnosis. Its lookup now performs only receipt/state inspection,
returning `pending_reconciliation` with no result for the unfinished receipt. Finalized
receipts and missing-operation responses remain readable too. SQLite keeps its prior lock;
this change neither reconciles nor finalizes a file-era receipt.

`tests/test_hosted_work_receipt_safety_147.py` uses public HTTP with restricted disposable
PostgreSQL. A storage-boundary fixture injects one unfinished receipt into otherwise valid
state **after** preparing valid signed association/correction approvals. Four requests
(association preview/commit and correction initialization/commit) must return
`409 reconciliation_required`; exact state, work, plan, audit and all receipt snapshots
must remain unchanged. A fifth case checks pending/finalized/missing operation readback
with the same zero-mutation guarantee.

Observed checks:

- Before the shared dependency: **4 failed, 1 passed**. All four unsafe requests returned
  200, reproducing the review blocker rather than a malformed-state rejection.
- Temporarily applying only #150's exact `postgres_timer_store.py` reserve hunk made
  pending operation lookup return 409 (**1 failed**), proving the need for the small
  read-only lookup change above.
- With that exact temporary guard composition plus this checkpoint: **65 passed,
  3 intentional PostgreSQL-only SQLite variants skipped**, across the new safety file,
  ordinary corrections, manual recording and reviewed Stop. The temporary hunk was then
  reversed byte-for-byte; no #150 guard source is included in this checkpoint.
- On this standalone branch after removing the dependency overlay: **27 passed,
  4 dependency cases deselected** across ordinary corrections, PostgreSQL receipt tests
  and the new readback case. The four guarded-route tests are intentionally still RED
  until the planned #159 → #150 integration composes the actual shared guard.
- Changed-file Ruff/format and whitespace checks pass. An initial harness invocation used
  the stopped container's old ephemeral port and failed setup; its newly assigned own
  loopback port was then used. No product response was changed to accommodate that error.

Merger gate: compose #150's exact reviewed repair, then run all five new safety cases
without deselection alongside the focused #147/#145/#146 regressions. This checkpoint is
not a claim that the standalone branch has resolved the shared-guard dependency. No full
suite, browser rerun, cloud, other worktree, issue write or Production change accompanies it.
