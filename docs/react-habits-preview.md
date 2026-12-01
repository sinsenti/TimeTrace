# Habits preview (#116)

Open `/habits-preview` after [building the optional web bundle](react-web-preview.md).
`/habits-view` remains the default and uses the same database. The built preview and unbuilt
message both link back to it. Current Habits has no date/tab deep-link contract; the preview
keeps each card's selection in the originating tab and sends the last chosen day to date-aware
preview destinations. As on the current page, a fresh Habits load starts with a window ending
today. Refreshing after a mutation does not reset card selection or unrelated drafts.

| Current workflow | Preview parity |
| --- | --- |
| Habit cards, browse prior/next week, select a day, return to Today | Independent rolling seven local dates per habit; date changes do not write. On phones, a compact roster opens those controls in the selected habit's log sheet. |
| Log/correct a checkmark | Stage Done, Failed or Skipped; Save (or Ctrl+Enter) writes exactly the selected habit/date. Cancel or Escape drops only that date's edit. |
| Log/correct a numeric amount | Direct finite amount; negative input visibly clamps to zero. Stored amount and server-returned status remain distinct from draft input. Zero is a stored Pending record, not a clear. |
| Clear selected day | Separate confirmation, focused Cancel, exact date erase; other dates/definitions stay intact. |
| Older dates | Use the current list's 365-day lower bound and conservative 363-day browser margin. An absent older date is unknown; an exact older write receipt is visible on the card for this visit, not inserted into chart history. |
| Create, edit, delete definitions | Existing name, type, numeric target/unit, schedule, reminder text and color. Opening does not write. Retain custom schedules and untouched imported reminder/color values. Confirm before deleting the habit and its history. |
| Reminders & Schedule | Show stored frequency/time, with the current display fallback when missing; Edit opens the same definition form. No new notification delivery. |
| Charts & Inspector | Select all, deselect all or choose individual habits; edit from the completeness report. Same loaded logs drive recorded-log compliance, the three-outcome share and the latest 30 distinct logged dates. Daily progress shows spaced bars with a count scale and date labels; Daily counts lists exact dates and values. One numeric selection reads the existing goal/history endpoint and displays the same logged series and step target. On phones, each completeness card emphasizes compliance above the labeled counts, with Edit beside the habit name. Text values are available alongside visuals; charts do not recalculate old log outcomes. |
| Empty, pending, rejection and readback | Empty is distinct from a failed read. Acknowledged writes update the captured card/definition before list refresh; a failed refresh can be retried without replaying the write. Rejected/uncertain writes retain drafts and ask to check the record before an explicit retry. |

Current Habits includes the shared legacy timer and Assistant surface; those are not habit
operations. Use Agenda/Focus or “Back to current Habits” for them. This page does not mount a
second timer controller. No new streak, scheduling, notifications, note editing, multiple-log,
or history-window behavior is introduced. The chart summary's denominator includes all loaded
records (including Pending and In progress), not expected calendar days.

## Phone log roster (#134)

The desktop layout keeps the seven-day strip and groups the result and log actions on one line
when there is room. At 600px and below, the Log view is a compact roster: each row names the habit,
its selected local date, saved result/amount (including zero), frequency/target and unsaved state.
**Log / correct** opens only that habit's controls in a focused phone sheet. The sheet retains the
same independent rolling week and per-date draft owner; opening, browsing and staging never save.
The selected date receives initial focus, the native modal makes background controls inert, and
dismissal restores the roster launcher (Tab can still reach browser chrome). All seven dates and
existing Edit, Save and confirmed Clear actions remain available. History coverage and read failures remain available too.

**Close** retains unsaved entries for reopening or switching habits/views. **Cancel** or Escape
discards only the selected date's edit and closes the phone sheet; other date/habit drafts remain.
While that date's Save is pending, Close/Escape can hide the sheet without discarding the submitted
entry; its captured acknowledgement still updates the same habit/date. Saving remains explicit
(Save or Ctrl+Enter), and a refresh retry never replays it. Changing to desktop while the sheet is
open returns the same selection/drafts to the inline card and focuses its selected date. Reminders,
Progress, definition editing, stored outcome semantics and chart history windows are unchanged.

## Checks

- `tests/browser_react_habits_134.cjs`: built public `/habits-preview` UI, with all API reads/writes
  faked in-browser and a static-only server on reserved loopback port 18407. Build first, then run
  `PW=/absolute/path/to/playwright CHROME=/path/to/chrome node --test tests/browser_react_habits_134.cjs`.
  No daemon, database, providers, native integrations or idle observation are used. Covers 320/390/600px
  light/dark roster/sheet open, Cancel/Escape/background inertness/focus restoration; independent date windows
  and drafts; exact boolean saves/clear; numeric zero, clamp, Ctrl+Enter, rejected/held saves and
  read-only refresh retry; old-date unknown/receipt isolation; existing metrics/goal-zero/reminders/edit;
  and 1440px inline saves/breakpoint handoff. This does not certify physical touch, screen readers,
  other engines, backend persistence or reminder delivery. The initial test run had one test-driver
  timeout attempting a pointer click on an aria-disabled pending Save; the final probe dispatches
  that duplicate attempt explicitly to exercise the existing write guard. An added reverse-Tab
  assertion initially failed in six width/theme cases (and one diagnostic case) because native
  Chromium dialogs can focus browser chrome (`activeElement` is BODY). The probe now checks the
  native modal boundary and that underlying roster controls cannot take focus, rather than
  requiring a custom focus loop that blocks browser chrome.
- `tests/test_react_habits_preview.py`: public FastAPI routes and exact mutation receipts, saved
  definitions, old-date list omissions versus stats, and isolated erase/delete effects.
- `tests/browser_react_habits_116.js`: historical pre-roster manual Orca probe (its narrow card
  selectors are superseded by the #134 probe), against a loopback scratch daemon on
  port 18236, using only synthetic data. See the fixture and sequence at the top of the file.
  It holds one write and deliberately substitutes individual 503 responses at the browser fetch
  boundary. Other writes and data readbacks hit the daemon. The `layout` mode checks the week and
  footer reflow, focus retention and date navigation at 1440px and 390px without writes. Width/pointer emulation and DOM
  workflows are not evidence for a physical phone, other engines or assistive technology.
