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

Initial implementation focused checks: four shell browser cells passed; 22 selected workflow/exclusion checks passed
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

## Review repair: schedule outcomes, history and Today

The three review findings are repaired without changing the existing desktop/phone model:

- The Planning rail forwards and visibly reports `Scheduled session saved.` with the status-write
  outcome, using the local Calendar wording. Missing-revision, stale and unconfirmed status updates
  remain warnings after a saved plan, not reasons to retry either write. Refresh plans reads only.
- Planning filter edits replace the current URL entry, as on SQLite. Date/view navigation still
  pushes distinct viewports, so Back returns to the preceding viewport rather than intermediate
  search keystrokes.
- Today uses the existing CalendarGrid recenter signal and date guard. Clicking Today twice while
  already on today's date recenters both times, without adding redundant history entries. The
  actual phone Go to date dialog uses that same action.

`tests/test_hosted_calendar_review_162_browser.py` exercises these behaviors in real built React
on disposable SQLite/restricted PostgreSQL at 1440/390. History and repeated same-day recentering
are compared on both backends. Six PostgreSQL warning cases use the actual plan/status APIs:
only the exact task-read ETag is withheld for missing-revision; a real concurrent task edit makes
an original status PUT return 409; a real successful status PUT loses only its acknowledgment.
Persisted plan originals/task status and exactly one submitted plan write (and zero/one status
write) are checked after read-only Refresh and reload. No write success is fabricated.

Review-repair validation passed all 14 new browser cases plus the four existing shell cases
(18 total). A final strengthened run explicitly checked all six warning notices are visible;
all six passed. The two focused Node files passed 10 cases; typecheck/build, scoped Ruff/format
and whitespace checks passed. Earlier implementation suite counts above are historical evidence,
not full-suite reruns for this repair. Screenshots and JSON readback/traffic observations accompany
the browser outputs; no physical-touch or whole-Calendar parity claim follows from them.

The three initial hosted regression probes failed on the reviewed source. An intermediate scroll
oracle also failed on SQLite because it omitted the browser viewport's maximum-scroll clamp;
the corrected oracle checks the existing current-time target bounded by that measured maximum.
These failed runs remain separate from passing evidence. The review does not close any of the
remaining gaps below.

## Remaining Calendar parity gaps — not accepted omissions

Calendar grid drag/resize/drop-to-unschedule and Vim editing remain missing from
the hosted adapter. Plan session, Schedule and exact-entry Edit/Remove are working alternatives,
not completion of those gesture gaps. Compatibility-row Totals remain absent because their legacy
`/sessions` accounting API is not a hosted capability; this is still a UI/accounting parity gap.
None of these differences is a parity pass, an accepted omission or waived by this bounded shell
repair. Physical touch, other engines and whole-app acceptance remain unproved.

Google, Assistant, raw SQL and OS idle behavior remain unavailable. Local Timer-strip
Focus/assignment extras are still excluded individually; this repair does not activate them.

No cloud publication, providers, personal storage or SQLite schema changes are involved.

## Visible hosted Calendar Entry details (#169)

Hosted Calendar uses the regular Calendar’s native dialog shell for grid and list selections and
exact links. The dialog opens while the exact entry loads; unavailable reads can be retried without
replaying a write. Closing clears only `entry` and returns focus to the entry link when available,
or the Calendar date control when it is not. Back/Forward restores the URL’s selection. The underlying
range stays mounted across successful editor refreshes so the dialog need not move the grid.

The hosted composition still owns exact reads, original plans, saved revisions and the existing
plan, recording and work-review actions. Uncertain history remains read-only. Agenda keeps its
responsive inspector and the regular SQLite Calendar retains its existing details and editors.

Build React and run `tests/test_hosted_calendar_entry_169_browser.py` with
`TIMETRACE_TASK_BROWSER=1`, Chromium/Playwright and a disposable loopback PostgreSQL URL as
in [the existing hosted setup](research/vercel-neon-preview-runbook.md#optional-busy-fixture-165).
The probe covers desktop and phone viewports on PostgreSQL and SQLite, with emulated taps on hosted
phone. It checks visible loading and read-only retry, exact URLs, focus, scroll and no click writes.
The phone recording case
uses the actual reviewed mutation and public receipt; native-plan, imported-history and recovery
probes cover the other existing hosted action boundaries. The PostgreSQL desktop and phone probes
failed against the built `64be5ae2` baseline (no dialog) and passed with the fix. On the independent
busy fixture, the dialog for **Morning illustration block** opened fully inside both the 1440×979
and 390×844 Chromium viewports; closing restored focus and retained grid scroll without a write.
This does not qualify physical devices, other browser engines, or cloud deployments.

## Native range-to-draft (#172)

Hosted Calendar uses the shared grid selection and range classifier. Click or drag in the timed
schedule to open a draft. An entirely elapsed range opens **Record actual work** with an explicit
preview and any required overlap consent; all other ranges open **Plan session**. A single Month
cell starts at local 09:00 for the configured slot length; a Month drag keeps its local midnight
boundaries. Date-only entries still open their own dialog. A range starts unassigned and unlinked;
choosing or creating a task attaches only to the draft until time is explicitly saved. Selection
and cancellation do not write time or change task status, and cancel returns focus to the Calendar
controls. Existing safety holds and read-only recording recovery still apply.

`tests/test_hosted_calendar_range_172_browser.py` exercises native click/drag, cancellation,
suggestions and create-and-attach, exact plan originals and recording readback, overlap consent,
and a dropped recording acknowledgment through the actual API on both backends. It checks
non-UTC Month boundaries, restarts the hosted server before receipt recovery, and checks the
phone-width list and manual alternatives with emulated Chromium. This is #172 evidence only;
it does not qualify physical touch or the rest of the Calendar parity matrix.
