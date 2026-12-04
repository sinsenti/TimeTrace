# React Agenda preview

React Agenda is at `/agenda-preview`. `/agenda-view` redirects there with its query context.
Its Calendar link opens the [React web UI](react-web-preview.md)
on the selected date, leaving the Agenda tab in place. It reads a local day ([#87](https://github.com/sinsenti/TimeTrace/issues/87)) and
keeps **Adjust time** with the selected timer’s actions and **Idle preference** beneath them. It
supports task timer Start, selection, Pause, Resume and ±5 adjustments ([#88](https://github.com/sinsenti/TimeTrace/issues/88)),
[reviewed Stop](#reviewed-stop-89) ([#89](https://github.com/sinsenti/TimeTrace/issues/89)), [scheduled-session actions](#scheduled-sessions-90) ([#90](https://github.com/sinsenti/TimeTrace/issues/90)),
and [manual recording and saved-work corrections](react-agenda-recorded-work.md)
([#91](https://github.com/sinsenti/TimeTrace/issues/91)). The preview also supports targeted idle review
and the timer-bound Entry note, plus Task to time keyboard selection, timer shortcuts, and
[Activity discovery and pins](#activity-discovery-and-pins-92) as part of
[#92](https://github.com/sinsenti/TimeTrace/issues/92). See the [cutover notes](react-ui-cutover.md)
for compatibility and retirement details.

## Build and run locally

The web build uses Node **22.18+** and npm, runs without a Node server, and writes ignored assets
to `src/timetrace/interfaces/api/static/react-agenda/`. Use an editable source checkout (`uv sync`).
With React as default, build the assets before opening the web UI; without them the web pages show
build instructions. The daemon's HTTP API and CLI do not require the frontend bundle.

```bash
uv sync
cd frontend/agenda
npm ci
npm run generate -- --check  # compare tracked types to the actual root-daemon schema
npm run check               # TypeScript
npm test                    # frontend unit tests (including local-day/DST)
npm run build               # Vite output served by the daemon
cd ../..
```

After intentionally changing an API contract, run `npm run generate` from `frontend/agenda/` and
commit the regenerated `src/api.generated.ts`. The generator runs the app's OpenAPI exporter with
isolated temporary DB and timer paths, does not start a daemon, and includes only the preview's
allowlisted operations and their referenced schemas. If parallel slices touch the generated file,
combine the allowlist entries and then regenerate once from the merged source. `openapi-fetch` uses
those generated types. There is no second API server, cross-origin proxy, or production deploy step.

Use the [isolated development recipe](development.md#isolated-development), not your personal DB:

```bash
scratch_dir="$(mktemp -d -t timetrace-react-agenda-XXXXXX)"
export TIMETRACE_DB_FILE="$scratch_dir/demo.db"
export TIMETRACE_TIMER_STATE_FILE="$scratch_dir/active_timer.json"
export TIMETRACE_HOST=127.0.0.1 TIMETRACE_PORT=18187
export TIMETRACE_IDLE_DETECTION_ENABLED=false TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED=false
uv run timetrace daemon
```

Use an unused non-8002 port. In a second shell with the **same exports**, check `/health` on that
port, then seed the scratch daemon with a historical date and the browser's IANA timezone:

```bash
uv run python -P frontend/agenda/scripts/seed-preview.py --day 2026-10-25 --timezone Europe/Warsaw --dense
```

Choose another elapsed day if needed. The script guards against the default port and a non-scratch DB,
seeds real API records, and prints the separate future day with a projected occurrence. Omit `--dense`
for the small fixture. Browse `http://127.0.0.1:18187/agenda-view`, follow the preview link, pick the
fixture day, and inspect the moved plan, carry-in work and uncertain legacy row. Try the printed future
date, search `Writing`, and inspect the active running and paused timers. The timer clock displays
periodic daemon snapshots, not an estimated browser clock; **Refresh timers** requests another snapshot.

For a repeatable Orca browser read/race/Retry probe, start on Today in the preview and run:

```bash
orca eval --page <page-id> --expression "$(< tests/browser_react_agenda_87.js); probeReactAgenda('2026-10-25', '<projection-day>')" --json
```

It delays real responses and injects HTTP failures at the browser fetch boundary; the backing data and
successful Retry reads use the real daemon. Repeat with `orca viewport --page <page-id> --width 390
--height 844 --mobile --json` after a reload and check focus, target sizes, scrolling and the stacked
inspector. Width emulation is not physical iPhone Safari or Android Chrome validation.

## Read boundaries

- `GET /agenda?start=…&end=…&include_task_titles=true`: browser local midnight through *next local
  midnight*, as UTC instants, with the default overlap cohort. The response provides full intervals,
  not clipped fragments. The optional title map resolves only task IDs in those rows, in the same
  read snapshot; no unbounded Tasks list or per-row requests. Calendar/default callers are unchanged.
  Plan originals, current schedules and virtual projections are shown as plans; legacy rows do not
  become recorded work. The UI does not calculate totals from the ledger.
- `GET /api/tasks/launcher?view=suggested&limit=20&q=…`: bounded **Task to time** results. The empty
  search ranks scheduled tasks first. **Include completed** opts in for this search only. Typing
  only searches; launch via the selected result or its explicit **Start** button. Task to time and
  selecting an unfinished timer are independent.
- `GET /timers`: display authoritative unfinished timer state and elapsed time as of `observed_at`,
  including unresolved idle review where present. Keep last-known measurements on a status failure;
  acknowledgement alone may show the timer without an elapsed measurement. Retry refreshes status,
  not intent, and only a fresh status read re-enables the selected timer's actions.

## Activity discovery and pins (#92)

**Filter activities** narrows the four collapsible priority groups, independently of **Task to time**
and **History task title**. It uses the same bounded launcher API, with the selected priority and
completion filter, but hides fuzzy matches. Neither Enter nor Escape launches a timer or clears the
activity filter. Use a row’s **Start** button. **Task details** opens the owning task page without
replacing the Agenda. A scheduled hint is informational, never a link on a new timer.

The single **Task tag** filter applies to task metadata in the priority list and to saved entry/plan
tags in History & Plans. It does not narrow pinned activities or Task to time; neither task tags nor
task descriptions are folded into the ledger’s saved-note matching.

**Manage pins** searches at most 20 tasks. The manager and Pinned activities read at most 20 exact
task IDs per page in the order stored by the current Agenda (`timetrace.workspace.pins.v1`). These
shortcuts stay on this browser, persist across reload, and can be unpinned without deleting a task.
Unavailable identities remain removable. Read failures cannot launch an unknown task, and failed
storage writes leave the previous pin order intact. Explicit pinned Starts recheck task identity and
use the shared timer writer with the existing daemon preference, not the priority-list checkbox.

To repeat the Orca discovery probe, use the isolated setup above with port `18202`, a disposable
`react-design-review/<run>/daemon/scratch.db`, and an isolated browser origin/profile. This changes
pins and creates synthetic tasks, a plan and timers; do not run it on personal state. On the built
preview, run `probeReactAgendaDiscovery('Desktop')` from
`tests/browser_react_agenda_discovery.js` via Orca `eval`. Repeat with a distinct fixture label and
390px mobile emulation. The probe holds one real search response, fails one task metadata read, and
simulates one storage quota error at the public boundaries; normal reads and Starts use FastAPI.

## Timer write boundary

`useTimerWorkspace()` (`frontend/agenda/src/timer-workspace.tsx`) exposes `{state, control}` from a
single workspace-wide `createTimerController` instance. It uses the same writer, session-storage
journal, task launcher, and local quick-adjustment consent as the existing Agenda. The transport uses
only allowlisted generated-client routes. New timer surfaces must use this provider instead of
creating a controller. The preview exposes signed correction editors for saved work and for the
selected unfinished timer.

Start captures only the explicit task ID and Pause when idle preference. The launcher checks task
identity/completion; a discovered schedule hint never attaches the timer. Same-task Start selects the
existing unfinished timer without resuming it or changing the association. Selection never writes to
FastAPI. Only an acknowledgement for the current launch owner clears its search, and a late or
recovered acknowledgement doesn't replace a newer timer selection. ±5 reuses one-time consent and the
existing signed correction path: invalid steps are refused, not clamped; plans are unchanged.

An unknown result keeps the original operation ID and JSON. **Check saved operation** reads its
receipt, and **Retry same operation**, where offered, resends that fixed request, not new intent.
Reload keeps the journal and selection; it checks an unfinished receipt but does not replay it.
A historical acknowledgement settles its operation without replacing an equal or newer status-read
revision, or restoring a timer absent from a newer list.
Unported operations keep their existing workflow in the current Agenda. Neither offline capture nor
cross-device reconciliation is enabled.

For the #88 Orca probe, follow the isolated setup above with port `18188` and a disposable DB at
`react-design-review/slice-88-*/scratch.db`, seed two new tasks through `POST /api/tasks`, then evaluate:

```bash
orca eval --page <page-id> --expression "$(< tests/browser_react_agenda_88.js); probeReactTimers('First task', 'Second task')" --json
```

The probe needs unlaunched tasks and a synthetic browser profile without quick-adjustment consent.
It delays one real Start acknowledgement, drops one real Resume response, and fails a status read at
fetch; other writes and receipt reads go to the real daemon. For the receipt-freshness regression,
use `tests/browser_react_timer_receipts_88.js` and `probeReactTimerReceipts('New test task')` on a
separate `react-design-review/slice-88-review-*/scratch.db` fixture. It holds/fails display reads
and recovers a real Pause both with and without an independent daemon Resume in between.
Physical devices, broader accessibility,
full parity, busy-day performance gates and cutover remain later work.

## Task to time and keyboard (#92)

In **Task to time**, Up/Down moves the highlighted choice, Enter starts it, and Tab moves native
focus. Escape dismisses the choice without clearing the query; Enter cannot start a task until a
choice is armed again. A close match isn't picked automatically: use an arrow key or its **Start**
button. No shortcut starts an unassigned timer or links a schedule hint.

The compact Task to time strip keeps **Start unassigned** and its idle preference visible. Focus
**Find an activity…** or open **Task suggestions** to reveal the bounded picker, keyboard guidance
and its own Include completed filter. The separate **Filter activities** field never starts a timer.

The Activity bar puts local date and day navigation beside Plan session, Record actual work and
**Shortcuts & help**. The authoritative day progress sits above activity discovery; History & Plans
keeps a separate search and inspector (a side rail on desktop, stacked at narrow widths).
`tests/browser_react_agenda_visual_parity_122.js` checks this hierarchy, independent searches and
focus in Orca on the disposable #122 fixture at 1440 and 390 CSS pixels.

The preview's **Shortcuts & help** dialog lists the existing Agenda chords. Outside editors
and dialogs, **Alt+Shift+1–9** selects a timer in the displayed order, **Alt+Shift+P** pauses or
resumes the selected timer, **Alt+Shift+S** opens its reviewed Stop, **Alt+Shift+F** focuses Task to
time, and **Alt+Shift+Enter** starts its picked task. Repeats don't issue another action. Shortcuts
use the same controls, note-draft guards and receipt handling as the buttons. The current Agenda and
other pages keep their own keyboard behavior.

## Mobile Agenda timer bar (#133)

On narrow Agenda screens, the selected timer stays in a bottom bar with its elapsed time,
**Pause** or **Resume**, and **Stop**. Stop uses the existing review before saving. **Other timers**
shows the remaining timers and their state above the Agenda activity. Resuming a timer in that list
brings it into the bar after acknowledgement without pausing any other timer.

Tap the timer name in the bar or **More timer controls** to reach the Entry note, adjustments,
and other secondary controls. Inactivity-gap review and operation recovery stay visible outside
that disclosure. The layout does not change desktop Agenda, Calendar, or timer semantics.

## Mobile Day planner (B)

At widths up to 44rem, Agenda uses a week strip and a chronological, time-labeled **Day timeline**,
not a scaled hour grid. The strip respects Browser Preferences' first day of week; Previous/Next
week retain the selected weekday across month/year boundaries and Today selects the browser-local
calendar day. **Go to date** reveals the native Local date picker for arbitrary dates. Plan session stays in the
day header; Record actual work sits beside the timeline. Both open the existing editors.

Each full overlapping interval remains individually inspectable, with separate visual/text labels
for scheduled plans, projected occurrences, recorded work and uncertain legacy history. Carry-ins
retain their actual start and full interval, not a clipped midnight timestamp. The same saved-entry
filters apply before chronological ordering; their disclosure shows an active-filter count even
when closed. Filters do not replace the inspected entry. Changing day clears entry selection but
keeps the independent task launcher and history filters, as before.

On phones, **Active timers** and **Task to time** come before the date controls. The selected
task and live status appear at the top, and the bottom bar still carries the clock and timer
actions. Task search and **Start unassigned** are visible without opening a disclosure. Focus and
break offers, notices, and other running or paused timers remain separate from the saved timeline.
Activities & pins is an optional disclosure after the timeline; all-day events retain their own
section and editor.
Timer/plan/work recovery stays outside optional disclosures. Desktop retains its grouped
History & Plans, open activity/filter panels and inspector rail. Responsive panel order is actual
DOM order, using stable keyed siblings so launchers, filters and inspector-owned drafts survive
resize. Agenda's reordered panels alone opt into a stable dialog host within the Agenda body:
native dialogs open there and never move with their panel ancestors, preserving modality and
focus restoration. The shared dialog wrappers default to no host elsewhere; Calendar's grid,
ordinary dialog placement and behavior are unchanged. No API, write path, provider behavior or
app-wide navigation is changed.

Focused regression checks:

```bash
cd frontend/agenda
npm run check
node --test tests/agenda-day-planner.test.ts tests/local-day.test.ts tests/agenda-keyboard.test.ts tests/timer-display.test.ts
npm run build
cd ../..
```

For built-UI acceptance, start a **fresh empty** disposable daemon on **18401**, with
`TIMETRACE_DB_FILE=/tmp/timetrace-day-planner.<unique>/test.db` (an absolute `mktemp -d
/tmp/timetrace-day-planner.XXXXXX` directory), idle detection and native notifications disabled.
Build before starting the daemon. Keep that environment for the test process and launch via
`uv run python -P -c 'from timetrace.main import app; app()' daemon` if using Python safe-path mode.
Run `node --test tests/browser_react_agenda_day_planner.cjs` with external Playwright available
(`PW` may name its absolute module path; `CHROME` may name a browser executable). The runner seeds
synthetic API data and uses isolated browser contexts in America/New_York. It checks 390px mobile
and 1440px desktop, local week/Today navigation, classification/carry-ins, filters/selection,
existing editors, and zero writes during read-only interactions. It explicitly checks an empty
day with usable Plan/Record controls, real projected-versus-scheduled labels, native Tab/Shift+Tab
panel/disclosure traversal, and responsive identity/draft retention. Manual recording, planning,
saved-note, all-day, pins and help dialogs retain native modality across resize and restore focus
on cancellation. In both one-way resize directions, Record cancel focuses the visible launcher.
A separate Calendar check verifies the time grid and default no-host Plan/Record
dialog placement and cancel focus; Calendar is not redesigned. The runner also checks 320px dark
layout overflow. A real Pause with a dropped response proves pending and receipt recovery remain
visible without replaying the mutation.
`tests/browser_react_agenda_day_planner.js` also exposes the seed/probe functions for a browser bridge.
Physical iOS/Android, assistive technology and connected-provider testing are not claimed.

## Idle review, timer Entry note and discard (#92)

- Review each unresolved gap using the daemon's observed onset and return. Claim adds only the
  observed absence; Discard excludes it. Without observed return neither is available, and an
  uncertain legacy boundary cannot be claimed. The preview labels missing legacy timestamps as
  unavailable rather than inventing them. Confirmed **Discard timer** remains available even when
  the gap itself cannot be resolved. The timer stays paused after gap resolution; **Resume** uses
  the daemon's new action cutoff, not the recorded return time. A lost reply keeps the original
  resolution operation and payload for receipt checks or a same-operation retry.
- **Entry note** is scoped to the selected timer, not its task or plan. The shared editor keeps each
  timer's draft independent and saves against the captured revision and, when manually paused, the
  exact eligible segment. Save or **Discard my changes** before opening reviewed Stop. Discarding
  typing neither discards the timer nor changes its recorded intervals. A confirmed receipt
  settles only its own note save; typing added afterward is retained as a draft.
- **Discard timer** requires in-app confirmation for the selected revision and note draft. It may
  discard a frozen timer, but only its unsaved time/note, not existing history, plans or other
  timers. A lost discard reply offers a read-only receipt check, not a replay. Activity distinguishes
  a confirmed discard from a saved Stop and does not announce success while the result is unknown.
- **Start unassigned** uses the explicit Pause when idle choice and leaves Task to time text alone.
  The selected timer has its own idle preference. Changes do not resolve gaps, pause, or resume it.

## Adjust recorded time on a timer (#92)

- **Adjust time** pins the selected unfinished timer. Choose one actual interval for a dated start
  edit, or explicitly select the running, buffered and/or related saved intervals affected by a
  break. Related saved work is read by its recorded identity and revision, not inferred from task
  or time overlap. Resolve pending idle review first. The existing ±5 controls and consent remain separate.
- Enter complete local dates, the IANA zone and explicit UTC offsets (including the chosen offset
  for a repeated hour). **Preview changes** does not write. The signed review shows the cutoff,
  exact before/retained intervals, fragment identities and ownership effects. Only **Apply changes**
  sends the signed envelope to the shared writer; corrections do not rewrite schedules or resume paused timers.
- First-time initialization is explicit. A stale approval requires a fresh interval read and a
  new preview. **Close (keep draft)** parks that timer's form without retaining approval;
  changing the selected timer does not move the draft or erase Entry notes. Save or discard the
  target timer's conflicting Entry note draft before Apply. Unconfirmed Apply uses **Check saved
  operation** (read only) or **Retry same operation**; neither creates a new correction intent.
  Acknowledging a previous correction does not change the newly selected timer or reopen a dialog.

On a scratch daemon at **18205** with a private `react-design-review/slice-92-active-correction-*/daemon/scratch.db`,
run `probeReactActiveCorrection()` and `probeReactActiveCorrectionMixed('check'|'retry'|'layout')`
from `tests/browser_react_agenda_active_correction.js` in Orca. Use `probeReactActiveCorrectionInitialization()`
first on a fresh daemon store to exercise explicit preparation. These probes use public API fixtures and
real responses; only the named successful commit response is dropped to exercise recovery. Repeat
at 390px; this is width emulation, not a physical-device check.

## History & Plans (#92)

- The daily ledger includes rows that overlap the displayed day. Saved history is grouped by
  the row's **local start date**, task identity and classification, not by title alone. Each
  interval remains separately inspectable. Plans and projections stay outside those groups;
  carry-ins are labeled even when the group is collapsed.
- **History task title**, **Task tag**, and **Entry or plan note** use the current Agenda's
  literal matching rules. Filters affect the ledger and seed export, not Task to time,
  Day progress, or the selected inspector. Only **Task tag** is shared with priority activities:
  it matches **row** tags in the ledger and **task** tags in discovery.
- **Day progress** is the existing daemon-local start-day read, not a sum of overlapping or visible
  rows. Its read-only breakdown explains task credit, elapsed coverage, unassigned interval sums,
  and original/current plan fills. The shared read resolves each requested saved plan once in the
  same SQLite snapshot and uses one work measurement instant; scalar, grouped and plan-basis
  calculations stay independent and live projections keep their liveness checks.
- **Start again** sends only the task (or unassigned) through the existing timer controller. It
  does not reuse historical notes, tags, timestamps or a plan association. An existing unfinished
  timer keeps its state and link. **Task details** and the existing read-only correction-rating
  lineage link open the owning destinations without replacing the preview's drafts.
- **Export saved history** opens the same export workflow as current Agenda, initialized with the
  selected day and history filters. It reads bounded whole saved intervals by local **start day**,
  not the overlap ledger. Exact selection, legacy opt-in, Markdown/CSV, and immutable preview bytes
  retain their existing semantics. History filters are never encoded in a navigation URL. Hosted
  Agenda uses the browser's IANA zone for the same selected local days; SQLite retains its daemon
  zone and warns on a mismatch. See [hosted saved-history qualification](hosted-history-export-181.md).

For the ledger browser probe, use a scratch daemon on **18198** with a private, disposable
`react-design-review/<fixture>/daemon/scratch.db` and the same time zone as the browser. `probeReactAgendaLedger('2000-11-15')` from `tests/browser_react_agenda_ledger.js`
seeds the requested historical day and checks grouping, filters, authoritative progress, export,
Start again and rating lineage using the real API. Use a fresh date and disposable database for
repeated runs. Desktop and phone-width checks are not physical-device acceptance.

## Shared destinations, Focus and assignment (#92)

- The opt-in link and fallback carry the local `date`, exact inspected `entry`, and exact selected
  `timer` where available. Opening a timer link only selects an unfinished timer; it does not start,
  resume, or reassociate it. The current Agenda remains the default everywhere else.
- Calendar, Tasks, Statistics, Habits, Revision, Weekly review, Focus & goals and Preferences open
  their existing pages in separate tabs. Calendar and Revision open the Agenda day; Weekly review
  opens its containing week. Return to the original preview tab to keep its filters, draft and
  recovery state. Task details and correction-rating lineage retain their existing record links.
- Appearance and Light theme use the same browser preference storage as the current Agenda.
  Preferences opens the existing Browser editor at `/settings`; edits and their departure guard
  remain owned there. Changing appearance does not reload the preview or change timer state.
- The preview displays existing Focus periods and durable timer notices. Take break, Keep working
  and Resume work use the same timer writer and captured generation/revision. A lost result uses
  the timer operation's existing check or same-request retry. Configure goals and future defaults
  on Focus & goals; the selected timer link opens its exact Focus settings when still available.
- Saving time from an unassigned timer offers **Assign saved time**, one batch at a time. Select
  the saved entries by their local start and end times, then **Assign to task** or **Keep unassigned**.
  The existing/new task choice never changes the recorded times. **More options** contains the
  read-only refresh. **Check or retry assignment** appears only for an unconfirmed assignment.
  The assignment's separate journal checks the retained
  receipt and never repeats Stop. A confirmed assignment refreshes History without closing editors;
  its success message clears when a different batch opens.

For browser checks use port **18206**, an isolated `react-design-review/slice-92-shared-ui.*/daemon`
folder, and `tests/browser_react_agenda_shared_ui.js`. Start at `/agenda-preview?date=2000-11-15`
for `probeReactAgendaSharedLinks()`; `seedReactAgendaSharedEntry()` returns data for navigating to
its exact date, entry and timer before `probeReactAgendaSharedEntry(fixture)`. For Focus, call
`seedReactAgendaFocus()`, wait for the daemon's one-minute cutoff, then `probeReactAgendaFocus(fixture)`.
`probeReactAgendaAssignment(true)` drops the response after a real assignment, checks one receipt
read without a second write, and compares the saved endpoints and attribution with real FastAPI.
These checks write synthetic data only and do not substitute for physical device or AT verification.

## Reviewed Stop (#89)

- **Stop & record** on the selected running or paused timer opens the same reviewed Stop flow as the
  current Agenda. Preparing the review pauses only that timer at the daemon's cutoff; decision time
  does not count. Cancel or Escape leaves it paused and saves nothing. **Continue timing** is an
  explicit choice available only if the review paused a running timer. Resolve any idle gaps first.
- Review Stop is a bottom sheet on phones and a compact dialog on desktop. The exact actual
  intervals and optional details scroll separately from the save/cancel footer. The shared
  presenter keeps saved/matching work and server eligibility reasons visible in the review.
  **Save actual time** keeps the original association. Fit, split and **Record as scheduled** need an
  explicit same-task plan selection even if only one is eligible, then its exact approved preview.
  The daemon checks the review, plan revisions and consent again at commit; a stale rejection needs
  a new preview. See the [Stop contract](stop-calendar-backend-67.md#stop-implemented) for details.
- A preparation acknowledgement isn't a fresh timer status read; the review opens only once fresh
  status confirms the same review and selection. Neither preparation nor approval is replayed on
  a lost reply. Use **Check saved operation** (or the dialog's read-only check); reload may also
  recover the original receipt. A confirmed save refreshes History & Plans without replacing open
  plan/work drafts or changing any other timer.

For Orca, use port **18189** and a fresh absolute `react-design-review/slice-89-*/scratch.db` per
fixture set. In the built preview evaluate `tests/browser_react_agenda_stop.js` with
`probeReactStopCancel()`, `probeReactStopPolicy('fit'|'split'|'scheduled')`, `probeReactStopStale()`,
`probeReactStopOpening()` or `openReactStopLayout()`. For receipt recovery, evaluate
`beginReactStopLostAck()`, reload, then pass its returned fixture to `finishReactStopLostAck(fixture)`.
`beginReactStopLostAck('confirmed')` keeps the successful reply; `'check'` uses the dialog receipt
check without reload. Each probe uses the real daemon and synthetic data; only explicitly named
requests are delayed, failed or dropped at the browser transport boundary. Desktop and phone-width
checks are not physical-device acceptance.

## Timer and plan context (#92)

- **Start working** on an assigned scheduled session sends its exact saved or projected revision
  through the shared timer controller. A new timer gets an explicit link; a projected occurrence
  materializes only when that Start succeeds. The preview uses the acknowledged identity, not the
  former virtual ID. If that task already has an unfinished timer, the daemon selects it as-is,
  preserving its link (or no link), paused/frozen state and gaps. The timer controls report when
  the requested association was not applied, including after receipt recovery.
- The selected timer shows the current schedule of its exact linked plan, never a suggestion based
  on overlap. **Open linked plan** opens that entry and local date in the current Agenda in a new
  tab, leaving preview drafts in place. **Extend current schedule** opens the same preview, Apply
  and receipt flow as extending from the inspector; it does not resume or edit the timer or rewrite
  the original plan. Unavailable plan details do not offer a destination or allow extension.

For desktop and 390px verification, use a private, disposable
`react-design-review/slice-92-plan-context-*/daemon/scratch.db` on **18201**. Run
`probeReactAgendaPlanContext(true)`, `probeReactAgendaProjectionStart()` and
`probeReactAgendaUnlinkedPlanStart()` from `tests/browser_react_agenda_plan_context.js` in Orca.
The probes seed synthetic data through the API; only named responses are dropped after real
commits. These widths are not physical devices.

## Scheduled sessions (#90)

- **Plan session** creates a plan for the selected local day by default. The phone editor uses
  native date-and-time fields and opens **Choose a task** in a separate picker with suggestions
  and title search. Closing the picker keeps the plan draft. Assigning an existing task
  is optional; the bounded plan search includes completed tasks. Tags and plan notes are create-only.
  Scheduling time does not record work or start a timer.
- The plan inspector edits current endpoints, not the original plan. For a recurring occurrence,
  a move is always **This occurrence**; changing only the length offers **All future occurrences**
  as an explicit alternative. The typed scheduled-session API checks the saved or projected
  revision and materializes a projection only on an accepted write. Existing overrides other than
  the edited one are retained. Browser-local inputs preserve the exact UTC instant of an untouched
  endpoint, including ambiguous local times; changed inputs use the browser's local time zone.
- **Extend current schedule** requires preview and Apply. **Remove, delete or fit schedule**
  requires a fresh server-signed manifest and displays the whole explicitly linked recorded entries,
  including any portions outside the schedule. Same-task overlap is not ownership. Removing the
  schedule explicitly clears its links while keeping those entries; Delete everything removes the
  exact linked entries only; fitting changes only the current schedule. The app displays daemon
  block reasons. A projection can only skip the exact occurrence here; changing/ending recurrence
  rules remains in the existing task/calendar workflows. The preview never uses legacy deletion.
- Extension and removal save a tab-local operation identity before dispatch and can check a
  finalized receipt without resending the action, even after reload. Plan creation has no receipt.
  Both Agenda pages persist the same fixed intent (original endpoints and task, not notes or tags)
  before sending the create. A validated save response or definitive rejection clears that attempt
  when storage permits. An ambiguous response keeps new plan creation blocked across reload and
  same-tab switches in either direction. A document with a live create request cannot verify or
  clear that attempt, even if the original editor was closed or replaced. If the hold cannot be
  stored, no plan is sent. Other actions remain available.
- Use **Check scheduled day (read only)** in either view (in **Plan session** in React). The
  current Agenda can verify without a built preview. Exact original times and task show possible
  matches, not proof of which write saved them; no visible match is not proof of failure.
  Only an explicit **Close and allow a new plan, not a retry** after the read lifts the hold.
  After a rejected or uncertain edit, review the latest saved state; display refresh never replays
  writes. This is a same-origin, same-tab browser safeguard, not an atomic commit record or
  cross-tab, cross-device, or offline reconciliation.

The preview's scheduled-session dialogs start on their heading. **Shift+Tab** from the heading
wraps to the last enabled control; **Tab** from the last control wraps to the first. The native
order within the form (including date/time segments) is unchanged; backward navigation from the
first control can reach the heading. When a pending request disables every control, focus stays on
the heading and Escape cannot dismiss the pending action. On close, the dialog restores its opener
when available. Activating a focused **Retry tasks** returns focus to **Find a task** before Retry
is replaced; the search result does not move focus. The current Agenda and other dialog families
are unchanged.

`tests/browser_react_agenda_plan_focus.cjs` exercises these boundaries with native Chromium keys,
including task search Retry, draft discard, lost-response recovery, and the Edit/Extend/Removal
owners. Use a fresh synthetic daemon on loopback **18215** with `TIMETRACE_DB_FILE` set before
startup to the absolute `react-design-review/issue-93-18215.<unique>/daemon/scratch.db` path.
Build the preview first, then run `node --test tests/browser_react_agenda_plan_focus.cjs` with the
same DB path in the environment
and an external Playwright installation (`PW` can name its absolute package path, `CHROME` an
explicit Chromium executable). This desktop/390/320px probe is not a physical-device or AT check.

The browser probe in `tests/browser_react_agenda_plans.js` uses the real preview and daemon on a
scratch port **18190**, and seeds synthetic fixtures through public API calls. It fakes only response
loss where explicitly named. For example, start on the preview and run:

```bash
orca eval --page <page-id> --expression "$(< tests/browser_react_agenda_plans.js); probeReactAgendaPlanEdit()" --json
```

Other functions in that probe cover taskless creation, associated creation with a lost response,
previewed extension and receipt recovery, the three removal choices, stale edits and manifests, and a
single projection skip. `beginReactAgendaLostRemoval()` and `recoverReactAgendaLostRemoval()` run on
opposite sides of a reload. `probeReactAgendaBusyPlan()` needs the dense seed above: it holds a real
save response and fails the post-save display read to check pending state and read-only Retry. Use the existing Agenda for workflows not available in the preview. Busy mutation
timing, broader accessibility, physical device validation, fallback at cutover, offline support,
hosting and production rollout are not proven by this slice.

For the same-tab fallback regression, use the scratch daemon on **18211** with an absolute database
under a private `react-design-review/slice-92-inverse-18211/daemon/` directory. In Orca (desktop and
390px), load `tests/browser_react_agenda_plan_fallback.js` and call
`beginPlanFallback('view'|'preview', true|false)` on a fresh fixture date. Reload the source, switch
to the other route in the same tab, and use `inspectPlanFallback(surface, fixture, true, false)`
in both. Reload before repeating on the destination with the last argument `true` to clear;
`planFallbackAvailable(source, fixture)` checks the original view afterward without writing.
The committed variant drops an actual FastAPI response; the uncommitted variant never transmits
the POST. The same probe provides `planFallbackLegacyErrors()` (real rejection and ACK) and
`planFallbackStorageFailure(surface)`. To exercise a known live request, use port **18213** and
`react-design-review/slice-92-pending-18213/daemon/scratch.db` with `beginPendingPlanFallback(surface)`
on a fresh elapsed fixture day. It tries repeat submit, the launcher, and page restoration while
holding the original request, then transmits that request and drops its real ACK. The remaining
cross-route steps use the same fixture and read-only checks. Physical devices and cutover are not
covered by these probes.

For the combined editor regression, use port **18194** with a fresh disposable DB at
`react-design-review/merge-editors-*/daemon/demo.db`. In the Orca preview, evaluate
`beginReactAgendaEditorMerge('<elapsed local day>')` from `tests/browser_react_agenda_editors.js`.
Reload the tab, then evaluate `finishReactAgendaEditorMerge(<returned fixture>)` from the same file.
Use a fresh tab and fixture for each viewport. The probe uses real recording and extension commits,
drops their responses, checks the independent receipts without replay after reload, and verifies that
an open recorded-work note draft survives the plan recovery's ledger refresh.
