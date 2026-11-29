# Calendar preview writes ([#111](https://github.com/sinsenti/TimeTrace/issues/111))

Calendar remains opt-in at `/calendar-preview`; `/dashboard` is unchanged. Both pages use the
same local FastAPI daemon, database and timer authority. This slice adds writes to the existing
range/selection view, not a second timer workspace or a different definition of an occurrence.

## Workflow inventory

| Current Calendar workflow | Preview equivalent and boundary |
| --- | --- |
| Select time and schedule; schedule an existing task from planning cards or by drop | **Plan session** for the displayed date, with editable local start/end, an explicit bounded task picker, tags and plan notes. The native time selection/drop gesture, planning sidebar and its inline **+ Task** are still available in current Calendar. The preview uses the same typed create as Agenda; its initial times are the Agenda form defaults, not a gesture's selected times. |
| Record actual past time as a distinct choice | **Record actual work**; optional task and entry note. Requires review before save, including explicit acknowledgement of existing work when required. No plan is inferred from timing, task, or filter. |
| Record time from a task's scheduled session | **Record time from this plan** opens reviewed recording with the exact plan as context. Enter the actual endpoints and explicitly opt into the full-interval attachment; the selected task must match. Taskless plans are not an implicit way to assign or attach work. Acknowledged materialization replaces the selected occurrence with its returned UUID. |
| Drag to move; resize; edit times in details | **Edit current schedule** in the exact entry inspector is the form equivalent for keyboard, touch and mouse. Edit both endpoints to move; change only the end to resize. The preview grid itself is not draggable/resizable. Original plan, recorded intervals, task estimate and unrelated occurrences are not rewritten. |
| Resize a recurring occurrence | End-only changes on typed occurrences offer **This occurrence** or **All future occurrences**. A move always applies only to the selected entry. A series resize leaves other saved overrides untouched, and passes the original projection token or saved plan revision to the daemon. |
| Extend a scheduled session | **Extend current schedule** previews the new end before applying it to the exact schedule only. Recovery checks the same operation receipt; no replay. |
| Remove a scheduled session, permanently delete explicitly linked work, or fit to linked work | **Remove, delete or fit schedule** loads the exact manifest and refusal reasons. Cancel is read-only. Only explicitly linked whole work is listed, including outside portions. A projected entry can be skipped for that occurrence only. Typed entries never go through a legacy delete route. |
| Edit or delete an uncertain legacy entry | **Edit legacy entry** keeps its type, with time, note, tag and explicit task edits. **Delete legacy entry…** verifies recurrence where needed and offers the existing `only_this`, `following`, and `all` choices. A duration-only legacy resize uses the existing `only_this`/`all_future` boundary. Unknown recurrence blocks a scope-dependent write. The daemon can refuse a scope that would affect protected plans. Legacy routes do not offer plan-style revision tokens or receipts. |
| Inspect a recorded interval | Full saved interval, source and link status; Calendar does not edit this row. Follow its exact Agenda link for supported recorded-work actions. |
| Start from a selected plan | **Start working on this plan in Agenda** carries the exact plan and its start day into an ordinary new tab. Opening the link does not start a timer, select a different association or replay a write. Explicit Start and timer recovery stay in Agenda; the current Calendar retains its own existing timer surfaces. |
| Navigation, local range and same-data fallback | Filter, date, view and selection remain URL state. Acknowledgements update the exact selection without adding a history entry; a separate start-date link reaches a saved entry outside the visible range or filter. Current Calendar receives the same date/view/filter but does not restore an exact inspector from `entry`. Range reads are bounded and perform no writes. |

`frontend/agenda/src/calendar/actions.tsx` owns captured editor intents and acknowledgement;
`entry-editor.tsx` and `mutations.ts` own Calendar-only edits, scoped legacy actions and exact
read-back. Reuse the existing Agenda create, extension, removal and manual-recording components
and their safety journals. A stale or unconfirmed direct Calendar edit blocks further Calendar
actions for that identity in the page until an exact read and explicit discard; a read does not
confirm that an attempted write succeeded. For recurring plans this guard keys by the original
anchor (even if its real UUID now sits outside the displayed range). This edit hold is page-local;
receipt-backed actions use the existing session storage recovery across reloads. No schema, router,
domain-policy or default-route changes. The only added generated operations are the existing
`GET`, `PUT`, `DELETE /sessions/{session_id}` for uncertain legacy rows.

## Verification

Use the opt-in build and isolated loopback daemon recipe in [React web preview](react-web-preview.md),
with port `18231`, a fresh absolute `TIMETRACE_DB_FILE`, and native notifications disabled. Do not
use a personal DB, change the daemon's idle policy, or call a provider. The manual
`tests/browser_react_calendar_111.js` Orca probe seeds only synthetic records through the root
API. Run `desktop` on a desktop tab; compare the returned fixture's `fallback` in a current
Calendar tab before using `recover` on the original tab after reload. The extension loss probe drops
only the browser acknowledgement *after* a successful commit; recovery must not repeat the write.
Run `mobile` in a separate 390px Orca mobile-emulation tab (with coarse pointer). The probe uses
fixed past and future local-day fixtures and checks actual HTTP read-back, not component state.

`tests/test_react_calendar_writes.py` covers exact projected identity after moving out of range,
immutable originals, stale revisions and manifests, extension/removal receipts, whole linked work,
and the three existing legacy deletion scopes. Browser automation, native keyboard checks and width
emulation do not verify a physical iPhone/Android device, desktop AT, or release readiness.
