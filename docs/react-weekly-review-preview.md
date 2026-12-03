# Weekly Review preview (#118)

The opt-in [local hosted qualification (#153)](research/hosted-weekly-export-153.md) reuses this
reader on PostgreSQL. Hosted uses saved workspace reporting Preferences, existing Day/task review
editors, and Calendar's existing Markdown export; saved-work batch assignment and Agenda history
export are not enabled there. The default API-only/cloud surface is unchanged.

Open `/weekly-review-preview` on the same daemon as the other [web previews](react-web-preview.md).
Current `/weekly-review-view` remains the default. The preview's same-tab fallback carries
`week_start`, overview (`view=A`) or focused review (`view=C`), and an explicit
`context_revision` if selected. The unbuilt preview offers the current page with the same query.
Normal preview destinations open in ordinary tabs, leaving the review in place.

## Workflow parity inventory

| Current workflow | Preview |
| --- | --- |
| Enter on the local date or via a week deep link; step back/forward; use the browser week-start preference unless a saved reporting epoch controls it | Same `GET /weekly-review` context. The daemon chooses the canonical local week; navigation steps seven calendar dates rather than 168 hours. Automatic and explicit epochs remain separate. An unavailable frozen epoch does not show fallback totals. Browser Back/Forward restores scope and mode. |
| Overview and focused reading of the same evidence | Both views share one snapshot. Switching views is local and does not create a review, change settings, or affect an active timer. Refresh retries the selected read; late replies cannot replace another week's evidence. |
| Summed saved work, elapsed union, taskless sum, within-task union, goal progress, seven daily rows, and task/estimate accounting | These values come from the daemon. Display never derives a global total from the task rows, combines goal scopes, or counts a plan, live/paused buffer or uncertain legacy row as recorded work. Preserve bounds and original/current plan labels, truncation and warnings, and exact task/day links. |
| Read unassigned time; optional assignment after an explicitly saved, taskless Stop | The panel reuses Agenda's assignment presenter and tab-local receipt journal. Only the exact listed saved IDs/revisions can be selected, assigned to an existing task, or atomically assigned to a newly created task. Dismissal leaves work taskless, and the existing exact-target refresh and receipt recovery controls are available. Weekly totals are not an assignment manifest. There is no generic assignment of the week's historical rows or inferred task/plan link. |
| Shared timer strip and Focus notices | The collapsible timer workspace reuses Agenda's components, controller, Stop confirmation and recovery. Merely opening or reading a week does not submit timer or session operations. Focus/goal **settings** remain on their own route. |
| Day review/notes/ratings, task details, Statistics, Calendar, Agenda/corrections/export | Same destinations, using their preview routes when registered. Day links use the server's exact local date labels. Task and goal links open React Task details with full IDs and return to the same week, mode and explicit epoch. Statistics receives the week start for onward navigation without replacing saved report ranges. The Agenda export handoff starts on the first day of the week, as in current Weekly Review; select dates and saved records in the existing export dialog. There is no weekly export, secondary export implementation or new review submission form. |
| Narrow layout and explicit controls | Week controls wrap into a two-column layout; evidence stacks, exact IDs wrap, and the shared assignment controls remain available without desktop-only gestures. |

The focused reader uses the current page’s 800px content limit; overview can use the wider
1180px workspace. Both share a single evidence metric surface with a four-, two- or one-column
layout. The quiet timer disclosure stays reachable alongside the epoch control without adding a
shared timer writer or displacing the normal evidence with an always-open workspace.

## Phone Overview → full report (#134)

At phone widths (up to 30rem), Overview (`view=A`) shows the same four labeled server totals
in a compact two-column layout, a non-additive-measures reminder, and the seven-day planned /
recorded rhythm. **Open full report**, below the rhythm, enters the existing focused reader
(`view=C`); it is not a review submission. Goals (including daily targets), task/estimate rows,
original/current plans, uncertain legacy evidence and onward record links remain in that full report.
Desktop Overview and the full reader retain their existing evidence and reading order.

The week, explicit historical epoch and browser history remain intact across mode changes. The
mode switch uses the current snapshot without another read. Reporting warnings, unavailable-context
handling, read-only Refresh, timer/plan recovery and the optional exact saved-work assignment owner
are unchanged; a weekly total still cannot authorize assignment. No accounting, query, sort, write,
shared navigation or sidebar policy changes accompany this presentation.

`tests/browser_react_weekly_overview_134.cjs` is a public behavior regression using an external
Playwright install (`PW`) and Chromium (`CHROME`). Start a **fresh** synthetic daemon on loopback
18408 with an absolute `/tmp/timetrace-weekly-134.XXXXXX/demo.sqlite` DB before imports, idle and
native notifications disabled, no credentials, and the frontend built. Then run:

```bash
PW=/absolute/path/to/playwright CHROME=/absolute/path/to/chrome \
  TIMETRACE_DB_FILE=/tmp/timetrace-weekly-134.XXXXXX/demo.sqlite \
  node --test tests/browser_react_weekly_overview_134.cjs
```

The test seeds only synthetic public-API fixtures and blocks/records browser writes and external
requests. Light/dark 390px and 1440px checks cover visible totals, overlap semantics, daily comparison,
full-report entry, retained detail/record links, week/epoch/history, focus return and zero view-change
reads or writes. Unavailable-epoch and failed-read responses are explicitly simulated at the fetch
boundary; recovery returns to the real daemon. Five cases passed during this slice, along with
TypeScript, Vite build and the 72 frontend unit cases. The first browser run caught an incorrect
test assumption about task IDs being in the URL path; the corrected oracle checks the existing
`task` and `return` query parameters and passed on a new fixture. The 22 focused Weekly/goal-evidence
Python tests and eight existing assignment/goal-refresh Node cases also passed. An earlier combined
Python run including assignment durability timed out after 120 seconds (28 progress dots, no final
result); that broader run is not claimed as passing. The full repository suite is deferred to final
integration, with no merge in this slice. Physical phones, screen readers, other engines, native/idle
actions, provider calls and broad assignment/receipt workflows were not browser-retested by this
presentation slice; independent review and final integration checks remain required.

## Checks

Use `tests/test_react_weekly_preview.py` for the built/unbuilt root route and a public API worked
example spanning the New York spring-forward boundary. It checks whole start-day evidence, exact
assignment and receipt replay, unchanged associated and out-of-range work, and unchanged active
timer fields. The existing goal, assignment and history-export suites cover broader server policy.

For browser testing use a private loopback daemon whose synthetic DB and browser agree on a local
zone. Compare the same week with the current page. Check both reading modes, local week navigation,
epoch selection/unavailability and read-only retry, then perform an explicit taskless Stop and choose
only one saved row. Compare public saved IDs and revisions before and after assignment, including an
unselected row and an unrelated active timer. Follow the agenda handoff and compare Markdown/CSV
preview bytes for the identical date/ID selection. Run at desktop and 390px; physical device, screen
reader, native export and release gates are separate.
