# Task details React preview (#113)

Opt-in route: `/task-detail-preview?task=<full-task-uuid>&return=<encoded-source-href>`. The
current `/tasks-detail/<id>` and `/task-inspector/<id>` aliases are unchanged and read the same
records. No preview replaces `/tasks`, `/tasks-view` or `/kanban`. If the optional build is missing,
the preview offers the current editor for that exact ID. Missing or unavailable task IDs do not
select a different task. The source link accepts only same-origin, root-relative Agenda, Calendar, Tasks or Revision paths.

## Navigation seam for other pages

Use `taskDetailHref(task.id, sourceHref)` from `frontend/agenda/src/task-detail/context.ts`. Use the
full API identity, never a title, display suffix, or an Agenda/Calendar entry ID. Supply the
source's effective route/query/hash, including date/filter/selection encoded by that page. Open a
normal new tab with `rel="noopener"` to retain transient selection, scroll and drafts in the source.
`Return to source` reconstructs the supplied URL; it does not reconstruct in-memory view state.
The Tasks board/list, Revision’s Task Inspector and its exact interval use this seam without
adopting the detail page's form state. Parent
and child links open their own exact details; browser Back also works between them. No taskless entry
is added to the shared destinations list.

## Existing workflow inventory

| Workflow in current dedicated details / shared editor | Preview or handoff |
| --- | --- |
| Inspect exact task, parent and nested hierarchy | Exact detail, parent link, descendant tree with completion counts; exact child links replace the duplicate quick-edit surface. |
| Add root or nested subtasks, edit or remove them | Add one under a captured parent, including title syntax, estimate, inherited tags and category. Follow the exact child link for full edits. Complete/reopen and explicit confirmed delete directly in the tree. Queueing multiple children in a shared modal is not ported as a separate flow; repeat Add subtask. There is no new reparenting workflow. |
| Edit title, description, tags, status, category, priority, estimate, target/due dates and attachments | A caller-owned draft with explicit Save/Cancel and Ctrl/Command+Enter; saved receipt and later drafts are separate. Sends only edited fields, leaving parsing and field effects to `TaskService`. Due datetimes use browser-local wall time in both Task editors. A date-only value retains the existing UTC 23:59 convention. Skipped local times are rejected; for a repeated hour, enter an explicit UTC offset. Unchanged due values are not sent. |
| Shared editor's custom/automatic color, review preference, local pin | Edit color (`auto` or a custom value), session-review preference, and pin/unpin using the existing same-browser pin store. The legacy color swatch chooser itself remains in the current editor. |
| Recurring flag and preset frequency, existing custom repeat | Toggle or select a preset; retain custom rules unless intentionally replaced. Date/estimate and recurrence fields are not treated as a new series editor; anchor, generated occurrences and exceptions stay server-owned. |
| Completion and leave-scheduled prompts | Task update first returns a policy. Keep changes no schedules. Clear passes selected own legacy IDs explicitly (empty when none); the descendants checkbox is an independent subtree-wide choice. Explicit plans stay protected, including a subtree containing plans. An uncertain clear is not replayed; check Calendar. |
| Schedule a session from this task | Task-bound planner invokes the same scheduled-session endpoint and same-tab create safety hold as Agenda. The task is fixed to the exact loaded identity. Saved original/current intervals appear in its confirmation. Calendar's task-filtered view is the handoff for schedule editing and occurrence-scope actions. |
| Inspect budget, own sessions and recorded history | Daemon own-task accounting: logged, scheduled ahead, percentage, remaining/unscheduled and per-occurrence estimate vs unbounded series. No virtual/timer/descendant rows added to the history. Exact valid history rows link to Agenda; midnight zero-duration points link to their day only. Current detail's legacy history section is the fallback for legacy session edits and embedded legacy session rating/review features. |
| Review task and custom ratings | Own-task post-mortem (Difficulty 1–10) and rating save/dismiss, independently acknowledged; these do not change status or plans. Manage rating definitions in their existing owning surface. |
| Delete current task | Explicit confirmation for subtree deletion and history/plan detachment. No work deletion control added. |
| Timer strip and Assistant in current template | Existing timer workflows remain in Agenda/current pages. No new timer writer, timer controls, or Assistant in this route. Shared settings/navigation are unchanged. |

`task-detail/data.ts` uses generated daemon request/response contracts; the legacy read-only
`tree` and `stats` routes lack response schemas, so that adapter names only the needed fields.
Property/status/child/clear writes are not coupled to follow-up reads. Failed refresh keeps the last
snapshot and newer draft fields; Retry refresh never resends an acknowledged write. The page does
not claim transport idempotency, recover a missing policy by replaying a PUT, or infer whether
an unconfirmed property write reached the server. Task review refresh updates clean fields and
retains dirty drafts; discard restores the latest published review and ratings. An exact readback
after a missing acknowledgement can reconcile captured values without replay. Review saves check for
observed changes first; the review endpoints do not provide atomic cross-tab conflict protection.
An exact task deletion is acknowledged by HTTP 204 (with the workspace revision on PostgreSQL).
If that response is lost, the board editor and Task Details check that exact task without repeating
DELETE. An exact 404 clears that task's selection; an unavailable read preserves the current view
and keeps deletion blocked. A 404 establishes absence, not which request caused it. PostgreSQL
still refuses deletion of tasks with protected plans or work.

