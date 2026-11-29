# Tasks React preview ([#112](https://github.com/sinsenti/TimeTrace/issues/112))

Start at `/tasks-preview` after the [optional React build](react-agenda-preview.md#build-and-run-locally).
`/tasks`, `/kanban` and `/tasks-view` still open the current Tasks page. Preview and current Tasks
use the same `view` (`kanban`, `grouped`, `outline`) and `q` (toolbar search) context at their explicit
handoff links. Without `view`, both use the browser's saved Tasks view (Kanban by default); the
Tasks advanced filter uses the same route-specific browser storage keys without changing Calendar's
filter. No Python-only installation needs the React build; an unbuilt preview links back with context.

## Workflow parity inventory

| Current behavior | Preview behavior |
| --- | --- |
| Kanban uses visible status columns and matches task status text **or** status identity. | Same; the daemon supplies `smart_gap_filler` row order. Neither page persists arbitrary card order in a status. Desktop cards and headers can drag; Move and Statuses Config are keyboard and narrow-width equivalents. |
| Grouped shows status order, ID-first then name grouping, hidden-status counts and an unknown group. | Same matching and ordering; equivalent stacked list on narrow screens. |
| Outline follows parent/child links; a matching child keeps its ancestor context even if the ancestor is filtered. | Expand/collapse and ancestor context are in React. The detail panel itself stays on the exact current task inspector; use the current Outline for the inline, editable inspector. Preview does not mount a separate task detail editor. |
| Search title/tags/category, plus saved advanced query, status, category, priority and estimated-duration predicates. | Same predicates and storage, including the existing literal `done`/`completed` interpretation of the active filter and the 15-minute filter fallback for an unset estimate. Hidden columns are separate from filters. |
| Card/list detail, edit, and Delete; grouped Schedule / Timer. | Edit/Delete are route-local. Detail and grouped Schedule / Timer are labeled links to the exact current task, where Schedule session and the current timer UI remain available. The preview does not open the old Session modal inline, mount a second timer writer, or start a timer from navigation. |
| Create from full task form, parse syntax in title, optionally queue children. | Sends the original syntax to the existing service. Queued children follow the acknowledged parent identity, tags and category; an acknowledged parent/child is not repeated if a later write or display read fails. An unconfirmed write calls for checking saved state, not automatic retry. |
| Current task form edits metadata, dates, recurrence presets, review requirement and color. | React edits those fields and keeps unchanged fields out of the PATCH-shaped PUT body. No recurrence evaluation in the browser; changing unrelated fields leaves the saved RRULE untouched. Full management of hierarchy, recurrence and history remains Task details scope. |
| Task status changes, including completion or leaving a scheduled trigger, can return a policy prompt. | Prompt uses only the daemon receipt, even if the board refresh fails. Keep sends no clear. Own selection and subtree consent are independent. Explicit plans and subtrees containing them cannot be cleared through this legacy endpoint; the UI labels and disables them. Own scope contains only selected exact IDs, including an empty subset with subtree-only consent. |
| Statuses Config adds, edits, hides, deletes and reorders statuses with explicit row saves. | Same API, row drafts, confirmation and Move up/down; Kanban column drag retains hidden positions. Partial order failure stops writes and refreshes; re-order deliberately from the saved list rather than automatically replaying remaining positions. |
| Clear Completed acts on the daemon's completed scope, not just the visible filter. | Explicit confirmation and the same endpoint; task deletion retains saved sessions, as in the current page. |
| Other navigation, shared timer workspace and Assistant. | Preview destinations use the shared navigation. Timer management remains in Agenda/current surfaces; AI Quick Add/Assistant remains current-only. No changes to task/timer service, schema or deployment defaults. |

### Task details handoff

Until [#113](https://github.com/sinsenti/TimeTrace/issues/113) is integrated, use
`/task-inspector/{exact encoded id}?return_to=<encoded same-origin /tasks-preview?view=…&q=…>`.
The current inspector doesn't consume `return_to`: open it in an ordinary new tab to retain the
originating Tasks view, exact search/filter and any expanded hierarchy. The preview refreshes its
saved board when returning to the tab. When adopting a detail preview, use only an allowlisted
same-origin return destination; do not interpret arbitrary client-supplied URLs as redirects.

### Verification

Use an isolated loopback daemon on port **18232** with an absolute disposable `TIMETRACE_DB_FILE`
set before imports. Start on an unfiltered Tasks preview on a fresh database. Load
`tests/browser_react_tasks_112.js` with Orca `eval` and call `probeReactTasks('Desktop112')`;
for 390px emulation use a distinct token such as `probeReactTasks('Mobile112')`. The probe seeds
through real API endpoints and deliberately fails one **post-acknowledgement read** at the browser
boundary; successful reads/writes and exact task/session readback use the daemon. It covers no-match
and populated states, hidden tasks, title parsing and parent identity/tags, advanced filters, grouped
and outline context, completion Keep, independent subtree clear, plan and work preservation, and
fallback hrefs. The API regressions are in `tests/test_react_tasks_preview.py`. Physical devices,
actual touch hardware, other engines and assistive-technology audits remain separate release checks.
