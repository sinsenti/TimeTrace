# Local hosted reviewed Stop (#145)

The opt-in `create_hosted_app(workspace_ui=True)` shell now uses the existing Agenda/shared
Timer Stop presenter, controller, strict HTTP requests and domain policies on PostgreSQL.
The ordinary hosted/Preview factory remains unchanged: the three reviewed Stop routes are
not mounted there. This is local synthetic qualification, not permission to deploy.

Stop preparation pauses the selected timer at a durable cutoff. Preview displays its unsaved
parts, eligible same-task plans and matching/linked recorded work. Selecting a plan is explicit;
Save actual keeps existing associations, while Fit/Split/Record as scheduled use the existing
explicit policies. Stale timer/plan revisions or a changed consent manifest refuse the approval.
Unlinked direct `POST /timers/{id}/stop` remains available with its original receipt behavior.
Start from a plan, manual recording, work/correction writes, OS idle and focus remain outside
this slice. Recorded intervals are visible through the existing ledger and a read-only interval
display; this display seam must be composed with #146's manual-work inspector, not duplicated.

PostgreSQL planning and timer mutations share the `hosted_timer_state` row reservation.
Approval stages intervals, optional current-schedule changes, stopped/continued timer state and
final receipt in **one transaction**. Original plan endpoints and previously saved intervals are
not rewritten. There is no filesystem reconciliation window on PostgreSQL. Guards inspect that
store, never an unrelated local timer file. Existing bounded reports read committed work from a
repeatable-read snapshot; active/paused buffers do not become performed work.

The per-tab journal retains the fixed operation ID after a lost response. Recovery is GET-only;
a different client/process can fetch the exact original finalized receipt. Explicit API retry
with the original payload returns that same result; changing the payload conflicts. No schema
migration or generated contract change was necessary.

## Focused evidence

Seams follow #138: built React → real FastAPI → disposable loopback PostgreSQL, plus public
SQLite/PostgreSQL HTTP parity and existing regressions. All data is synthetic; PostgreSQL 17
runs in an independently owned loopback container, with disposable schemas and restricted runtime
roles. Browser checks use the repository's existing opt-in pytest/Playwright harness pattern.

- First API test failed at missing hosted Stop-review route; minimal implementation passed.
- Fit/stale tests then exposed the existing internal PG unlinked-only guards; narrow timer-only
  staging support passed without enabling manual recording.
- First browser test failed because hosted Agenda lacked timer controls. Reusing the existing
  controls/presenter passed lost acknowledgment and real process-replacement checks.
- Read-only interval assertion first failed against the plan-only ledger; after composing the
  shared ledger/interval formatter, visible exact saved endpoints pass after reload.
- Browser also checks a second client's intervening plan edit is rejected, explicit new approval
  links work via Fit, source originals survive, and the earlier interval stays byte-for-byte equal.
- API coverage includes same-payload retry/mismatch, new matching-work invalidation, concurrent
  Fit vs plan edit, all existing policies, and a deferred commit fault rolling back the interval,
  plan, timer transition and receipt together.

Focused commands (set `TIMETRACE_SPIKE_POSTGRES_URL` to the dedicated disposable loopback target):

```sh
.venv/bin/python -P -m pytest -q tests/test_hosted_stop_review_145.py tests/test_stop_review_67.py tests/test_hosted_timer_workspace.py tests/test_hosted_native_plans.py tests/test_postgres_spike.py tests/test_recorded_work.py
TIMETRACE_STOP_BROWSER=1 .venv/bin/python -P -m pytest -q tests/test_hosted_stop_browser_145.py
node --test tests/test_react_stop_recovery.cjs
# frontend/agenda, with an absolute disposable TIMETRACE_DB_FILE before generation:
npm run generate -- --check
npm run check
npm run build
```

The focused API/regression command passed **80**, skipped **4** (three PG-only scenarios' SQLite
variants and the separate timer-control browser opt-in), with 445 existing serializer/SQLite
warnings. The new browser workflow passed; shared Stop recovery Node tests passed **4**.
Contract check, TypeScript, build, scoped Ruff and whitespace checks passed. Browser evidence is
Chromium/UTC only; no physical accessibility, mobile, cloud or owner acceptance is claimed.
Full suites were deliberately not run for this ticket. Independent review remains required.

## Independent-review repair: overnight Agenda readback

The reviewer found that hosted Agenda reused Calendar's start-window cohort, hiding work that
began before the selected day. Hosted **Agenda** now reuses the ordinary overlap-based `readDay`
reader, including its browser-local day boundaries and refresh revision. **Calendar** retains
`readCalendar`, its range and `legacy_cohort=start`. No backend, receipt, consent, endpoint,
association, report or read-only inspector behavior was changed. The display remains composable
with #146 rather than adding another work editor.

