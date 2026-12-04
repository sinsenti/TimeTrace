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
observations. At the #162 checkpoint, desktop grids measured 1177px at x=263 on both backends and
phone grids filled 390px. Hosted started higher because it lacked Totals and other local chrome.
Those measurements predate #174 and are not pixel-parity claims. This is functional shell evidence,
not full visual/accessibility or all-action parity.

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

[Native grid move and resize](research/hosted-recurring-plans.md#native-calendar-move-and-resize-173)
are covered by #173; [drop-to-unschedule](#native-drop-to-unschedule-176) is covered by #176.
[Calendar keyboard and Vim actions](#calendar-keyboard-and-vim-177) are covered by #177.
Physical touch, other engines and whole-app acceptance remain unproved.

Google, Assistant, raw SQL and OS idle behavior remain unavailable. Local Timer-strip
Focus/assignment extras are still excluded individually; this repair does not activate them.

No cloud publication, providers, personal storage or SQLite schema changes are involved.

## Calendar keyboard and Vim (#177)

**Preferences → Calendar browser preferences** uses the same browser-owned Vim setting as the
SQLite app. Hosted Workspace Preferences, reporting timezone and the database schema are unchanged.
Turning Vim off does not remove ordinary Tab/Enter access to date and view controls, plan links,
or their editors. On desktop, Tab to the grid when Vim is enabled. Typing, focused controls
(including the resize separators) and open dialogs keep their own keys.

- `h` / `l` move a day. `j` / `k` move a time slot (a week in Month). `v` toggles the visual
  range; Escape leaves Visual mode or clears the cursor. The grid highlights the range and the
  live status reports its mode and cursor time. `i`, `s` and Enter draft the range; `o` / `O`
  draft one slot after/before an entry. Drafts are not saved until explicitly submitted.
- `e` / `c` open the exact native schedule editor. `x` previews and requires confirmation for
  schedule-only removal (including an exact occurrence skip), preserving linked work and the task.
  Keyboard actions use the same revision checks, removal consent and receipt recovery as other
  Calendar entry points; there is no shortcut-only writer.
- `a` opens the Planning task creator. `t` goes to Today; `d`, `w`, `m` switch views; `gt` and
  `gT` open Habits and Statistics for the current date. The list still has ordinary link access.

Built Chromium regression: opt in with `TIMETRACE_TASK_BROWSER=1` and run
`tests/test_hosted_calendar_keyboard_177_browser.py` against disposable PostgreSQL and SQLite
using the existing Calendar browser setup. These are browser-automated key events, not physical
keyboard, native Vim, or assistive-technology qualification.

## Planning card drop (#175)

Drop a non-recurring Planning card onto a timed slot, or onto a Month day to use 09:00 in the
browser's local time. Calendar uses the task's tags and estimate (15 minutes by default; estimates
above two hours use 30 minutes). A slot that has not ended saves one native scheduled session, then
attempts a revision-checked Scheduled update only after the exact plan acknowledgment. A status
warning does not roll back the saved plan. A lost plan acknowledgment blocks another plan save until
you use **Plan session** to review the scheduled day; the read does not replay the plan or update status.

An elapsed slot opens a recording draft with the exact interval and assigned task. Preview and
explicitly save to record work; discarding the draft writes nothing. Recording from a drop does not
link a plan or change task status. **Schedule** remains available without drag-and-drop. Standalone
slots for recurring tasks remain unavailable.

`tests/test_hosted_calendar_drop_175_browser.py` exercises real pointer drops in built Chromium
against disposable PostgreSQL and checks the matched timed drop on SQLite. The #162 status-warning
probes also exercise real drops with a missing task revision, stale status write and lost status
acknowledgment. No production response is faked to demonstrate a successful write.

## Compatibility Totals (#174)

Hosted Calendar uses the shared Totals disclosure and desktop width control. Task and tag
breakdown buttons change the schedule filter, not the Totals read. Visibility and width are
browser-local (including the Totals controls in hosted Preferences); workspace Preferences
continue to use their separate revision-checked PostgreSQL save.

Only the full hosted workspace mounts `GET /calendar/compatibility-rows`. It requires an ordered
start/end range no longer than the shared 400-day projection window, uses the same start-inclusive,
end-exclusive cohort as SQLite's bounded `GET /sessions`, and keeps saved rows and recurrence
exceptions in one read snapshot. The route returns accounting fields only; no legacy sessions
router or writers are mounted. Each row contributes its full stored duration, with full credit
under each tag for multi-tag rows and taskless/default-tag breakdowns. This includes uncertain
history and returned native projections; typed plans, date-only events and unpublished timer time
are not added. The Calendar range uses browser-local midnight boundaries, not the hosted reporting
zone or the overlapping Agenda cohort.

`tests/test_hosted_calendar_totals.py` compares the two API cohorts around a DST change, including
carry-in/out, overlapping rows, a skipped occurrence and an occurrence moved into a typed plan.
`tests/test_hosted_calendar_totals_browser.py` exercises the built UI on both databases at 1440px
and 390px: independent tag/task filtering, disclosure and width persistence, restart (PostgreSQL),
failed-read retry, DST boundaries, and all-day/live exclusions. It also checks that the hosted
Totals preferences do not change the workspace preference revision. This covers #174 only, not the
remaining native Calendar workflows or #156 qualification.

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

## Native drop-to-unschedule (#176)

Dragging a hosted native Calendar block onto the highlighted Planning rail removes **only its
schedule**. Calendar checks that the exact plan still matches the block the user picked up, then
reads the ownership preview. An unchanged, independent plan without dependencies can be removed
without a dialog. Linked work, other dependencies and recurring occurrences use the existing
**Remove scheduled time?** review instead. Cancel leaves the block at its original time. Removal
detaches linked work without deleting it or changing the task; occurrence removal skips that
occurrence, not the series. A rail drop never also moves the block. Recorded work, uncertain
history, timers and date-only events are not native plan drag targets.

An intervening plan change before preview stops the gesture without a write. A change after
preview can invalidate consent at the server; Calendar does not submit it again. A lost
acknowledgment keeps the existing browser safety hold: **Check plan action (read only)** looks
up the operation receipt, including after reload and server replacement, without replaying removal.

After building React, run `tests/test_hosted_calendar_unschedule_176_browser.py` with
`TIMETRACE_TASK_BROWSER=1`, Chromium/Playwright and a disposable loopback PostgreSQL URL.
The probe drags actual grid blocks: it checks plain removal on both stores, and linked work,
virtual/materialized occurrence scope, stale reads and consent, and lost acknowledgment recovery
on PostgreSQL. This is desktop Chromium evidence, not physical-touch or whole-app qualification.
