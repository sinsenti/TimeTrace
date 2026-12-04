# Hosted Calendar shell (#162)

The local PostgreSQL qualification screen reuses the ordinary Calendar toolbar (including its
phone Go to date dialog and options sheet), Planning tasks rail, compact Timers disclosure,
schedule filters, grid and list. The SQLite screen uses the extracted toolbar without a workflow redesign. Agenda continues
to use the existing hosted fallback; its call sites and shared navigation are unchanged.

Planning task slots use the existing plan-create safety hold, exact acknowledgment and read-only
recovery. Hosted status updates carry the ETag from their exact task read, rather than bypassing
workspace concurrency checks. Hosted rail Edit opens the already-qualified task inspector; new
tasks use the existing safety-aware planning-task creator. Recurring task standalone slot creation
is individually disabled (edit projected occurrences through the schedule instead).

## Bounded evidence

`tests/test_hosted_calendar_shell_162_browser.py` compares real built React at 1440 and 390 on fresh
SQLite and a disposable PostgreSQL schema with a restricted runtime role. It operates the timer
disclosure, actual phone date dialog/options or desktop date/view controls, Next/Back/Forward,
planning-task filtering and Schedule, verifies persisted plan originals and Scheduled task status,
reloads the grid, and actually filters and switches grid/list.
The first hosted run failed because the Planning rail was absent; the implementation passes all
four cells. No successful domain response is faked. Browser output includes screenshots and request
observations. Desktop grid geometry is identical in width/left edge (1177px at x=263); hosted starts
at y=205 versus SQLite y=238 because compatibility Totals are excluded. Both phone grids fill
390px; hosted starts at y=191.75 versus SQLite y=293.56 with local-only chrome/Totals. These are
observed differences, not pixel-parity claims. This is functional shell evidence, not full
visual/accessibility or all-action parity.

Final focused checks: four shell browser cells passed; 22 selected workflow/exclusion checks passed
(native create/edit/removal, date-only Calendar interaction, recurring move/resize/skip, reviewed
manual recording/lost acknowledgment, signed corrections/association, exact legacy recovery across
process replacement, actual Markdown downloads, remembered views and all-page capability gating).
Scoped API checks passed 69 with two dedicated all-day-page browser probes not opted in; native
Calendar browser checks do cover its all-day creation/readback. Node passed 102, including six new
hosted rail adapter cases for ETag/stale status writes and acknowledged/uncertain task creation.
Typecheck, Vite build, scoped Python Ruff/format and whitespace checks passed. The full Python
suite is deferred to final integration, not claimed here.

Retained failed attempts are not passes: dependency setup initially lacked psycopg; the intended
red then proved the missing rail. An intermediate browser run collided with a Vite rebuild and
received obsolete-asset 404s; final workflow execution used a frozen build. Four expanded shell
probes initially used an incorrect exact nested-select label selector; the corrected accessible
combobox selector passes all four cells. No production response was faked to obtain these passes.

## Remaining boundaries

Hosted Calendar does not enable Google, Assistant, raw SQL or OS idle behavior. Calendar grid
range creation, drag/resize/drop-to-unschedule and Vim editing are not wired on the hosted adapter;
use Plan session, Schedule and exact-entry Edit/Remove instead. Compatibility-row Totals are not
exposed: their legacy `/sessions` accounting API is not a hosted capability. Focus/assignment
extras in the local Timer strip remain individually excluded in hosted mode. Exact-entry panels
retain the qualified hosted editors rather than claiming the full local details-dialog presentation.
Physical touch, other engines and whole-app acceptance remain outside this bounded check.

No cloud publication, providers, personal storage or SQLite schema changes are involved.