## Phone task details (#134)

At widths up to 620px, dedicated details lead with the task identity and its own **Task time
breakdown**, followed by sticky **Summary / Properties / Subtasks / History / Review** section
jumps. Jumps scroll to and focus the existing section heading; Tab continues into that section.
They do not navigate away, save, discard, remount editors or change the exact task/source query.
All editors remain available, including empty Subtasks/History sections and rating-load retry.
Unavailable tasks have no section jumps. Desktop and the retained inline inspector keep their
existing presentation.

A cold fragment such as `?task=<full-task-uuid>#task-history` restores the requested heading's
focus and scroll once the first successful exact-task snapshot mounts, including after an explicit
Retry following a failed first read. Only the five known section targets are restored; query and
fragment remain unchanged. Other pointer, keyboard, touch, wheel or focus interaction cancels the
pending restoration so a late read cannot take over. Retry itself (click, tap or Enter/Space) retains
the pending target unless earlier interaction already canceled it. Restoration is one-shot: later
refreshes retain editor nodes/drafts and do not refocus that heading. Valid fragments also restore
on desktop without adding the phone jump bar; the inline inspector does not adopt page fragments.

Descendant completion moves into Subtasks on phones, separate from own-task accounting; it is not
added to logged/scheduled hours or estimate percentages. The daemon still supplies the balances,
negative values, unbounded series and per-occurrence estimate/percentage. Properties, post-mortem
and custom ratings retain their independent explicit saves and existing completion-policy dialog.

`tests/browser_react_mobile_task_detail.cjs` exercises the public built UI at 320/390/1280px using
synthetic API fixtures. Run it against a fresh private daemon on **127.0.0.1:18404**, with
`TIMETRACE_DB_FILE=/tmp/timetrace-mobile-task-detail.XXXXXX/test.db` set before startup and idle/native
notifications disabled. Set `PW` to an external Playwright module and `CHROME` to its Chromium
executable, then run `node --test tests/browser_react_mobile_task_detail.cjs` with that same DB
environment. No browser dependency is added to the app. Intentional HTTP faults are 503 stats
reads followed by real retries; delayed reads hold actual daemon responses. All task/session/review
writes and readbacks are real.

Original verification for this slice: 8 browser cases passed (section order, scroll/focus/keyboard continuation,
exact identities, own-vs-descendant totals, negative/unbounded balances, retained drafts across jumps
and refresh failure/retry, independent saves, completion Keep with a protected descendant plan,
missing exact task, no horizontal overflow); 72 frontend Node tests and 6 task-detail API tests passed
(the latter reported 5 serialization warnings). TypeScript and the production build passed. Full
Python suite, physical touch devices, screen readers and non-Chromium engines remain deferred;
width emulation is not device or accessibility certification.

The cold-fragment repair reproduced 7 failing restoration cases against the original build before
implementation (6 delayed first reads, including desktop, plus failed-read Retry). Its final combined
public Chromium run passed **22 cases**: the original 8 plus all five cold phone sections, desktop
History, click/tap/Enter Retry, interaction cancellation during initial/Retry reads, one-shot restoration
with retained editor nodes/drafts, and unsupported-fragment preservation. An intermediate test oracle
incorrectly required the refresh button to keep focus while disabled; it was corrected to hold the
refresh, focus an existing editor and assert that owner survives. The production repair did not
change disabled-button behavior. TypeScript, production build and all 72 frontend Node tests passed;
the focused task-detail API suite passed 6 tests with 5 serialization warnings. Full Python suite,
physical touch/assistive technology and other engines remain deferred. The live checks used only
synthetic fixtures and an isolated port-18404 daemon with native notifications and idle detection off.

## Verification

Run `tests/test_react_task_detail_preview.py` against the root app through its API seam, including
separate own/subtree scopes, an explicit plan, retained work, a newly arrived own legacy row and a
custom recurrence anchor. Run the preview's generated-contract check, TypeScript, Node tests and
optional build. In a private scratch daemon, exercise an exact linked task with own history, a
nested child, own legacy schedules, a descendant schedule, a protected plan and a separate custom
series. Use Orca desktop and 390px emulation; verify public API readback after Keep, own-only clear,
descendant-only clear, metadata changes and schedule creation. Use the same ID on the current page.
Emulated width is not physical iPhone/Android, desktop assistive technology or release evidence.
