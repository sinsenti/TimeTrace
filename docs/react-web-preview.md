# React web preview

The [React web UI](https://github.com/sinsenti/TimeTrace/issues/109) uses one FastAPI daemon,
one database and one timer authority. It is the default, with Calendar at `/calendar-preview`
and Agenda at `/agenda-preview`. Old URLs such as `/dashboard` and `/agenda-view` redirect to
React with their query context. The internal `-preview` suffix and asset directory names did
not change at cutover. The TimeTrace navigation uses the current tab. Contextual evidence links
may still open a separate tab so the editor you're working in stays open.

Build the frontend before running the web UI. Without the bundle, React routes return a build
instruction page. See [React setup and compatibility URLs](react-ui-cutover.md) for what was
retained when the legacy UI was removed. Side-by-side comparisons below are historical evidence.

## Adding a page

Use the existing [build and generated API workflow](react-agenda-preview.md#build-and-run-locally)
in `frontend/agenda/`. The folder and `/static/react-agenda/` asset path retain their existing names.
Add an explicit route in `interfaces/api/routers/web.py` using `serve_preview`; don't add a wildcard
that captures daemon resources. Register the path and label in `frontend/agenda/src/preview-routes.ts`,
and add the page's lazy entry to `src/main.tsx`. These files are routing, not owners of page workflows.
Use `PreviewNavigation`; preserve deep-link parameters if adding a compatibility redirect. Use
`previewLinks` for standard destinations with page-specific context overrides when needed.

The generated same-origin client is in `src/reads.ts`; build on root-daemon response types, not a
parallel browser model of domain rules. For bounded reads see `src/use-read.ts` and Calendar's
keyed range boundary; keep state owned by the route or the captured request. Timer controls must
reuse the [Agenda timer workspace and operation recovery](react-agenda-preview.md#timer-write-boundary),
not create a new writer or use navigation to start, resume or replay an operation.

### Shared Timers and page frame ([#167](https://github.com/sinsenti/TimeTrace/issues/167))

`PreviewNavigation` is the shared placement for Calendar's **Timers** disclosure on the main
destinations. It excludes Agenda, which retains its inline workspace and phone dock, and only mounts
timers in hosted shells advertising timer controls. Each document has one existing
`TimerWorkspaceProvider`; navigation keeps the selected timer ID and pending operation in the same
tab, then refreshes authoritative state. The disclosure starts collapsed unless a timer needs review
or the page requests it. Its full-width native summary owns the label inset, independent of the
page frame, and shows a count only from a fresh nonempty timer read. Start, Pause/Resume, reviewed
Stop, idle review and receipt recovery use the same workflow. Local optional assignment of saved
work stays inside **Timers**; unconfirmed assignment adds **Assignment needs review** to the label
without forcing it open.

Calendar passes its plan hold, refresh callback and contextual open request to the disclosure from
its own editor. Other destinations use the shared plan safety hold and read-only recovery. Focus &
goals keeps its settings, notices and shortcuts, including exact timer-scoped selection. Hosted
capability exclusions still apply; the shared navigation is not an entitlement to Assistant, Google,
raw SQL, or OS-only features.

On hosted Agenda and Focus & goals, passive Focus notices make only the authoritative
`GET /timer-notifications` at visible startup and on the existing three-second visible poll.
That read still runs the hosted evaluator. The independent timer poll and Focus editor's capability
and defaults reads are unchanged. Hosted in-app cards don't claim desktop/browser delivery;
unmarked SQLite/daemon pages keep their existing notice and delivery path. See
`tests/test_hosted_focus_polling_194_browser.py` for built-browser request counts, visibility,
and dismissal recovery on disposable databases.

Use `preview-page-frame` on a top-level content surface to share its responsive horizontal edges,
including left/right safe areas. The [#170 comparison](https://github.com/sinsenti/TimeTrace/issues/170)
uses `preview-centered-content` on a reading or form surface and `--tt-reading-cap` on its shared
parent (the page frame or `#root`). The page title and Timers follow that content's edges without
centering the labels. The global app bar stays full-width with its existing gutters on every page.
Statistics keeps its wider chart canvas. Agenda, Calendar and Tasks keep their existing workspace
layouts; embedded editors do not opt in.

`tests/test_shared_timers_page_gutters_browser.py` checks the ten built pages at 360, 390, 768 and
1920 pixels, using fresh synthetic SQLite and PostgreSQL. Build React and run the test with
`TIMETRACE_TASK_BROWSER=1` and the [disposable hosted test setup](research/hosted-workspace-parity.md#reproduce-the-disposable-qualification).

## Mobile navigation

At widths up to 44rem, the compact shared header keeps **Assistant** and **Notifications**.
**Agenda**, **Calendar**, **Tasks**, and **More** form the fixed bottom bar. Appearance is still
available through **More → Preferences → Browser preferences**; the desktop header keeps its
shortcuts. More opens a modal list of the remaining destinations; on close focus goes back to More,
or to desktop navigation if the viewport widened. Task details highlights the Tasks section. All
links use the existing destination URLs, date context, and departure guards. The Agenda timer bar
sits above navigation using the same safe-area clearance. Calendar's views and desktop navigation
are unchanged.

Agenda emphasizes **Plan session** beside the day heading without changing its week strip, timer
bar, or planning editor. Tasks puts **Create task** ahead of its View, Search, and Filter controls
and keeps status configuration and clear-completed actions under **Manage tasks** on phones. These
actions remain directly available on desktop.

At that same phone breakpoint, **Task to time** keeps its selected/no-selection status, **Include
completed** and each task’s **Start** action without showing keyboard and ranking paragraphs.
The search retains a short accessible description. On wider layouts it still shows the keyboard
and ranking help. A close match still needs an explicit choice; typing alone never starts a timer.
See [the #166 mobile audit](mobile-touch-audit-166.md) for reproduction and coverage limits.

`tests/browser_react_mobile_navigation.cjs` exercises the built UI on an isolated loopback daemon at
port 18410 with a fresh `/tmp/timetrace-mobile-tabs.XXXXXX/test.db`. It checks every destination,
320px and 390px bar/dock clearance, compact header and Tasks controls, resize and Escape focus,
Calendar grid access, and cancellation of a dirty Preferences departure. Supply `PW` and `CHROME`
for external Playwright/Chromium installs.

## Shared Notifications ([#95](https://github.com/sinsenti/TimeTrace/issues/95))

**Notifications** is available on every React page, even with Google Calendar disconnected. The
header count includes current timer notices plus the existing Google Calendar action count. The
count changes without opening the dialog or sending an extra desktop or browser alert.
The header button matches the Assistant control. Notifications uses a compact laptop panel or a
phone bottom sheet, with a header close button that stays in place while long lists scroll.

- Two-hour timer warnings, completed focus periods, and completed breaks use the existing timer
  alerts. **Dismiss notice** acknowledges the alert without changing the timer.
- Each unresolved timer inactivity gap has its own notice. **Review gap** opens the existing
  decision controls for that gap. Opening the review does not clear the notice; saving the
  decision does. A gap with no observed return cannot be resolved yet.
- **Save not confirmed** means a recoverable timer operation is still unconfirmed in this browser
  tab. **Check saved operation** reads its status without sending the write again. A confirmed
  result clears the notice. Ordinary successful saves and non-timer editors do not add notices.
  The timer operation journal remains scoped to the current tab.
- The Google Calendar section and its existing review and dismissal behavior remain unchanged.

## Calendar read slice ([#110](https://github.com/sinsenti/TimeTrace/issues/110))

- URL context is `date` (browser local calendar date), `view` (`timeGridDay`, `timeGridThreeDay`,
  `timeGridWeek`, `dayGridMonth`), `tag` **or** `task` (including `__none__`), and optional exact
  `entry` (UUID or `virt:` occurrence ID). Current `/dashboard` understands date, view, filter and a
  read-only inspector for an exact visible entry. In React, entry details open in a dialog; Escape
  or **Close details** dismisses it. Enter also dismisses it from the heading; focused links and
  buttons keep their normal Enter action. Inspector links open the exact entry on its
  local start day in the other preview when that entry belongs to the destination's day cohort.
  For an imported zero-duration entry exactly at local midnight, Calendar offers an Agenda **day**
  link, not a broken exact link: Agenda uses overlap, and the legacy exact GET lacks a typed kind.
  The Agenda plan inspector also offers a labeled current Calendar link with the same day and task
  filter. Browser settings supply starting/remembered view, week start, slot/default duration and
  current-hour scrolling. Scrolling does not replace the selected date.
  Back/Forward restores the preview URL context.
- Day is one local date. Like current Calendar, 3 Day shows the chosen date and the next two dates,
  stepping one day at a time. Week uses the
  configured week start, and Month shows the six-week grid including adjacent dates. The desktop
  grid is the default on phones and desktop. The phone toolbar shows the current date or range
  between **Previous** and **Next**, with **Calendar options** on the right. Tap the date to open
  the date picker or jump to **Today**. The phone Day grid does not repeat the toolbar’s date.
  Phone Month shows up to two compact event labels
  per date; **+N** opens the day's full event list.
  The options sheet holds the view switch, scheduling and recording actions, filters, layout switch,
  and export. **Show as list** switches to the equivalent list layout; **Show calendar grid**
  switches back. Desktop shows the Planning rail beside the grid and expanded Totals on the right
  at wide widths. The desktop Totals card leads with the range total, then tag and task
  filters. **How totals are counted** expands the full accounting note. Drag either divider or
  focus it and use the arrow keys. The browser remembers widths, disclosure visibility and planning filters. Use **More → Export Markdown**
  to export. A scoped planning deep link opens the rail; the Browser Tasks sidebar preference
  controls other visits. Planning cards show due/target dates and attachments, and **Customize tabs**
  sets the status tabs to show and their order. The grid uses the Browser preference for hour height. Planning
  cards use the current task palette, and the grid uses the same hue for an exact task known to
  the planning read; unknown/taskless entries keep their kind styling instead of guessing a hue.
  Dense overlapping entries remain reachable via the grid overflow or the list disclosures.
  Drag a fresh task by its title or the open space on its card to schedule it at that time.
  A local drop that has not elapsed saves without a dialog; an elapsed slot opens a recording
  draft. If Google Plans is enabled or its status is unknown, the slot is shown for review
  before saving. **Schedule** opens the manual slot form and remains available in the
  month, keyboard and touch/list flows. Click an empty time slot or drag across slots in a timed
  grid to prefill a draft. An elapsed range opens **Record actual work**; other ranges open **Plan
  session**. Either draft can create and attach a task without saving any time. Use the toolbar
  buttons to enter times without the grid. Calendar's **Save work** requests a signed preview
  before saving; a clean local draft needs no second click. The task is shown above the interval,
  with Save and Discard together below it. Existing work, an explicit plan
  attachment, and Google publication still require review in the same dialog.
  Drag a scheduled block onto a task in **Planning tasks** to unschedule it. The rail
  highlights and a plain, unchanged local session is removed after an exact preview,
  without opening a dialog. Linked work, recurring occurrences, Google effects, or other
  dependencies still open the removal review; Cancel restores the block. The task is never
  deleted. If the write is unconfirmed, check the receipt instead of dropping again.
  In dated time grids, drag a session's bottom edge to change its end. Resizing an ordinary local
  schedule saves directly; recurring or legacy edits still show the applicable scope and review.
  Moving the whole block opens the edit dialog. The grid shows saved times until the daemon
  acknowledges the change. **Save extension** saves once and closes the Calendar extension editor.
  Entry details put **Edit time** beside the current range and open a two-row Start/End editor.
  Saved local plans show the editable task name and session description immediately. The task
  field searches existing tasks and shows the selected task’s estimate, tags and priority.
  **Save details** saves the changed fields together. Reassignment is restricted to non-series
  plans without linked work or unfinished timers. **Open task** beside the Task label opens
  the saved assignment in a new tab. The original plan, tags, and less-used actions live under
  **More details and actions**. Recorded work and live timers are
  not draggable. In Month, moving a timed entry preserves its local clock time; an empty day
  or task drop starts from a 09:00 draft, and a multi-day selection keeps the selected day boundaries.
  The inspector remains the non-drag alternative. Imported Google events are read-only, and
  Google-backed or published plans use Google-aware edit controls. Drag a native scheduled
  session onto Planning tasks to preview removal of the schedule only, never recorded work.
  The preview includes any Google removal effect and requires confirmation.
  **Today** re-centers the timed grid.
- If Vim shortcuts are enabled in Browser Preferences, focus the grid (not a form control) for
  **h/j/k/l** cursor movement, **v** visual select, **i/s/Enter** draft, **o/O** adjacent draft,
  **e/c** edit, **x** removal review, **a** task, **t** today, **d/w/m** view, **gt/gT** navigation.
  Calendar scheduling and recording forms separate calendar dates from 24-hour time fields.
  Type `HH:mm` (or `HH:mm:ss` for exact seconds), or use **Pick time** for quarter-hour choices.
  Calendar plan and edit forms also support collapsed **Time adjustments**, tag suggestions and **Ctrl+Enter**.
  Calendar plan dialogs and new unassigned recording drafts focus task search immediately;
  suggestions don't assign a task until selected. For Calendar recordings, Ctrl+Enter acts like
  **Save work**: it requests a signed preview and saves a clean local draft. Overlaps and explicit
  plan links still require review; Google publishing requires a separate action. Selecting an
  existing task fills its default tags only while the tag field is blank.
- One typed `GET /agenda` per range/retry uses local midnight boundaries converted to UTC with
  `legacy_cohort=start&include_task_titles=true`. As in current Calendar, plans and live
  projections overlap the range while recorded and uncertain legacy rows are selected by start.
  This differs intentionally from Agenda's overlap read and is not a totals or reporting cohort.
  Filtering uses exact entry tags (including the `#general` default) or task IDs from that bounded
  snapshot. The inspector presents full saved intervals, not screen-clipped fragments. Calendar totals
  separately use the same bounded `/sessions` compatibility rows as current Calendar, with the full
  start-in-range durations and overlapping tag breakdowns. Typed schedule rows and unsaved timer
  time never substitute for those rows. The actionable totals filter the schedule, not the total.
- `src/calendar/context.ts` owns navigation and the bounded window; `data.ts` owns the read adapter;
  `schedule.tsx` owns the grid/list display; `page.tsx` owns filters and the inspector. See the
  [Calendar write workflow inventory](react-calendar-writes.md) for editing and recurrence scopes.
  Calendar refreshes its saved range after timer/work acknowledgements and on window focus.
  Unfinished placement never bridges gaps, uncertain history is never labeled recorded work, and a
  projection's original plan is provisional.

### Verification recipe

Build the preview and start the real root FastAPI app at `127.0.0.1:18221` with an absolute,
private scratch `TIMETRACE_DB_FILE` set before imports. Seed through the API. Use a day with a
moved persisted plan, a separately recorded interval, an uncertain legacy row, a cross-midnight
plan and a cross-midnight record that started before the day; also seed a future projection and a
busy day with many overlapping entries. Inspect original/current endpoints and compare the same
filtered date via the explicit current Calendar fallback. Follow the Agenda link and check the
entry identity. Repeat with 390px Orca mobile emulation and exercise the collapsed busy list.

`tests/browser_react_calendar_110.js` is a manual Orca `eval` probe, not a generic fixture loader.
Its fixed fixture uses browser zone `Europe/Warsaw`, historical normal day `2026-10-25`, one
additional plan on `2026-10-26`, a midnight zero-duration Markdown import and separate plan on
`2026-10-27`, 110 plans and 110 recorded intervals on `2026-10-28`, and empty day `2026-10-29`.
Seed an entry confined to `2026-10-24` to check exclusion from the anchor-first three-day view.
The probe specifies the fixture's exact labels, tags and IDs.
It deliberately holds one real range response and substitutes one failing HTTP response at the
browser fetch boundary. Physical devices, other engines, screen reader and release validation
are separate from width emulation and the scoped tests. For shell and layout parity regressions,
`tests/browser_react_visual_parity_122.js` checks the desktop grid and 390px list in Orca against an
isolated `18249` daemon and a visible task-linked saved plan. It checks the planning defaults and
matching card/event paint, and opens and cancels the inspector/export without mutating the fixture.

## Editing Statistics and exporting Calendar Markdown ([#115](https://github.com/sinsenti/TimeTrace/issues/115))

- `/stats-preview` manages persisted dashboards and widgets: name, add, edit, ordered move buttons,
  remove, and reset the seeded Overview. Dashboard order has no controls in current Statistics;
  the preview does not expose the API's internal dashboard position field. Reset/removal confirm the
  affected board or widget. Move earlier/later is the keyboard and touch alternative to legacy drag.
- Structured editing uses live query capabilities, the existing performed-time preset, exact filter
  inputs, widget-local date ranges/baselines, and recorded-work plan options. Legacy-inclusive stored
  session metrics include uncertain history (including in-scope future legacy rows), not typed plans
  or live timers, and are labeled separately from explicit recorded-work metrics. Query preview reads the
  daemon with the displayed timezone/week start; no recomputation or client-side sandbox. SQL mode and
  schema reference appear only when the daemon advertises SQL enabled. A disabled or unreadable saved
  SQL definition is retained rather than replaced. Supported saved Overview charts open their exact
  day/tag/estimate group in React. The inspection states the shipped detail cohort and retains the
  labeled exact-group current Statistics fallback. Missing or removed groups are not retargeted.
- A mutation is captured against its original dashboard; selection changes do not retarget a draft.
  Confirmed responses update the owning view. A rejected draft stays editable; an unacknowledged write
  holds further changes until a read-only refresh succeeds. Check saved state before starting another
  change; no blind replay or exactly-once guarantee. Dirty Cancel/Escape offers Keep editing or Discard.
- **Calendar** owns the existing six-mode Markdown briefing (`sessions`, `tasks_short`, `tasks_full`,
  `habits`, `all`, `all_date_range`). The range is inclusive UTC **session start** dates, independent of
  Calendar date/view/filter; either bound may be blank, and task/habit definitions remain unfiltered.
  Preview uses the same endpoint as `/dashboard`; Copy and Download use only the current successful
  response, with unchanged `timetrace_export_<mode>.md` filenames and raw download bytes. Generated-at
  metadata naturally varies across requests. Statistics has no dashboard export. Agenda's separate
  history export and the CLI Markdown import/export are unchanged.

The manual probes `tests/browser_react_reports_115.js` and `tests/browser_react_markdown_115.js` target a
synthetic loopback daemon on port 18244 (see [isolated development](development.md#isolated-development)).
The report probe needs the opt-in SQL flag, one task-linked session on 2026-11-24 lasting 60 minutes,
and one on 2026-11-22 lasting 30 minutes. Run report probes serially on the same fixture because they
reset Overview. The export probe uses those plus UTC boundary sessions and
unfiltered task/habit definitions with the exact synthetic labels in the probe. Run export on both
`/calendar-preview` and `/dashboard`. Boundary interception is limited to labeled failures and
capture of generated bytes; browser emulation is not physical-device or assistive-technology evidence.

## Midnight control contrast ([#122](https://github.com/sinsenti/TimeTrace/issues/122))

Statistics primary actions and the selected Revision tab use the current Midnight violet fill;
Habit card Save keeps its current green fill. These roles don't replace the shared accent.
Build the preview and run `node --test tests/browser_react_midnight_roles_122.cjs` with
Playwright/Chromium available (`PW` and `CHROME` can point to local installs). Use a disposable
daemon on `127.0.0.1:18260` with
`TIMETRACE_DB_FILE` set before startup to an absolute `visual-parity/final-contrast-18260.*/demo.sqlite`
path. Seed exactly one checkbox habit and one numeric habit; the daemon supplies Overview. The
probe blocks writes, checks both emulated widths, and checks that Refined light and Nord dark keep
their existing fills.
