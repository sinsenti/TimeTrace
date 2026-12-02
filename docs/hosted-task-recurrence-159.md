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

### Independent-review repairs: immutable anchors and positive duration

The initial `cab79718` candidate was independently blocked on two defects, not accepted as complete:
existing hosted task requests could clear/change an established DTSTART, and a negative estimate
could default a newly active recurrence to a negative duration while returning success with no
projections. Both defects were reproduced through the approved public seams before fixing them.

Hosted validation now rejects null, changed-instant and changed-subsecond established anchors before
writing. Offset-equivalent timestamps are compared in UTC and accepted without changing the saved
anchor, projections or captured-plan revisions. An unset anchor can still be established/derived on
first activation through the existing model. This guard applies whether the established series is
active or paused; it does not add a re-anchor operation.

New activations/creates and explicitly submitted recurrence fields validate their effective positive
occurrence duration using the existing normalizer. Explicit numeric zero/negative durations refuse
rather than silently defaulting; omitted/null duration may use a positive domain default. Candidate
title parsing also calls the same shared quick-add/estimate helpers as the writer, so a valid title
estimate is honored rather than validating a different effective duration. Negative estimates on
ordinary tasks, unrelated edits of unchanged legacy duration and pause-only actions retain their
existing behavior. All production edits for these repairs are confined to `HostedTaskService`;
SQLite recurrence/model behavior is unchanged.

Public API tests now reject anchor changes atomically with unchanged workspace revision, projections,
moved Original/current plans, skipped anchors and explicit historical work links. They cover first
anchor establishment, equivalent offsets, refused numeric/effective duration, allowed defaults and
legacy/unrelated/pause behavior. A controlled wall clock places the moved/skip fixture within the
400-day reconciliation horizon. A separate SQLite/PostgreSQL fixture visibly detaches an obsolete
future legacy override when changing daily to weekly, preserves its row, then re-adopts its exact
anchor when restoring daily. Its public occurrence lookup would remain occupied, and the assertion
would fail, if the fixture lay outside that cleanup horizon.

Built Chromium desktop/390px tests first observed the invalid negative-estimate recurring create
returning 201, then verify 400, an intact editable draft and zero saved tasks/projections. Correcting
the estimate saves one projecting series that survives real process replacement. No response-success
fakes or provider calls are used. Red receipts also captured the anchor-clear acceptance and numeric
0/-5 duration acceptance before their respective guards. A 15-second orchestration command timeout
interrupted an initial combined check; its partial output is not counted as a pass.

Repair checks on the final source revision: **167 focused API/core/service tests passed, 1 opt-in
browser skipped, 4 inherited SQLite serialization warnings** across the same six files as above.
Browser-enabled composition: **12 passed** (six recurrence, four task-management, two existing
occurrence-edit cases), on dedicated disposable PostgreSQL and Chromium. TypeScript, generated-client
freshness, six focused hosted frontend contracts, Vite build, changed-Python Ruff/format and whitespace
passed. No full-suite, integration-worktree edit, cloud/issue write or push was performed. These repair
receipts do not substitute for fresh independent re-review or the parent's final candidate gates.

### Integration into hosted-release-73

