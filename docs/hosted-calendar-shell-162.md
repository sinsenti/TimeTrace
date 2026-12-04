# Hosted Calendar shell (#162)

The local PostgreSQL qualification screen reuses the ordinary Calendar toolbar (including its
phone Go to date dialog and options sheet), Planning tasks rail, compact Timers disclosure and
grid. The SQLite screen uses the extracted toolbar without a workflow redesign. Agenda continues
to use the existing hosted fallback; its call sites and shared navigation are unchanged.

Planning task slots use the existing plan-create safety hold, exact acknowledgment and read-only
recovery. Hosted status updates carry the ETag from their exact task read, rather than bypassing
workspace concurrency checks. Hosted rail Edit opens the already-qualified task inspector; new
tasks use the existing safety-aware planning-task creator. Recurring task standalone slot creation
is individually disabled (edit projected occurrences through the schedule instead).

## Bounded evidence

`tests/test_hosted_calendar_shell_162_browser.py` compares real built React at 1440 and 390 on fresh
SQLite and a disposable PostgreSQL schema with a restricted runtime role. It operates the timer
disclosure, actual phone date dialog/options or desktop date/view controls, Next, task filtering
and Schedule, verifies persisted plan originals and Scheduled task status, and reloads the grid.
The first hosted run failed because the Planning rail was absent; the implementation passes all
four cells. No successful domain response is faked. Browser output includes screenshots and request
observations. This is functional shell evidence, not full visual/accessibility or all-action parity.

## Remaining boundaries

Hosted Calendar does not enable Google, Assistant, raw SQL or OS idle behavior. Calendar grid
range creation, drag/resize/drop-to-unschedule and Vim editing are not wired on the hosted adapter;
use Plan session, Schedule and exact-entry Edit/Remove instead. Compatibility-row Totals are not
exposed: their legacy `/sessions` accounting API is not a hosted capability. Focus/assignment
extras in the local Timer strip remain individually excluded in hosted mode. Exact-entry panels
retain the qualified hosted editors rather than claiming the full local details-dialog presentation.
Physical touch, other engines and whole-app acceptance remain outside this bounded check.

No cloud publication, providers, personal storage or SQLite schema changes are involved.
