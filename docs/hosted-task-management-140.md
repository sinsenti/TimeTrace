# Hosted Tasks management — local qualification (#140)

Supporting [#140](https://github.com/sinsenti/TimeTrace/issues/140) under
[#138](https://github.com/sinsenti/TimeTrace/issues/138); extends the verified
[#139 create/read slice](research/hosted-workspace-parity.md#ordinary-task-createread-139-local-qualification-only).
This is not a cloud deployment, authentication test or hosted release acceptance.

## Included boundary

`create_hosted_app(..., workspace_ui=True)` serves the existing built React Tasks page on loopback
only. The additive `timetrace-task-management=enabled` marker enables management in the current
client. It recognizes both the original `hosted-task-create-read` and integrated `hosted-native-plans`
workspace marker. An absent/unknown management capability leaves hosted management controls read-only.
The original create-only marker remains understood, not a local full-feature fallback. Local daemon
capabilities and wire semantics are unchanged. Obsolete built bundles are not release-qualified.

- Kanban/Grouped retain search, filters, tags and native status ordering. Existing task editors now
  edit properties/default tags/color, choose or clear a parent, and queue children under the exact
  acknowledged parent. Parent-tag inheritance and explicit child tags use `TaskService` unchanged.
  A descendant/self parent is rejected. Reparenting does not retroactively rewrite existing tags.
- Statuses Config uses the existing explicit row Save/Cancel and reorder UI. Status deletion retains
  task status text while clearing only the deleted status identity, avoiding dangling PostgreSQL FKs.
  Shared references are not reassigned to another status. Hosted completion checks status identity
  first, so renaming a scheduled status cannot suppress the leaving-scheduled consent prompt.
- Status changes return the native completion-policy receipt. Status saving never clears schedules.
  Keep does not write. Own exact IDs (including an empty subset) and subtree consent are independent.
  Explicit plans/recorded work cannot be cleared here; a protected subtree refuses the **whole**
  requested clear before deleting even an otherwise eligible own legacy session.
- Delete is explicit and limited to empty trees. Any saved plan, session (legacy or recorded),
  active/paused recurrence rule or exception, task review/rating, or unfinished timer context anywhere in the subtree
  returns 409. Plans, recorded intervals, their task/plan links and timer buffers are **not detached**.
  Bulk Clear Completed is hidden/unmounted. This deliberate conservative restriction is not parity
  with the daemon's history-preserving detachment workflow.
- [#159 native task recurrence](hosted-task-recurrence-159.md) now extends this boundary with
  creation and guarded future-series edits. Title-based hourly scheduling and Outline remain unavailable. The
  standalone #140 checkpoint excluded plan/work/review writers, dedicated Detail routes and timers.
  The integrated candidate retains the incoming #141 native-plan, #143 all-day, #144 timer,
  #148 task/day review/Detail and #149 Habits capabilities; this task does not remove or requalify
  them wholesale. The default hosted/API-only factory and Vercel entrypoint do not enable task writers.

## Concurrency, recovery and integration seam

Task/status collection reads and exact task reads return a quoted `ETag`. Every existing-row task or
status mutation, completion clear and child create requires the original `If-Match` token; missing or
stale tokens return `409 task_workspace_stale`. Root creation remains the #139 ordinary POST contract.
The generated shared client declares this optional **hosted-only** header; the daemon does not require
or interpret it. A regression compares exported headers with the actual hosted OpenAPI operations.
React carries tokens with their original rows/drafts/policies rather than replacing them on refresh.
Reordering chains acknowledged tokens and stops on a partial failure, without replaying writes.

Tokens conservatively fingerprint the **whole native task workspace**, including statuses, plans,
legacy/recorded sessions, recurrence exceptions, reviews/ratings and DB timer state. Even unrelated
changes can invalidate an editor; this is intentional fail-closed behavior, not a per-field merge.
A board read spanning two different snapshots is refused and offers read-only Retry. Token construction
currently reads those bounded qualification fixtures in full; representative-size performance is
unqualified and must be revisited before a full hosted release.

Writes reserve the existing `hosted_timer_state` row (`FOR UPDATE`), shared with PostgreSQL timer
Start/Stop. An outer transaction owns the connection, so inner `TaskService.commit()` calls cannot
release the lock before validation, policy construction and token generation finish. Dependency
cleanup commits before sending the response. GET uses a repeatable, read-only snapshot. The shared
`lock_sqlite_writer` helper now reserves that row on PostgreSQL instead of executing SQLite's invalid
`WHERE 0`; SQLite retains its original reservation/flush/expire behavior. PostgreSQL correction guards
inspect DB-backed state, never a daemon timer file.

**Coordination requirement:** native task-dependent writers must use that same reservation before
checking/writing graph state and retain it through commit. Incoming #141 plan writers already use
`lock_planning_writer`, backed by that same row. The approved #140/#148 merge repair now reserves it
for hosted task-review saves and task-rating saves, before existence/scale validation. Task ratings
acquire state before scale rows; scale-only/day operations never acquire state after a scale lock,
avoiding an inverse lock order. Local review handlers and unrelated day contexts are unchanged.
This only serializes cooperating writers. The tests also seed/update synthetic fixtures with an admin
connection between requests to prove stale tokens; this is not protection against arbitrary uncoordinated
SQL racing *inside* a transaction. No schema/migration is introduced, no frozen revision is changed,
and there is no new migration ordering requirement. Apply the existing hosted migration normally.

Lost mutation acknowledgments retain the existing editor's uncertain-write hold. Ctrl+Enter cannot
replay the blocked write. Close, inspect saved state and reopen explicitly; no exactly-once/idempotent
receipt is claimed for ordinary task/status POST/PUT/DELETE. The browser test drops only a successful
PUT response after the real server commits; recovery observes the same single task after real process
replacement.

## Disposable runtime permissions

Migration credentials stay outside the runtime. In addition to SELECT on the existing hosted tables,
the management fixture grants INSERT/UPDATE/DELETE on `task`, `taskstatus`, `recurrenceexception`,
DELETE on `session` (only explicit legacy clear is exposed), and UPDATE on `hosted_timer_state` for
its reservation. It grants no schema/role administration, plan UPDATE/DELETE, task-review/rating writes,
or session UPDATE. Composed pages require the union of incoming slice grants (including their
review/rating/Habits permissions), not merely this task-management fixture. The #139 root-create
fixture still has no task UPDATE/DELETE. Revoking task UPDATE
produces a visible safe 503 with unchanged saved values, not fake success or SQLite fallback.

These are local synthetic fixture grants, **not** permission to change the deployed Preview role/schema.
The unauthed qualification app must remain bound to loopback; combining `workspace_ui` and
`preview_origin` remains refused.

## Reproduction and bounded evidence

Use the private directory/container recipe in the parity checklist, choosing a distinct #140 container
and ephemeral PostgreSQL port. Export its disposable `TIMETRACE_SPIKE_POSTGRES_URL` before tests. Build
from this worktree, never use a personal database or port 8002. `TIMETRACE_TASK_BROWSER=1` opts in to
Chromium and requires the built bundle; the optional Playwright install does not change `uv.lock`.
Use an own `--basetemp` to avoid concurrent workers pruning each other's pytest evidence.

```bash
uv sync --extra hosted
(cd frontend/agenda && npm ci && node scripts/generate.mjs --check && npm run check && npm run build)
TIMETRACE_TASK_BROWSER=1 uv run --with playwright python -P -m pytest --basetemp="$scratch/pytest-140" -q \
  tests/test_hosted_task_management.py tests/test_hosted_task_management_browser.py \
  tests/test_hosted_task_create.py tests/test_hosted_workspace_reads.py tests/test_postgres_spike.py \
  tests/test_hosted_vercel_preview.py tests/test_tasks_api.py tests/test_task_service.py \
  tests/test_task_quick_edit_api.py tests/test_react_tasks_preview.py tests/test_task_details.py tests/test_inline_parser.py
(cd frontend/agenda && node --test tests/hosted-task-capabilities.test.ts tests/task-tag-completion.test.ts \
  tests/task-view.test.ts tests/task-due.test.ts tests/task-detail-context.test.ts)
```

TDD began with five new PostgreSQL API failures (missing ETag); those cases then passed. Browser probe
development retained failures: an obsolete build/marker mismatch, overly exact populated-label locators,
and checking phone disclosure before the post-ACK board read. Current probes use the built additive
capability, accessible name prefixes and explicit readiness, not sleeps or fabricated successful APIs.
The first combined run found an introduced exact-GET UTC-marker regression; normalization was repaired.

Pre-integration checked evidence: 90 focused Python cases passed (including desktop 1440px and phone 390px
real browser workflows, lost-edit-ACK recovery and #139 process replacement) with six existing datetime
serializer warnings; 16 focused Node cases, generated-client check, TypeScript check and Vite build
passed. The 90 cases include the exported-header contract case and paused-recurrence deletion guard.
Scoped Ruff and whitespace checks passed. No full Python/JS suite was run, per this slice's instruction.

The browser verifies persisted IDs/fields after reload and actual server replacement; exact child tags,
properties, two-client stale rejection, status create/edit/move, protected-plan completion subtree-only
clear, empty-child deletion and unchanged plan/work readbacks. API tests additionally cover simultaneous
same-token writers (one success/one stale), cyclic parents, renamed scheduled status policy, later added
subtree plan invalidation, atomic refusal/own-only clear, each independent descendant history/active-buffer
deletion guard, role-denied mutation, and the original SQLite task contract.

## Integration receipt

Committed safe standalone checkpoint `e918492a`, then merged `integration/hosted-release-73` at
`8cca2028` into this feature branch only. Six shared-file conflicts were resolved by composing incoming
capabilities/routes and retaining #140's explicit task-management boundary. No incoming migration was
modified or added by #140; the existing merged schema head remains authoritative.

Composition inspection found incoming task-review/task-rating writes did not share the deletion lock.
The supervisor approved a narrow repair. TDD concurrency cases initially reported three failures/one
pass; all four controlled orderings now pass, checking the competing request's actual PostgreSQL lock
wait. Evidence-first preserves the task and refuses deletion; delete-first returns 404 for review/rating
creation with no orphan. An additional native plan-create/task-delete race accepts only one safe ordering.
Inspection found no other currently mounted task-dependent writer lacking the common reservation:
child/task writes, native plans and supported timer transitions already participate; all-day/Habits/day
reviews have no task reference. Future writers must preserve this constraint.

Merged focused run: **120 Python tests passed, six existing datetime serializer warnings**, including
built #140 phone/desktop management, lost edit ACK recovery, #139 task reload/restart, #148 phone/desktop
reviews and both #141 native-plan browser workflows. Incoming plan-probe readiness now expects the
managed **Edit** label instead of predecessor **View**. The first merged invocation hit its outer
120-second command deadline while still progressing, with no reported assertion failure; the complete
rerun with a 240-second deadline passed in 136.26 seconds. This is not a full-suite result. Generated
client freshness, TypeScript, Vite build, **17 focused Node tests**, scoped Ruff and whitespace checks
pass. Parent's final integration full-suite gate remains independent/pending, not claimed here.

Physical touch/Safari/other engines, accessibility audits, representative data sizes, authentication,
cloud cold starts, all-workflow concurrency, full suites, private Preview/Production, personal import,
owner acceptance and independent review remain separate gates. The final candidate work belongs to
#156–158; this slice does not waive it.

## Independent review repairs

Two P1 findings were reproduced against `88379b6f` before fixing them:

- A `workspace_ui=True` active recurring-task list attempted datetime-normalization autoflush
  during its recurrence exception lookup, returning 503 in the read-only transaction. Hosted GET
  sessions now disable autoflush. The regression uses active recurrence with a moved occurrence,
  skip, saved plan/work and review; both list sorts and exact reads return the expected next local
  day and unchanged revision. SQL and ORM flush observation report zero writes/flushes, and persisted
  task/history/exception rows remain byte-equivalent at the model boundary.
- An exact task read could provide a new token while the editor retained the board's old status
  choices. Another client renaming Done to Closed therefore allowed `status="Done"` to be saved
  with the old To Do identity, bypassing the intended completion prompt. The editor now retains its
  opening board context and refuses to mount an editable form if the exact-task token differs.
  Close explicitly refreshes the board before reopening; existing drafts are not rebased onto a
  newer token. Hosted explicit status names must resolve, and supplied name/identity pairs must
  agree, or the backend returns `409 task_status_stale` before mutation. This validation is hosted-only;
  unchanged legacy status text can still be read/edited in other fields, and SQLite retains its
  original loose status-text synchronization.

Red evidence: two new API regressions failed (503 and accepted stale status), and the actual built
browser two-client rename-before-open case failed because the stale editable form appeared. With
repairs, all four new cases passed. The browser uses a separate context's real public API request
client to rename the status, verifies the old-board/new-task ETags differ, observes zero writes from
blocked editing/Ctrl+Enter, then refreshes/reopens and completes through Closed with a real completion
prompt. Saved plans and recorded work remain unchanged. No successful API response is faked.

Scoped verification: **58 Python tests passed, two existing serializer warnings**; **17 focused Node
cases**, generated-client freshness, TypeScript, Vite build, scoped Ruff/format and whitespace checks
passed. Shared transaction/lock ordering and history guards were not modified; the four existing
review/rating-versus-deletion orderings and plan/task race remain in the focused passing set. No schema
or generated wire-contract change, full-suite run, integration-worktree write, cloud/issue/push operation
or personal-data use accompanied these repairs. Fresh independent review remains required.
