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