The integration composes exact reviewed repair tip `83fd942880b8973178dab1aaac02d46ee865d3e2`
with incoming `7395918e` (#146 manual recording), without changing either feature's domain writers.
The original review's two P1 blockers were rechecked against the repair and public regressions:
changed/null/subsecond anchors refuse atomically, equivalent UTC anchors retain saved projections
and plan revisions, and explicit/effective nonpositive recurrence durations refuse without losing
the editor draft. Controlled near-term API cases exercise reconciliation within its 400-day horizon,
including obsolete legacy-override detachment and exact readoption. Both blockers are resolved in
this bounded candidate; final independent integration/release review remains a parent gate.

Two nonmaterial merge conflicts were resolved: retain both #146 and #159 parity-document sections,
and combine their capability banner. The banner retains reviewed manual recording and reviewed Stop,
adds Task recurrence setup, and still excludes Google. All other incoming manual-recording,
Stop/receipt, shared reservation, existing occurrence controls and Preferences source remains intact.
No router, schema, migration, cloud-default capability or frozen feature change was added.

Fresh integration checks used an owned PostgreSQL 17 container on `127.0.0.1:32796`, per-test
schemas/restricted roles, Chromium, synthetic data and a credential-free environment. Database,
HOME, caches, browser profiles and pytest temporary storage were confined to this worktree's
ignored `.cache/merge-159/`; the `run` launcher there records the exact isolation environment.
Only that owned container was stopped afterward; its port refused connections (111).
Commands below ran on the final product source; the only subsequent edit is this receipt.

```sh
.cache/merge-159/run env TIMETRACE_TASK_BROWSER=0 .venv/bin/python -P -m pytest -q \
  --basetemp=.cache/merge-159/recurrence-final tests/test_hosted_task_recurrence.py \
  tests/test_hosted_task_management.py tests/test_hosted_task_create.py \
  tests/test_hosted_recurring_plans.py tests/test_recurrence.py tests/test_recurrence_service.py
# 167 passed, 1 skipped (separately executed browser opt-in), 4 serializer warnings
.cache/merge-159/run .venv/bin/python -P -m pytest -q \
  --basetemp=.cache/merge-159/coexistence-final tests/test_hosted_manual_recording.py \
  tests/test_hosted_stop_review_145.py tests/test_stop_review_67.py \
  tests/test_hosted_preferences_151.py tests/test_preferences_sqlite_151.py tests/test_postgres_spike.py
# 103 passed, 3 skipped (PostgreSQL-only scenarios' SQLite variants), 2 warnings
.cache/merge-159/run .venv/bin/python -P -m pytest -q \
  --basetemp=.cache/merge-159/google-final tests/test_tasks_api.py tests/test_google_calendar_recurrence.py
# 28 passed, 57 existing Alembic/SQLite warnings; Google transport is fake, not provider execution
.cache/merge-159/run .venv/bin/python -P -m pytest -q \
  --basetemp=.cache/merge-159/browser-tests tests/test_hosted_task_recurrence_browser.py \
  tests/test_hosted_task_management_browser.py tests/test_hosted_recurring_plans_browser.py \
  tests/test_hosted_manual_recording_browser.py tests/test_hosted_stop_browser_145.py \
  tests/test_hosted_preferences_151_browser.py \
  tests/test_hosted_task_create.py::test_built_tasks_browser_survives_reload_and_process_replacement
# 25 passed: all six recurrence cases plus retained task/occurrence/manual-work/Stop/Preferences flows
```

The launcher enables all relevant browser flags; only the API-only command overrides Task browser
opt-in. Initial API composition also enabled its embedded browser case: **270 passed, 3 skipped,
1 failed**, solely because the long absolute TMPDIR exceeded Chromium's Unix socket path limit.
Using `/proc/self/cwd/.cache/merge-159/tmp` as a shorter alias to the same worktree storage fixed
launching; the unchanged case passes in the 25-case browser run. A subsequent broad API/Google
invocation hit its 180-second orchestration timeout near completion, with no final result; it is
not counted as green. The three separately completed API batches above supersede that partial run.

TypeScript (`npm run check --prefix frontend/agenda`), generated-client freshness
(`node scripts/generate.mjs --check` from `frontend/agenda`), Vite build, changed-Python Ruff and
format checks, and whitespace checks passed. Focused frontend tests passed **26** across
`hosted-task-capabilities`, `hosted-task-registry`, `hosted-workspace`, `hosted-preferences`,
`calendar-recording-review`, `calendar-gesture`, `calendar-drop-removal`, `work-api` and
`timer-display` (`node --test frontend/agenda/tests/<name>.test.ts`). Shared Stop-recovery tests
(`node --test tests/test_react_stop_recovery.cjs`) passed **4**. Initial local setup lacked
Playwright and PostgreSQL server binaries; Playwright was installed in this worktree's venv and
an already-present Docker image supplied PostgreSQL, without product/dependency-file changes.

No full suite/repository-wide lint, cloud, push, issue write, personal data or real provider call
was performed. Existing serializer/SQLite/Alembic warnings remain. These bounded Chromium/API
checks do not establish physical-device/accessibility, owner acceptance or final release readiness.
