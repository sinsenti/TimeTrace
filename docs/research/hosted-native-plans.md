# Native plan qualification (#141)

Supporting evidence for [#141](https://github.com/sinsenti/TimeTrace/issues/141) under
[the hosted qualification spec #138](https://github.com/sinsenti/TimeTrace/issues/138).
Local engineering proof only, not owner/Preview/Production acceptance.

## Capability boundary

The recurrence exclusions below describe the #141 checkpoint. [#142](hosted-recurring-plans.md)
subsequently enables existing native occurrence edits/skips and All future duration in this same
shell, with additional recurrence runtime grants; task recurrence setup remains unavailable.

`create_hosted_app(..., workspace_ui=True)` serves the existing built `/calendar-preview` and
`/agenda-preview` pages alongside Tasks, with `/dashboard` and `/agenda-view` redirects. It adds
`POST /scheduled-sessions`, numeric-revision `PUT /scheduled-sessions/{id}`, exact removal preview
and consented removal. Default hosted and Vercel entrypoints remain API-only/read-only for plans;
this is not a cloud release switch. Bind qualification to loopback: it has no authentication.

The shell's `hosted-native-plans` marker enables only Tasks, Calendar and Agenda navigation. Existing
page modules select `HostedPlanning`, a constrained composition of the existing `CalendarGrid`,
`LedgerEntries`, `PlanCreate`, `PlanEdit`, `PlanRemoval` and read-only recovery components. Google,
timer and Assistant providers are not mounted. The task picker reads the existing task registry;
it does not pretend PostgreSQL supports the SQLite-specific ranked launcher. Other page URLs
remain unmounted. No daemon lifespan, job or migration is run by the hosted process.

Original plan endpoints remain immutable, including microseconds; edits CAS the exact ID/revision
and leave recorded work unchanged. Exact `entry` links read the saved UUID even outside the display
window. Stale edits retain the attempted interval, offer a read-only check, and require explicit
discard rather than replay. Plan creation retains the existing uncertain-create hold, not an
idempotent create receipt. Removal always opens the existing exact ownership review, including
whole linked intervals outside the schedule. Only **Remove schedule** is enabled: linked work is
detached with a revision increment, never deleted, while unrelated work and ratings remain intact.
Fit, Delete everything, extension, reassignment, recurrence and Google mutations are refused or
unmounted, not simulated. An unfinished associated timer blocks removal.

`HostedPlanService` is a capability/validation boundary, not a second plan implementation. Writes
use shared `SessionService` and `PlanRemovalService`. PostgreSQL native writers and removal previews
reserve the same transaction-scoped timer-state row as hosted timer mutations, then reread state;
no zero-row SQLite UPDATE, process-only lock or local timer file is used. Consent fingerprints cover
the full current manifest. Removal commits detachment, plan removal and its finalized operation
receipt together; identical retries recover the same result, mismatched payloads conflict. Hosted
schemas have no Google/AI tables, so the manifest omits those unavailable dependencies explicitly;
the local SQLite provider/AI checks are unchanged.

## Schema and runtime grants for the later merger

**No new migration or old revision edit.** This slice uses the existing frozen chain
`0001_hosted_timer_slice → 0002_hosted_workspace_reads` (current exact hosted schema requirement).
There is no #141 revision to reorder alongside other slices. Any future #141-specific migration
must have its own unique `141` suffix rather than altering these revisions. Do not apply this chain
in place to the deployed matched v1 app/database pair.

The disposable runtime login has SELECT on hosted tables, INSERT on `task` and `mutation_operation`,
INSERT/UPDATE/DELETE on `scheduled_session`, and UPDATE on `session` (detachment) and
`hosted_timer_state` (shared reservation). It has no task UPDATE/DELETE, work DELETE, schema DDL,
role-management or migration privilege. These are local test grants, not an edit to Preview grants.

## Focused evidence and reproduction

Use the isolated container/environment recipe in [the parity checklist](hosted-workspace-parity.md#reproduce-the-disposable-qualification),
install Playwright in the private environment, build React, then opt in:

```bash
TIMETRACE_PLAN_BROWSER=1 uv run --with playwright python -P -m pytest -q \
  tests/test_hosted_native_plans.py tests/test_hosted_native_plans_concurrency.py \
  tests/test_hosted_native_plans_browser.py
```

Browser tests launch their own loopback FastAPI processes and real restricted PostgreSQL sessions;
they do not fulfill requests with fake success. Both Calendar-created and Agenda-created plans are
reopened through exact cross-view links after actual process replacement, edited, checked after a
competing public-client write, reviewed/canceled and removed with linked work preserved. Expected
browser failures are only the deliberate stale-write 409 and removed-plan exact-read 404. All
observed page writes are asserted explicitly. Synthetic linked work/ratings are seeded at the DB
fixture boundary because hosted recording is not enabled by this ticket. Timer-blocker coverage
likewise seeds an imported association; it does not claim linked Start is enabled.

TDD first observed missing hosted POST (404) and missing browser Plan session before implementation.
The focused API/SQLite/browser checks cover exact readback/revision, fractional timestamps, consent
staleness from changed linked work, competing editors/removals, matching receipt retries, atomic
rollback when receipt INSERT is denied, and associated unfinished timer refusal. Shared SQLite
plan/removal/timer regressions, generated-client check, scoped frontend tests, typecheck/build and
scoped Ruff supplement the highest browser seam. Full suites are deliberately deferred to #156;
no personal database, provider, cloud, issue write or push is involved.

Final local run: **125 focused Python tests passed (87 existing serialization/SQLite warnings)**,
including both native-plan browser workflows and the predecessor Tasks browser workflow; **17
focused frontend tests**, generated-client check, TypeScript check, Vite build, scoped Ruff and
whitespace checks passed. An earlier broader SQLite batch had four failures because the launcher
explicitly disabled idle detection while those tests require it; removing that test-environment
override passed the affected cases and the final combined selection. This is not a full-suite pass.

## Remaining release gates and convergence

As #143 all-day events, #144 shared timers and later recurrence/recording capabilities land, compose
their supported components into the existing page modules and converge `HostedPlanning` back into
the full page containers. Do not leave a second domain implementation or enable currently dead
controls wholesale. Device/auth/Preview/cold-function testing, complete import/restore/rollback and
final owner/Production acceptance remain separate #138 release gates. Lost create ACKs have safety
holds, not exactly-once receipts. No cross-tab/offline delivery guarantee is added here.
