# Native task recurrence — local PostgreSQL qualification (#159)

Under [#138](https://github.com/sinsenti/TimeTrace/issues/138), this extends
[#140 task management](hosted-task-management-140.md) and #142 occurrence editing.
Only the existing opt-in loopback workspace is enabled. Default hosted/Vercel behavior,
authentication, cloud deployment, Google and provider operations are unchanged and unqualified.

## Boundary

The existing React Task editor exposes its recurrence presets in the management-enabled hosted
shell. New tasks use the normal Target day/estimate and shared recurrence normalizer to establish
their first anchor/duration. The saved RRULE, timezone and duration are displayed when reopening.
Unedited custom RRULEs, including paused custom rules, are kept rather than replaced by a preset.
There is no new recurrence engine, split-series interface or general scope API.

Changing an existing rule or pausing/reactivating it requires an unchecked **Apply to future
projections only** confirmation. Editing the choice resets that confirmation. Ordinary edits and
new-task creation do not require it. The saved anchor is retained when changing Target day;
that field is not a series re-anchor control. Server behavior does not rely on this UI consent:
`TaskService`/`RecurrenceService` retain future-only reconciliation, skips and typed override anchors,
immutable Original plans, explicit links and recorded history. Captured plan revisions and projection
tokens become stale when the effective series changes. Reading tasks/Agenda never captures projections.

Hosted task writes retain #140's conservative workspace `If-Match` requirement and the shared
PostgreSQL planning/timer reservation through commit. Missing/stale revisions refuse the whole edit.
Explicitly submitted unknown presets and invalid/empty raw RRULEs are rejected, even while paused,
using the existing domain normalizer/validator on a detached candidate. Ordinary edits do not add
validation of unsubmitted imported legacy rules. SQLite's existing behavior is unchanged.
Recurring create bypasses the SQLite-only Google automatic publication hook on PostgreSQL, where
Google tables and workflows are intentionally absent; no publication is proposed or performed.

Use the union of the existing task-management and native-planning grants: SELECT on workspace tables,
management writes on task/status/recurrenceexception, native scheduled_session INSERT/UPDATE/DELETE,
mutation_operation INSERT and session UPDATE, plus hosted_timer_state UPDATE for reservation.
In particular, rule edits invalidate captured-plan revisions and need scheduled_session UPDATE even
when no captured plan currently exists. No migration, DDL, runtime admin grant or deployed-role
change is introduced. Lost ordinary Task acknowledgments still use the existing uncertain-write
hold, not a new idempotent Task receipt.

## Reproduction and bounded evidence

Build with `npm ci --prefix frontend/agenda` and `npm run build --prefix frontend/agenda`.
Use a dedicated disposable loopback Docker PostgreSQL database with the existing test fixture's
`tt_test` role/`tt_spike` database and an ephemeral port. Set an absolute private
`TIMETRACE_DB_FILE` before any imports and `TIMETRACE_SPIKE_POSTGRES_URL` to that disposable target.

- `tests/test_hosted_task_recurrence.py`: public API SQLite/PostgreSQL parity for native create,
  live projections without saved work, rule changes/restoration, pause/reactivate, moved/skipped
  anchors, Original/current intervals, explicit historical work links, custom rules and invalid
  rollback; hosted stale/missing revisions and paused-invalid rules.
- `TIMETRACE_TASK_BROWSER=1 ... pytest tests/test_hosted_task_recurrence_browser.py`: real built
  React → FastAPI → restricted PostgreSQL, desktop and 390px create/revise/reopen, real process
  replacement, projected Calendar/Agenda occurrences, paused custom-rule restoration, stale draft
  refusal, and preserved moved/skipped anchors and linked historical work across rule restoration.
  Work/history setup uses synthetic fixture rows because manual recording is a separate hosted slice;
  all verification uses public reads. No successful API response is faked.

Observed test-first failures: hosted create was refused, then the SQLite-only Google hook attempted a
missing PG table; the hidden recurrence section blocked the browser; paused custom reactivation
selected daily; explicitly invalid paused rules were accepted. Those cases now pass. Intermediate
browser selector/readiness mistakes and missing composed runtime grants were corrected in the probes.
One broad focused invocation was interrupted by a 120-second command timeout, not reported as green;
subsequent focused invocations are reported separately in the implementation handoff.

Full-suite/final integrated review and owner/release acceptance remain parent gates, not established
by these bounded workflows. No personal database, provider, Google, cloud, issue write or push is used.

### Composed candidate checks

Integrated completed parent tip `bf0f2dea` (#145) into this branch normally, retaining its timer/Stop
and occurrence workflows. The merged browser shell added timer-launcher buttons, exposing two
ambiguous title selectors in the new probes (2 failed, 8 passed). Scoped them to the Calendar grid
or Day timeline, and corrected the now-obsolete “Recurrence setup unavailable” banner. No timer or
recurrence behavior was changed to satisfy those assertions.

Final focused API/core/service command (six files: task recurrence, task management, task create,
recurring plans, recurrence core and recurrence service): **159 passed, 1 opt-in browser skipped,
4 inherited SQLite serialization warnings**. Final built-browser composition (new recurrence,
existing task management and existing recurring occurrence probes, all browser flags enabled):
**10 passed**, including all four new recurrence cases. TypeScript, generated-client freshness,
Vite build, all **89 frontend tests**, changed-Python Ruff/format and whitespace checks passed.
No full Python/legacy-JS suite was run in this bounded worker handoff. Fresh independent review
and the parent's final integrated full-suite/release gates remain required.
