# Local all-day events

Use **Add all-day event** in React Calendar or Agenda. Choose a start and last day (the
last day is included), or leave both dates the same for a one-day event. TimeTrace events are
editable locally and do not require Google. Imported events stay read-only and show their source.
Neither type blocks availability or contributes to work, task totals, or goals.

Repeats may be daily, weekly, monthly by date, or yearly by month and date. **Ends on** includes
an occurrence starting on that date; a multi-day occurrence can continue past it. **Ends after**
counts valid slots, even if subsequently moved or skipped. A monthly repeat on the 31st has no
April occurrence, and February 29 repeats only in leap years.

**This event** changes one occurrence. **This and following events** uses the original position of
the selected occurrence, even if it was moved. **All events** includes past occurrences. Changing a
series leaves one-time field edits in place when the slot has a replacement. Unmatched moved events
keep their chosen dates; an unmatched skip does not cancel an unrelated new occurrence. An explicit
series deletion removes moved occurrences in its selected scope. Review the preview before saving
a shorter repeat or turning repeat off.

The local date-only model is independent of task recurrence and Google sync. Calendar and Agenda
read the same half-open date range API; local writes do not use scheduled-session or timer routes.
See [#131](https://github.com/sinsenti/TimeTrace/issues/131) for matching rules and examples.

## Verification

The public daemon tests cover recurrence, exception matching, shortening previews, fresh and
copied database upgrades, and persistence across daemon restarts. The fake Google test checks
source isolation. The [browser probe](../tests/browser_react_local_all_day_131.js) drives the
real Calendar and Agenda at port 8313 against a scratch database. It covers the March daylight
saving transition in Los Angeles and checks the same dates in Pacific/Kiritimati, then verifies
reload, one-occurrence edits, skips, a repeat split, and canceling a shortening preview.
