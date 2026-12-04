# Native recurring plan edits (#142)

Supporting evidence for [#142](https://github.com/sinsenti/TimeTrace/issues/142) under
[the qualification spec #138](https://github.com/sinsenti/TimeTrace/issues/138).
Local engineering qualification only; not Preview, Production or owner acceptance.

## Boundary

The existing opt-in `workspace_ui=True` Calendar and Agenda shell now includes native projections
and captured recurring plans. It reuses the existing grid, ledger, current-schedule editor,
This occurrence / All future occurrences duration choice, removal consent and operation recovery.
No Google routes, provider calls, recurrence pre-generation or new domain UI are introduced.
The default hosted API remains without plan writers; the workspace flag still refuses a Preview origin.

- Moving changes only the selected occurrence. Capture replaces its `virt:` identity with the
  acknowledged UUID, preserving the original UTC anchor and original endpoints. Old exact occurrence
  links resolve the moved occupant, including after process replacement.
- All future changes only duration, on the selected occurrence and the series rule. It does not
  rewrite intervals of other saved overrides or recorded work. Their plan revisions invalidate old
  series-edit targets; old projection tokens also become stale.
- Remove schedule is a consented single-occurrence skip. Cancel is read-only. Removing a captured
  occurrence keeps the skip anchor and detaches explicitly linked work without deleting or changing
  its intervals. Unrelated work and historical metadata remain intact. There is no series-wide
  destructive action, Delete everything, or inferred work ownership in this hosted slice.
- Stale projection/plan edits cannot overwrite current state. The existing editor retains the attempt,
  permits read-only exact-anchor checking and requires explicit discard. Removal fingerprints are
  rechecked under the same planning reservation; skip and finalized receipt commit together. Matching
  retries recover the receipt without creating another exception.

All affected writes reserve the shared PostgreSQL timer-state row, not a process lock or the SQLite
zero-row UPDATE. Hosted reservations refuse pending timer operations before writing. PostgreSQL does
not inspect local timer files or nonexistent AI/provider tables; SQLite retains its existing guards.

## Native Calendar move and resize (#173)

In the hosted Calendar grid, moving a native timed plan opens **Edit current schedule** with the
proposed endpoints. Month moves keep local wall time, even across a daylight-saving transition.
An ordinary plan's end handle saves directly. Resizing a recurring occurrence instead opens the
same editor with no scope preselected: choose **This occurrence** or **All future occurrences**.
The grid restores the saved geometry after the gesture; recorded work, uncertain imported history,
live timers and date-only entries are not gesture-write targets.

The range identifies the block the pointer saw. A separate exact plan/anchor read must match that
snapshot, and the write carries the exact read's revision. Late reads cannot open an editor over
another selection. Stale or unconfirmed direct resizes show the existing Calendar read-only review;
reviewing refreshes saved data without retrying the write or selecting another entry. This does not
introduce a durable edit receipt. Hosted acknowledgments must retain the exact original interval;
the local daemon still allows Google-origin originals to follow the current schedule after
publication detachment. Planning-rail removal, keyboard shortcuts and other Calendar parity gaps
are separately tracked and not covered here.

Reproduce the pointer regressions with the build and PostgreSQL setup below, enabling both
`TIMETRACE_PLAN_BROWSER=1` and `TIMETRACE_TASK_BROWSER=1`. The paired cases cover Month move/cancel
and direct end resize; hosted cases add recurring scope, stale discovery, concurrent edit, selection
change, and a committed resize with a dropped response followed by read-only recovery after real
server replacement. These are local Chromium checks, not a Preview/device qualification.

## Setup and runtime privileges

Use the disposable loopback recipe in [the parity checklist](hosted-workspace-parity.md), never a
personal database or existing cloud pair. **No new migration and no frozen migration edits.** This
slice uses the integrated `0004_hosted_workspace_merge` schema and existing recurrence exception
constraints. In addition to [#141's runtime grants](hosted-native-plans.md#schema-and-runtime-grants-for-the-later-merger),
the test role needs UPDATE on `task` (series duration) and INSERT/UPDATE on `recurrenceexception`.
It does not need recurrence exception DELETE, work DELETE, DDL or migration credentials.

Fixtures seed an existing native series and synthetic work at the import/setup boundary. **Native
task recurrence creation/editing remains hidden/refused in this hosted shell.** Enabling and qualifying
that setup workflow is outstanding for #138 release qualification and needs a follow-up ticket;
this slice does not claim the entire recurring-task lifecycle is delivered. Ordinary plan creation
and the integrated date-only event capability remain unchanged.

## TDD and focused evidence

Preapproved seams: built React → real FastAPI → disposable PostgreSQL, plus public API contracts on
restricted PostgreSQL and SQLite. No success-response fakes. Initial red cases observed hosted virtual
PUT 422, series resize 503 from SQLite-only locking, virtual skip preview 503 from an absent AI table,
and the built shell refusing projected-plan details. Each was followed by the corresponding minimal
implementation and green check. A later browser helper incorrectly expected the old virtual ID in a
resolved captured inspector; its oracle was corrected to expect the known acknowledged UUID while
retaining the old virtual deep link. A later historical-cohort test initially compared the changing
Agenda `measurement_at` as well as history; it now compares the complete persisted history items,
not the read observation timestamp. Both test-oracle failures were retained in local validation logs.

Reproduce after `uv sync --extra hosted`, installing Playwright in the private environment and
`npm ci && npm run build` in `frontend/agenda`:

```bash
TIMETRACE_PLAN_BROWSER=1 uv run --with playwright python -P -m pytest -q \
  tests/test_hosted_recurring_plans.py tests/test_hosted_recurring_plans_browser.py \
  tests/test_hosted_native_plans.py tests/test_hosted_native_plans_concurrency.py \
  tests/test_hosted_native_plans_browser.py tests/test_recurrence.py \
  tests/test_recurrence_service.py tests/test_session_service.py tests/test_plan_removal.py \
  tests/test_plan_only_removal_67.py tests/test_calendar_agenda_integration.py
```

Set `TIMETRACE_SPIKE_POSTGRES_URL` to the dedicated disposable `tt_test` / `tt_spike` loopback
container, as required by the shared fixture. Browser processes use their own ephemeral loopback ports,
private storage and UTC browser profiles. Both creation-mode predecessor cases and both recurring-edit
page cases ran: **162 passed, one existing Pydantic serialization warning**. The recurring browser cases
exercise visible occurrence selection, move/capture, All future duration, skip cancellation/confirmation,
stale competing-client capture and read-only recovery, then actual FastAPI process replacement and
both-page exact-anchor readback. API tests additionally cover captured resize/removal with linked work,
consent staleness, move-versus-skip concurrency and receipt-insert rollback. Generated-client check,
TypeScript check, build, five focused frontend cases and scoped Ruff/whitespace checks passed.

Full suites are intentionally not run in this slice. Final candidate full qualification, import/restore,
Preview authentication/device/cold-function checks, task recurrence setup, independent review and owner
acceptance remain #138 release gates. No issue writes, push, cloud or personal-data operations occurred.
