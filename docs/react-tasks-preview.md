# Tasks React preview ([#112](https://github.com/sinsenti/TimeTrace/issues/112))

Start at `/tasks-preview` after the [optional React build](react-agenda-preview.md#build-and-run-locally).
`/tasks`, `/kanban` and `/tasks-view` redirect here while preserving `view` (`kanban`, `grouped`,
`outline`) and `q` (toolbar search). Without `view`, Tasks uses the browser's saved view. An
unconfigured browser below 50rem starts in Grouped; desktop still defaults to Kanban. This fallback
applies only when the settings record is absent or a valid settings object has no `taskView` field.
Any saved view (including Kanban), unreadable/unknown preferences and explicit route views are left
alone. The fallback itself does not save a preference or switch views when resizing. Its advanced
filter uses route-specific storage without changing Calendar's filter.

## Workflow parity inventory

| Current behavior | Preview behavior |
| --- | --- |
| Kanban uses visible status columns and matches task status text **or** status identity. | Same; the daemon supplies `smart_gap_filler` row order. Neither page persists arbitrary card order in a status. Desktop cards and headers can drag; Move and Statuses Config are keyboard and narrow-width equivalents. |
| Grouped shows status order, ID-first then name grouping, hidden-status counts and an unknown group. | Same matching and ordering; equivalent stacked list on narrow screens. |
| Outline follows parent/child links; a matching child keeps its ancestor context even if the ancestor is filtered. | Selecting a node opens the exact inline editor beside the hierarchy on desktop and below it on narrow screens. Back to hierarchy restores row focus without closing the editor. Filtered ancestors expose matching children; filtering or collapsing a selected node does not discard the editor. |
| Search title/tags/category, plus saved advanced query, status, category, priority and estimated-duration predicates. | Same predicates and storage, including the existing literal `done`/`completed` interpretation of the active filter and the 15-minute filter fallback for an unset estimate. Hidden columns are separate from filters. |
| Card/list detail, edit, and Delete; grouped Schedule / Timer. | Board and grouped titles open exact Task details; Outline owns its inline workspace. Grouped **Schedule session** opens a schedule-only draft. |
| Create from full task form, parse syntax in title, optionally queue children. | Opens with the title, tags, status and estimate. Both tag inputs suggest tags from saved tasks; type `#` in the title or start a token in **Default tags**. **More task details** includes a compact description and native day pickers that keep any typed time. **Recurrence, review & color** and **Subtasks** expand separately; **Cancel** and **Save task** stay visible while the fields scroll. Sends the original syntax to the existing service. Queued children follow the acknowledged parent identity, tags and category; an acknowledged parent/child is not repeated if a later write or display read fails. An unconfirmed write calls for checking saved state, not automatic retry. |
| Current task form edits metadata, dates, recurrence presets, review requirement and color. | React edits those fields and keeps unchanged fields out of the PATCH-shaped PUT body. No recurrence evaluation in the browser; changing unrelated fields leaves the saved RRULE untouched. Outline reuses the same Task details workspace for property edits, subtasks, completion, task-bound scheduling, own-session history and review. Open exact saved history in Agenda or Revision to make changes. |
| Task status changes, including completion or leaving a scheduled trigger, can return a policy prompt. | Prompt uses only the daemon receipt, even if the board refresh fails. Keep sends no clear. Own selection and subtree consent are independent. Explicit plans and subtrees containing them cannot be cleared through this legacy endpoint; the UI labels and disables them. Own scope contains only selected exact IDs, including an empty subset with subtree-only consent. |
| Statuses Config adds, edits, hides, deletes and reorders statuses with explicit row saves. | Same API, row drafts, confirmation and Move up/down; Kanban column drag retains hidden positions. Partial order failure stops writes and refreshes; re-order deliberately from the saved list rather than automatically replaying remaining positions. |
| Clear Completed acts on the daemon's completed scope, not just the visible filter. | Explicit confirmation and the same endpoint; task deletion retains saved sessions, as in the current page. |
| Other navigation, shared timer workspace and Assistant. | The shared navigation includes the Assistant. Timer management remains in Agenda and Calendar. Standalone AI Quick Add was not retained. |

The desktop board uses bounded status wells: each task list scrolls independently, with its heading
and adjacent statuses still visible. Focus a list to scroll with the keyboard. On narrow viewports,
statuses stay stacked and **Jump to status** moves focus to a selected heading without changing the
search, filter, URL or results. Each heading offers a return to the picker. Grouped uses status sections
with row actions. Outline keeps separate hierarchy and inspector rails on desktop and stacks them on
narrow screens. Explicit Move and disclosure buttons do not require a drag or horizontal pan.

All three views share a wrapping **Task controls** card, separate from **Timers**. In the hosted
workspace, **Recurrence & deletion** explains where to edit a series or an individual occurrence
and why tasks with saved history or unfinished work cannot be deleted.

### Compact phone Grouped rows (#134)

Below 50rem, Grouped rows show the task title, resolved status, estimate and due/target date under
status headings. **Move** stays directly available and opens the existing explicit destination
picker; an unchanged destination or a stale/failed board read still prevents a status write.
**More** reveals parent context, description, tags, links, category, recurrence, priority and the
existing **Edit** / **Schedule session** actions. **Less** collapses them without writing data.
Task titles still open exact Task details in a new tab with the effective view/search return path.
Kanban, Outline and desktop Grouped retain their existing layouts and editing contracts. Disclosure
is local to a row, not a saved task property; it can reset when that row leaves the results.

### Task details handoff

[React Task details](react-task-detail-preview.md) opens by exact task UUID with the effective Tasks
view, search and Outline `selected` ID encoded as its return path. The ordinary new tab keeps the
originating tab's transient state, including expansion and drafts; **Return to source** restores
the URL context, not in-memory expansion. Changing view within the same Tasks tab hides the inline
editor without resetting it. Selecting a different node or closing a dirty editor asks before
discarding; pending writes and open child, schedule or completion dialogs block selection changes.
Old task links redirect to React Task details by exact task ID.

### Grouped scheduling

The current grouped button opens the shared **Schedule Session** modal with the row's exact task
pre-attached and an editable current-time interval. The modal inherits task tags and pre-fills an
estimate (legacy fallback 15 minutes, or 30 for estimates over 120 minutes). Before saving, it can
also explicitly detach, choose another task or create and then attach a new one. The grouped call
uses `schedule` intent: it creates a plan, not recorded work, and hides the legacy Start Now action.
Timer management is a separate existing workspace, notwithstanding the button label.

Grouped **Schedule session** seeds the existing React plan editor with that exact task, normalized
row tag chips and the same wall-clock minute and duration defaults. **Use no task** retains times,
tags and notes. Choosing another existing task takes its nonempty tag set and repairs an invalid end
from its estimate; valid times are kept. **Create and attach task** opens the same Tasks editor over
the draft. An acknowledged creation attaches only that exact UUID, leaving times, tags and notes
unchanged. Canceling nested creation keeps the original draft; closing a plan after acknowledged task
creation does not undo the task. An unconfirmed creation cannot silently change the attachment.

Plan submit and recovery use the same same-tab hold as Agenda, including when reopening from a
different grouped row. Recovery reads possible matches and never repeats the POST. No Start Now,
recorded work or follow-up status mutation is added. The Grouped picker uses the board's task
snapshot and the current Session title/description match, not Calendar's separate planning-card
filter or mutation. Unconfigured Agenda and Calendar plan editors retain their existing behavior.

### Verification

Use an isolated loopback daemon on port **18232** with an absolute disposable `TIMETRACE_DB_FILE`
set before imports. Start on an unfiltered Tasks preview on a fresh database. Load
`tests/browser_react_tasks_112.js` with Orca `eval` and call `probeReactTasks('Desktop112')`;
for 390px emulation use a distinct token such as `probeReactTasks('Mobile112')`. Use the
`'compact-editor'` second argument to check only the task form, including its initial and scrolled
footer visibility and persistence of collapsed details. The probe seeds
through real API endpoints and deliberately fails one **post-acknowledgement read** at the browser
boundary; successful reads/writes and exact task/session readback use the daemon. It covers no-match
and populated states, hidden tasks, title parsing and parent identity/tags, advanced filters, grouped
and outline context, completion Keep, independent subtree clear, plan and work preservation, and
fallback hrefs. `tests/browser_react_grouped_schedule_112.js` checks the four exact attachment
outcomes, pristine and dirty cancel, lost nested task acknowledgement, and a delayed then lost plan
acknowledgement followed by read-only recovery. Use distinct tokens for desktop and 390px.
`tests/browser_react_outline_112.js` exercises the inline editor on both widths:
exact selection, dirty cancel/discard, view and branch retention, explicit completion scope, and
exact return/fallback context. For the dense #122 fixture on 18261, use
`tests/browser_react_kanban_density_122.js` to exercise the 80th-card focus and independent well scrolling
at 1440×1000, and direct status navigation with all results retained at 390×844.
For compact Grouped, `frontend/agenda/tests/task-view.test.ts` checks narrow fallback, saved/route
precedence, unknown storage and exact return context. `tests/browser_react_tasks_mobile_134.js`
exports `probeReactTasksMobile134(token)` for an isolated **18403** daemon, with browser
`idleDetectorEnabled:false` and no saved `taskView` initially. Run with distinct tokens at 390×844
and 1440×1000. It uses synthetic real API tasks and checks density, disclosures, unobstructed action
centers, exact detail/editor/schedule handoffs, one status-only Move, a deliberately failed board
read and read-only Retry, filters/search, hidden counts, all three views and saved preference. It
activates controls programmatically; it is not an OS touch or assistive-technology test. A headless
Chromium run on the built assets passed at both widths; saved Grouped and saved Kanban also survived
fresh route navigation at each width. Only the failed read is faked, not successful writes.

The phone task dialog uses a single-column form with full-width date controls, a persistent
**Save task** footer, and a separate **Delete task** action in the scrolling form. It uses the
same save, confirmation and recovery paths as desktop.

The API regressions are in `tests/test_react_tasks_preview.py`. Physical devices,
actual touch hardware, other engines and assistive-technology audits remain separate release checks.
