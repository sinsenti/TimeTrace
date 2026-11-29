# Habits preview (#116)

Open `/habits-preview` after [building the optional web bundle](react-web-preview.md).
`/habits-view` remains the default and uses the same database. The built preview and unbuilt
message both link back to it. Current Habits has no date/tab deep-link contract; the preview
keeps each card's selection in the originating tab and sends the last chosen day to date-aware
preview destinations. As on the current page, a fresh Habits load starts with a window ending
today. Refreshing after a mutation does not reset card selection or unrelated drafts.

| Current workflow | Preview parity |
| --- | --- |
| Habit cards, browse prior/next week, select a day, return to Today | Independent rolling seven local dates per habit; date changes do not write. Same buttons on narrow widths. |
| Log/correct a checkmark | Stage Done, Failed or Skipped; Save (or Ctrl+Enter) writes exactly the selected habit/date. Cancel or Escape drops only that date's edit. |
| Log/correct a numeric amount | Direct finite amount; negative input visibly clamps to zero. Stored amount and server-returned status remain distinct from draft input. Zero is a stored Pending record, not a clear. |
| Clear selected day | Separate confirmation, focused Cancel, exact date erase; other dates/definitions stay intact. |
| Older dates | Use the current list's 365-day lower bound and conservative 363-day browser margin. An absent older date is unknown; an exact older write receipt is visible on the card for this visit, not inserted into chart history. |
| Create, edit, delete definitions | Existing name, type, numeric target/unit, schedule, reminder text and color. Opening does not write. Retain custom schedules and untouched imported reminder/color values. Confirm before deleting the habit and its history. |
| Reminders & Schedule | Show stored frequency/time, with the current display fallback when missing; Edit opens the same definition form. No new notification delivery. |
| Charts & Inspector | Select all, deselect all or choose individual habits; edit from the completeness report. Same loaded logs drive recorded-log compliance, the three-outcome share and the latest 30 distinct logged dates. One numeric selection reads the existing goal/history endpoint and displays the same logged series and step target. Text values are available alongside visuals; charts do not recalculate old log outcomes. |
| Empty, pending, rejection and readback | Empty is distinct from a failed read. Acknowledged writes update the captured card/definition before list refresh; a failed refresh can be retried without replaying the write. Rejected/uncertain writes retain drafts and ask to check the record before an explicit retry. |

Current Habits includes the shared legacy timer and Assistant surface; those are not habit
operations. Use Agenda/Focus or “Back to current Habits” for them. This page does not mount a
second timer controller. No new streak, scheduling, notifications, note editing, multiple-log,
or history-window behavior is introduced. The chart summary's denominator includes all loaded
records (including Pending and In progress), not expected calendar days.

The compact desktop layout keeps the seven-day strip and groups the result and log actions on
one line when there is room. At narrow widths the week wraps and the footer stacks without hiding
any date or action. History coverage and failed reads stay beside the card controls.

## Checks

- `tests/test_react_habits_preview.py`: public FastAPI routes and exact mutation receipts, saved
  definitions, old-date list omissions versus stats, and isolated erase/delete effects.
- `tests/browser_react_habits_116.js`: manual Orca probe against a loopback scratch daemon on
  port 18236, using only synthetic data. See the fixture and sequence at the top of the file.
  It holds one write and deliberately substitutes individual 503 responses at the browser fetch
  boundary. Other writes and data readbacks hit the daemon. The `layout` mode checks the week and
  footer reflow, focus retention and date navigation at 1440px and 390px without writes. Width/pointer emulation and DOM
  workflows are not evidence for a physical phone, other engines or assistive technology.