The existing two-client browser scenario now runs same-day and overnight variants. The overnight
variant controls only the timer service's clock at the process boundary: Start at
`2025-01-01T23:50:00Z`, reviewed Stop at `2025-01-02T00:10:00Z`. Real PostgreSQL, HTTP, approval,
lost acknowledgment, process replacement and receipt recovery remain in use. After recovery and
reload, the January 2 Agenda shows the carry-in and its exact full endpoints (1200 seconds), with
one Stop approval request and one recorded interval. Calendar's January 2 request still has its
original day bounds/start cohort and excludes that carry-in. The report credits the whole 1200
seconds to January 1 and zero records to January 2; no clipping or Stop-day rebucketing is added.

Red: the new overnight case failed on the missing recorded-work ledger button after the exact
receipt and interval had already been recovered. After the reader fix, that display passed; an
additional report assertion exposed the harness's undeclared server timezone (host default
Europe/Warsaw versus Chromium UTC). The harness now explicitly sets server `TZ=UTC`, matching its
existing browser context, without changing production reporting semantics.

Final focused run, using the owned disposable PostgreSQL container and restricted runtime roles:

```sh
TIMETRACE_STOP_BROWSER=1 TIMETRACE_PLAN_BROWSER=1 .venv/bin/python -P -m pytest -q tests/test_hosted_stop_browser_145.py tests/test_hosted_stop_review_145.py tests/test_hosted_native_plans.py tests/test_hosted_native_plans_browser.py
```

**25 passed, 3 skipped** (the PostgreSQL-only concurrency/fault scenarios' SQLite variants).
This includes both Stop browser variants and both existing Agenda/Calendar native-plan browser
workflows. Shared Stop-recovery Node checks passed **4**; TypeScript, built React, scoped Ruff and
whitespace checks passed. No full suite, cloud operation, issue write or integration-worktree edit
was performed. Independent re-review remains required.

## Integration with the reviewed workspace candidate

The integration based on `6ba426b6` merges the exact repaired tip `9b827b67`. The planning
composition retains #142's virtual/exact occurrence reader, recurring plan rows, occurrence
controls and consented removal, alongside #151's saved/remembered Calendar view, week start,
slots, density and scrolling settings. Agenda alone uses overlap reads; Calendar keeps its
start cohort. #140's PostgreSQL task/plan reservation and precondition headers are unchanged.
The existing recurring browser probe now scopes plan selectors to the grid/day timeline so the
shared task-to-time launcher cannot be mistaken for a scheduled occurrence. A new API assertion
also verifies that all three reviewed Stop routes remain absent from the default hosted factory.
No #146 commits or manual-work capabilities are included.

Focused integration checks used a newly owned PostgreSQL 17 container bound only to loopback,
per-test disposable schemas/restricted roles, isolated browser profiles and synthetic data:

```sh
# Use the disposable environment above; leave idle detection unset for API regressions
# (browser subprocesses explicitly disable it themselves).
uv run --with playwright python -P -m pytest -q \
  tests/test_hosted_stop_review_145.py tests/test_stop_review_67.py \
  tests/test_hosted_timer_workspace.py tests/test_hosted_native_plans.py \
  tests/test_hosted_recurring_plans.py tests/test_hosted_task_management.py \
  tests/test_postgres_spike.py tests/test_recorded_work.py
TIMETRACE_STOP_BROWSER=1 TIMETRACE_PLAN_BROWSER=1 TIMETRACE_PREFERENCES_BROWSER=1 \
TIMETRACE_TIMER_BROWSER=1 TIMETRACE_TASK_BROWSER=1 \
uv run --with playwright python -P -m pytest -q \
  tests/test_hosted_stop_browser_145.py tests/test_hosted_recurring_plans_browser.py \
  tests/test_hosted_native_plans_browser.py tests/test_hosted_preferences_151_browser.py \
  tests/test_hosted_task_management_browser.py tests/test_hosted_timer_workspace.py
```

The API/regression batch passed **115**, skipped **4** (three PostgreSQL-only cases' SQLite
variants and the separate timer browser opt-in). The browser-enabled composition batch passed
**27**, including both reviewed Stop variants, real process replacement, exact receipt recovery,
recurring move/resize/skip, linked-work-preserving removal, saved/remembered Preferences and
#140 desktop/mobile task management. The final selector-scoped recurrence rerun and ordinary
SQLite Preferences bootstrap smoke passed **3**. Additional Preferences/SQLite/Calendar API checks
passed **74**; source-contract/workspace/concurrency checks passed **48**. Focused frontend composition
checks passed **41**, plus **4** shared Stop-recovery Node checks. Generated-client freshness,
TypeScript, Vite build, changed-file Ruff and whitespace checks passed.

An initial API run exported idle detection off and therefore failed the existing frozen-gap
regression; removing that harness override restored its expected behavior. Initial recurrence
browser assertions needed the selector/copy composition above, not a domain change. Repository-wide
Ruff still reports **18 pre-existing errors** in unchanged migration, CLI, analytics and Google-test
files; scoped lint passes. Existing serializer/SQLite adapter warnings remain. Full suites, cloud,
personal data, provider calls, issue writes, push, physical devices/accessibility and owner acceptance
were deliberately excluded. Independent final merge review and the remaining #138 release gates
are still required.
