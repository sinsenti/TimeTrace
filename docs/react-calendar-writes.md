# Calendar preview writes ([#111](https://github.com/sinsenti/TimeTrace/issues/111))

React Calendar opens at `/calendar-preview` (including the default `/dashboard` redirect).
Legacy rollback and React use the same FastAPI daemon, database and timer authority. For the latest
Calendar controls, see [React web UI](react-web-preview.md#calendar-read-slice-110).

## Workflow inventory

| Current Calendar workflow | Preview equivalent and boundary |
| --- | --- |
| Select time and schedule | **Plan session** for the displayed date, with editable local start/end, a bounded task picker, tags and plan notes. The generic form starts at 09:00 on the selected date and uses the saved slot duration for its default extent. Selecting a range in the grid opens task suggestions in either the plan or recording draft. The selected times stay filled in, and no task is assigned until selected. It does not change task status. Explicit slot and task-estimate defaults are independent. |
| Discover tasks in the planning sidebar | Expand **Planning tasks** to load the same status-filtered, smart-gap-sorted task list. **All**, **Active**, configured statuses and a title search are independent of the Calendar range/tag/task filter. It retains the current Calendar's status as its initial preference and remembers preview changes separately. Advanced category, priority, title/description/tags and estimate filters match the current display rules. Task and parent links open exact React Task details with a return to the same date, view and Planning filters. **Customize tabs** retains the saved visible-tab order, and the browser remembers advanced filters. A failed refresh retains results for the same status without making stale cards actionable. |
| Create a task inline | **+ Task** uses the existing human task-create endpoint, title tokens (including estimate, tags and quick scheduling), notes, tags, priority, estimate, initial status and category. It does not reset the planning filter. The shared task editor also provides due/target dates, attachments, review settings, recurrence presets, custom color and queued subtasks. No Assistant is mounted. Cancel makes no writes. An unknown create response holds the tab until an explicit read-only task-list review and dismissal; this does not acknowledge or repeat the create. |
| Schedule an existing task by placing its planning card on a slot | **Choose slot for …** takes an exact local start and the card's tags, using the current drop defaults (estimate or 15 minutes, over two hours becomes 30). It seeds the displayed date and current quarter-hour. A slot not yet ended saves a plan first; only a confirmed plan for the exact task/interval permits a separate best-effort `Scheduled` update. Current Ongoing status, observed intervening changes or completion configuration are not overwritten. If status fails or is unknown the plan remains saved; no replay. After confirmation the slot dialog closes and the Calendar status message reports the result. A slot already ended opens the shared manual recording editor with that task, interval and tags, no plan association or status write. Dropping a task on a local slot that has not elapsed saves at the dropped start without extra confirmation. Elapsed drops open the recording draft directly. If Google Plans may publish, review the slot before saving. Schedule remains available without dragging. |
| Record actual past time as a distinct choice | **Record actual work**; optional task, tags and entry note. **Save work** obtains a signed preview. A clean local entry saves from that click; overlap, plan attachment and Google publishing keep explicit review in the same dialog. No plan is inferred from timing, task, or filter. |
| Record time from a task's scheduled session | **Record time from this plan** opens reviewed recording with the exact plan as context. Enter the actual endpoints and explicitly opt into the full-interval attachment; the selected task must match. Taskless plans are not an implicit way to assign or attach work. Acknowledged materialization replaces the selected occurrence with its returned UUID. |
| Drag to move; resize; edit times in details | **Edit current schedule** in the exact entry inspector is the form equivalent for keyboard, touch and mouse. Edit both endpoints to move; change only the end to resize. Dragging or resizing in the grid pre-fills the same edit dialog. Original plan, recorded intervals, task estimate and unrelated occurrences are not rewritten. |
| Resize a recurring occurrence | End-only changes on typed occurrences offer **This occurrence** or **All future occurrences**. A move always applies only to the selected entry. A series resize leaves other saved overrides untouched, and passes the original projection token or saved plan revision to the daemon. |
| Extend a scheduled session | **Extend current schedule** previews the new end before applying it to the exact schedule only. Recovery checks the same operation receipt; no replay. |
| Remove a scheduled session, permanently delete explicitly linked work, or fit to linked work | **Remove, delete or fit schedule** loads the exact manifest and refusal reasons. Cancel is read-only. Only explicitly linked whole work is listed, including outside portions. A projected entry can be skipped for that occurrence only. Typed entries never go through a legacy delete route. Dragging a native scheduled session onto Planning tasks opens the same preview restricted to **Remove schedule only**. |
| Edit or delete an uncertain legacy entry | **Edit legacy entry** keeps its type, with time, note, tag and explicit task edits. **Delete legacy entry…** verifies recurrence where needed and offers the existing `only_this`, `following`, and `all` choices. A duration-only legacy resize uses the existing `only_this`/`all_future` boundary. Unknown recurrence blocks a scope-dependent write. The daemon can refuse a scope that would affect protected plans. Legacy routes do not offer plan-style revision tokens or receipts. |
| Inspect a recorded interval | Full saved interval, source and link status; Calendar does not edit this row. Follow its exact Agenda link for supported recorded-work actions. |
| Start from a selected plan | **Start working on this plan in Agenda** carries the exact plan and its start day into an ordinary new tab. Opening the link does not start a timer, select a different association or replay a write. **Start working** and the **Timers** disclosure also use the shared timer writer on Calendar, including reviewed Stop and recovery. |
| Navigation, local range and same-data fallback | Filter, date, view and selection remain URL state. Edits can update the exact selection without adding a history entry. Creating a schedule refreshes the grid and offers a start-date link without opening Entry details. Current Calendar receives the same date/view/filter and opens `entry` read-only when that ID belongs to the visible typed range. Missing or filtered-out entries are announced without modifying the scope. Range reads are bounded and perform no writes. |

Hosted drop compares the status-definition and exact-task workspace revisions before sending
`Scheduled` with that same revision. If those reads disagree, the plan stays saved and no task
update is sent. Plan creation and schedule-edit acknowledgements compare full timestamp precision,
accepting equivalent offsets without treating distinct PostgreSQL microseconds as equal.

`frontend/agenda/src/calendar/actions.tsx` owns captured editor intents and acknowledgement;
`entry-editor.tsx` and `mutations.ts` own Calendar-only edits, scoped legacy actions and exact
read-back. Reuse the existing Agenda create, extension, removal and manual-recording components
and their safety journals. A stale or unconfirmed direct Calendar edit blocks further Calendar
actions for that identity in the page until an exact read and explicit discard; a read does not
confirm that an attempted write succeeded. For recurring plans this guard keys by the original
anchor (even if its real UUID now sits outside the displayed range). This edit hold is page-local;
receipt-backed actions use the existing session storage recovery across reloads. No schema, router,
domain-policy or default-route changes. `planning.tsx` and `planning-api.ts` own the task-to-slot
flow and reuse the same plan-create safety hold as the generic form. Plan recovery never sends a
late status update; the task status API has no conditional update token, so the fresh check avoids
observed differences but cannot make the follow-up PUT atomic with that read. The generated client
adds existing legacy exact session operations and task list/create/status operations. The recorded
work editor accepts only a draft seed; its preview, consent and receipt rules are unchanged.

## Verification

Use the opt-in build and isolated loopback daemon recipe in [React web preview](react-web-preview.md),
with port `18231`, a fresh absolute `TIMETRACE_DB_FILE`, and native notifications disabled. Do not
use a personal DB, change the daemon's idle policy, or call a provider. The manual
`tests/browser_react_calendar_111.js` Orca probe seeds only synthetic records through the root
API. Run `desktop` on a desktop tab, then reload the same URL in that tab and run `recover`.
The extension loss probe drops only the browser acknowledgement *after* a successful commit;
recovery must not repeat the write. The linked-work rail-drop probe checks that the
schedule is hidden while confirmation is open and restored by Cancel; neither sends a write.
Confirmed removal detaches rather than deletes both work records. The `schedule-only`
phase checks that dropping a plain local plan removes it with one reviewed API write, no
dialog, and no change to the task.
Run `mobile` in a separate 390px Orca mobile-emulation tab (with coarse pointer). The probe uses
fixed past and future local-day fixtures and checks actual HTTP read-back, not component state.
`tests/browser_react_calendar_planning_111.js` adds real `desktop` and `mobile` modes for the planning
panel and inline task creation. It tests refused and lost replies at the fetch boundary, read-only
review and retry, and a competing Ongoing status change after real plan commit but before the
Calendar status step. The 390px flow checks the elapsed draft and both discard and reviewed save.

`tests/test_react_calendar_writes.py` covers exact projected identity after moving out of range,
immutable originals, stale revisions and manifests, extension/removal receipts, whole linked work,
and the three existing legacy deletion scopes. Browser automation, native keyboard checks and width
emulation do not verify a physical iPhone/Android device, desktop AT, or release readiness.
