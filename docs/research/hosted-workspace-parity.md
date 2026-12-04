# Full-app hosted Preview: parity checklist (#73)

The hosted Preview will reuse the existing React pages. Do not mount the SQLite daemon on Vercel, or expose an editor whose writes are not supported. The live `dev` Git deployment is still the protected synthetic v1 API (timers, receipts, and a bounded report). No real-data cutover, offline capture, or multi-user rollout is included. The [#154 release-disposition inventory and acceptance matrix](hosted-release-dispositions.md) records the candidate deferrals for Google Calendar, Assistant, raw SQL widgets and daemon/OS-only behavior, with actual route/UI seams and outstanding fail-closed checks. Supported interactive focus/in-app timer notices remain #150 work; they are not blanket-deferred with unattended/native delivery. The inventory does not establish full-app UI gating or acceptance; the bounded local-only #139/#141/#143/#144 capabilities below do not qualify those release gates.

## Combined local candidate (#141, #144, #143, #148, #149)

The #140 feature branch additionally composes [task management](../hosted-task-management-140.md)
with this milestone using an additive management marker. Its 120-case focused receipt and approved
cross-slice review/rating deletion-lock repair are documented there; they do not replace the
parent integration's final full-suite/reviewer/release gates.

The integration workspace composes these qualified slices rather than selecting alternative
page shells. All opt-in pages emit `hosted-native-plans` plus the `start-pause-resume` timer
capability. Navigation exposes only Tasks, Calendar, Agenda, Revision and Habits. Calendar and
Agenda reuse the native-plan editors **and** the date-only event list/dialogs; Calendar renders
both in the same grid. The standalone `/all-day-events-preview` remains an additional bounded
entry point, not a replacement Calendar. Shared timer controls remain on Tasks. Task details and
Revision retain their bounded task/day review controls. The #140 candidate additionally enables
Tasks-board property/hierarchy/status management using its additive management marker; session review
remains unavailable. Mobile navigation reuses the ordinary tabs and filtered More menu.

The three unreleased sibling migrations are preserved, joined by the explicit no-DDL merge
revision `0004_hosted_workspace_merge` with parents `0003_all_day_143`,
`0003_hosted_reviews_148` and `0003_hosted_habits149`. Startup requires that single head and all
three table sets. The frozen `0001` and `0002` files are unchanged. Fresh installation and
upgrades from v1, v2 and each individual sibling preserve existing rows, followed by a safe
migration rerun. Runtime grants are the **union** of the documented slice grants below, not
migration/admin credentials. No Preview grant script or cloud entrypoint is changed.

The individual slice receipts below describe their original branches, including old capability
markers/navigation and schema heads. This combined boundary supersedes those composition details,
not their retained failures, limitations or release gates. The combined app still rejects
`workspace_ui=True` with `preview_origin`; default/Preview API-only shells and unsupported writers
are tested absent. Vercel defaults and the deployed v1 app/database pair are unchanged. The local
shell has no authentication and must bind only to loopback. This is not a release authorization.

Combined checks: **97 focused Python tests passed (6 existing serialization warnings)** with all
six browser opt-ins enabled. Built React native-plan workflows additionally create a date-only
event, reopen it in both Calendar and Agenda after process replacement, and retain it across
plan edits/removal. Existing all-day two-zone, timer two-profile, task, phone/desktop review and
habit browser workflows pass. `tests/test_hosted_workspace_integration.py` adds six fresh/upgrade
paths and combined route/cloud-default exclusion checks. Generated-client freshness, TypeScript,
Vite build and **81 frontend unit/contract tests** pass. Final broader checks are recorded in the
integration receipt below; none implies owner/authenticated Preview/Production acceptance.

## Reviewed manual recording (#146, local qualification only)

Calendar and Agenda reuse the existing manual recording/overlap/optional-attachment preview,
consent and per-tab receipt recovery; see the [bounded checks and grants](../hosted-manual-recording-146.md).
The local workspace mounts the existing recorded-work POST and preview DTOs. Original/current
plans are preserved, and all recording/attachment writes use the joint planning/timer reservation.
A lost browser acknowledgment is recovered read-only after process replacement, without replay.
Public API parity preserves microseconds; actual Chromium workflows preserve entered seconds,
including explicit overlap acknowledgment and completed-task/unassigned recording. No new schema,
Google, cloud capability or correction screen is introduced. #145 supplies the shared saved-row
presentation. The combined integration checks in that receipt qualify reviewed Stop coexistence
and exact read-only work links; later correction qualification remains a separate gate.

## Native task recurrence (#159, local qualification only)

The [#159 boundary](../hosted-task-recurrence-159.md) extends the integrated Task editor and
existing native recurrence domain with create/revise/reopen on PostgreSQL. Future-projection
confirmation, saved anchors/custom rules, moved/skipped anchors, Original plans and explicit
recorded-work links are preserved; no read materialization, new recurrence engine, schema or
cloud activation is introduced. The dedicated public API and built-browser regressions distinguish
this slice from #142's existing-series occurrence editing and from final release qualification.

## Workspace reads (v2, local qualification only)

- Hosted reads use the existing task, rating and Agenda response contracts. Board statuses, task list, task properties/tree/stats, task ratings, Agenda range and native plan/occurrence inspection are included. The default hosted API still excludes task/workspace writes, `/api/tasks/launcher`, local all-day events and browser assets. The opt-in local workspace below adds ordinary task create/read, [bounded management (#140)](../hosted-task-management-140.md) and #141's native plan writes and #143's all-day events with a bounded browser shell.
- Calendar keeps the distinction between recorded work, uncertain legacy entries, persisted native plans and live projected occurrences. A moved occurrence retains its original anchor, skipped occurrences stay absent, and the same projection identity can be opened directly. PostgreSQL uses a repeatable, read-only snapshot for the Agenda range and task totals/detail; native reads do not query or expose Google state.
- The additive PostgreSQL migration preserves existing v1 records and custom statuses, and seeds normal board statuses only when the status table is empty. The hosted app enforces its exact schema revision. The old v1 app will reject a v2 database: **do not run this migration against the deployed Preview in place**. Use an isolated synthetic database or branch to qualify the complete workspace, then use an explicit deployment switch; keep a matched v1 app/database pair for rollback. The optional `deploy/vercel/preview-workspace-read-grants.sql` grants only SELECT on the added tables to the existing restricted role.
- The parity fixture compares JSON from the existing SQLite ASGI app and hosted PostgreSQL app on the same IDs and synthetic values. It includes a parent and subtask, a fractional-duration saved plan, recorded work, a task review with rating, a skipped occurrence, a moved occurrence and an unmaterialized occurrence. It checks read-back via exact links, absence of workspace writes and no read-side materialization. A separate test checks fresh schema startup, and v1 → v2 upgrade, preservation of a custom status and rerunning the migration.

## Ordinary task create/read (#139, local qualification only)

This records the predecessor checkpoint. [Task management #140](../hosted-task-management-140.md)
now additionally qualifies properties/tags/hierarchy/statuses, guarded completion and empty-tree deletion
on the same opt-in local shell. Its additive capability, concurrency contract and grants supersede the
create-only restrictions below; broader hosted release qualification is still pending.

`create_hosted_app(..., workspace_ui=True)` serves the existing built React Tasks page at
`/tasks-preview` (`/tasks` redirects there) and enables `POST /api/tasks`. It reuses `TaskCreate`,
`Task`, the existing task service and generated client. PostgreSQL remains the only hosted store;
there is no SQLite fallback, startup migration or schema change in this slice. Creation needs
SELECT on the existing hosted tables and INSERT on `task`, not task UPDATE/DELETE or DDL rights. The current #140 transaction boundary additionally reserves
`hosted_timer_state` under its existing PostgreSQL row lock; that reservation needs UPDATE privilege.
The ordinary PostgreSQL create path does not issue the daemon's SQLite writer-lock UPDATE.
Migration credentials stay outside the runtime process.

The original #139 shell emitted `hosted-task-create-read`; #141 below replaces it with
`hosted-native-plans` and enables only the additional native planning destinations. At the #139
checkpoint, React retained the board,
search/filter, create editor and a read-only **View** of saved task fields. It hides editing,
status management/movement/dragging, deletion, subtasks, recurrence, scheduling, Outline, unrelated
navigation, Google, Assistant and Notifications. Shared timer controls are added by #144 below.
Ordinary title estimates, tags,
priority and description syntax remain native. Subtask/recurrence requests and hourly target-title
scheduling are refused before writes, not accepted as no-ops. Other workspace writers remain
unmounted except for separately listed slices below. No auxiliary fake-success endpoints are needed. Assets are restricted to the built
bundle and appearance/dialog helpers, with resolved-path containment checks.

[#148](hosted-reviews-148.md) extends this same local-only flag with Task details and Revision
(task/day reviews and scoped scales/ratings). The preceding #139 boundary and check counts describe
its original slice, not the current combined capability. Other task edits remain unavailable.

This flag is **not a hosted release capability**: combining it with `preview_origin` is refused,
and the Vercel entrypoint is unchanged/API-only. Bind the qualification process to loopback only;
this slice adds no authentication and must not be exposed to the internet. Cloud Preview and
Production, broader task editing, multi-device recovery, full Calendar integration, Preferences
persistence and owner acceptance remain unqualified. Lost create acknowledgments are not idempotent receipts;
the retained editor blocks uncertain writes rather than claiming exactly-once creation.

### Reproduce the disposable qualification

Use a new private directory and independent Docker container/port; never use personal settings or
storage. The test fixture enforces the dedicated loopback `tt_spike`/`tt_test` target and gives each
test its own migrated schema and restricted SQL login. The browser test launches only its own
loopback processes, replaces the server process, and closes its isolated Chromium profile. It
requires Playwright plus Chromium; `TIMETRACE_TEST_CHROME` can select an installed executable
(default `/opt/google/chrome/chrome`). The optional `uv --with` dependency does not change the lockfile.

```bash
scratch="$(mktemp -d -t timetrace-task139.XXXXXX)"
chmod 700 "$scratch"
export TIMETRACE_DB_FILE="$scratch/unused.sqlite"
export TIMETRACE_IDLE_DETECTION_ENABLED=false TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED=false
export LANGSMITH_TRACING=false
container="tt-task139-$(basename "$scratch")"
docker run -d --name "$container" -e POSTGRES_USER=tt_test \
  -e POSTGRES_PASSWORD=synthetic-only -e POSTGRES_DB=tt_spike \
  -p 127.0.0.1::5432 postgres:17-alpine
# Wait for pg_isready in this container before running tests.
until docker exec "$container" pg_isready -U tt_test -d tt_spike; do sleep 1; done
port="$(docker port "$container" 5432/tcp | cut -d: -f2)"
export TIMETRACE_SPIKE_POSTGRES_URL="postgresql+psycopg://tt_test:synthetic-only@127.0.0.1:$port/tt_spike"
uv sync --extra hosted
(cd frontend/agenda && npm ci && node scripts/generate.mjs --check && npm run check && npm run build)
TIMETRACE_TASK_BROWSER=1 uv run --with playwright python -P -m pytest -q \
  tests/test_hosted_task_create.py tests/test_hosted_workspace_reads.py tests/test_postgres_spike.py \
  tests/test_hosted_vercel_preview.py tests/test_tasks_api.py tests/test_task_service.py \
  tests/test_task_quick_edit_api.py tests/test_react_tasks_preview.py tests/test_task_details.py tests/test_inline_parser.py
(cd frontend/agenda && npm test)
docker rm -f "$container"  # only this disposable container; no shared/personal storage cleanup
```

Checked locally: 71 focused Python tests (including the real browser roundtrip), 80 frontend
contract/unit tests, generated-client check, TypeScript check and Vite build passed. The browser
created a native task with title/estimate/tags/priority/description/category, reopened the same ID
and values after reload and actual process replacement, observed exactly one POST, and reported
no page errors or failed HTTP responses. The role was denied UPDATE, DELETE and CREATE TABLE;
a role without INSERT got a visible 503 and no saved task. Existing datetime serialization and
field-alias warnings remain; this is not a full-suite or whole-app/cloud qualification.

## Supported Preferences checkpoint (#151)

The [hosted Preferences slice](hosted-preferences-151.md) persists appearance/Calendar/reporting
zone/week-start values with authoritative bootstrap and stale-write checks. Its initial checkpoint
served Tasks and Preferences; integration with the sibling slices below preserves their qualified
pages/guards and adds saved view/week/slot/density consumption to native Calendar. Statistics and
Weekly pages remain unmounted. This supersedes the earlier Preferences-persistence limitation for
the local shell, not its release/cloud restrictions. See the contract for exact proof and migration
ordering after the frozen integrated schema merge head.

## Native plans (#141, local qualification only)

Hosted Calendar uses the shared collapsed **Timers** panel and a compact planning toolbar above
its full-width grid. Opening the panel reveals the hosted timer and task launcher; unresolved timer
review can still reveal it. Daemon-only assignment and Focus controls are not mounted here. Hosted
Agenda retains its inline timer workspace. The native plan browser test checks desktop grid geometry
and opening and closing the timer panel alongside the existing scheduling round trip.

The opt-in workspace now adds native Calendar/Agenda scheduling, exact-link reopening,
revision-checked current-schedule edits and consented **Remove schedule** with linked work kept.
See [the capability boundary, migration order and focused evidence](hosted-native-plans.md).
The #139 checkpoint above remains historical evidence; task edits and recurrence are not enabled
by #141. The same local-only flag still cannot be combined with a cloud Preview origin.

## Native recurring plan edits (#142, local qualification only)

Existing native series now appear in the same Calendar/Agenda shell. The existing editor supports
single-occurrence move/resize and All future duration, plus exact consented occurrence skips. Shared
planning reservations, original UTC anchors, stale tokens, recorded intervals and removal receipts stay
authoritative. See [the boundary and focused real-PostgreSQL evidence](hosted-recurring-plans.md).
Native task recurrence setup remains unavailable and needs a follow-up ticket for #138 release
qualification; existing-series fixtures/import are setup, not proof of that missing workflow.

## Shared timer controls (#144, local qualification only)

The same `workspace_ui=True` Tasks shell now also emits
`timetrace-timer-controls: start-pause-resume`. It mounts the existing `TimerWorkspaceProvider`,
`TaskToTime` and `ActiveTimers`, not a separate timer screen or an unfinished Agenda page. Those
same components remain the Agenda reuse seam when its hosted workflows are qualified. The local
SQLite UI keeps its original controls and ranking.

- Start an exact saved task or an independent unassigned timer. Starting a task with an unfinished
  timer selects it without changing its state, buffered intervals, task or association. Selecting
  another timer is browser-local navigation, not Pause or reassignment; timers may run in parallel.
- Hosted `POST /timers/{id}/pause` and `/resume` require an explicit ID and current revision.
  They reuse the existing transition/receipt funnel. PostgreSQL locks the singleton JSONB generation
  for mutations and commits the new state and finalized receipt together. Stale competing controls
  return `409 revision_stale`; same-operation retries return the exact receipt, while a changed
  payload with that operation ID returns `409 operation_payload_mismatch`.
- `GET /timers` reads one committed JSONB generation using plain PostgreSQL MVCC SELECT. It does
  not reconcile or mutate state and needs no UPDATE grant. SQLite file readers retain their locks.
  Timer writes need the existing timer runtime grants: SELECT, UPDATE on `hosted_timer_state`, and
  INSERT/UPDATE on `mutation_operation`. Direct Stop additionally retains INSERT on `session`.
  No schema change, migration, frozen-revision edit or broader task grant is needed.
- The original #144 task search adapted the complete native task registry without claiming
  schedule/recent-work or fuzzy parity. [#161's follow-on](../hosted-task-launcher-161.md) replaces
  that adapter with the real bounded `/api/tasks/launcher` contract on PostgreSQL: exact/prefix/
  literal/fuzzy tiers, real schedule and recent recorded-work context, and explicit selection.
  SQLite remains unchanged. Its synthetic API/built-browser, generated-cache migration/import,
  representative latency and substantial storage/write amplification evidence are recorded
  separately; remote/cold latency, Neon quotas and final-candidate release qualification remain gates.
- Reviewed Stop is **not implemented here**: Stop/review, corrections, notes, plan links, idle,
  discard and focus controls are absent with an explicit unavailable notice. Their unsupported
  writers stay unmounted. The existing direct unlinked Stop API and receipts are unchanged and
  regression-tested; it is not substituted for reviewed Stop (#145). No server/browser inactivity
  observation or daemon runtime is introduced.

Qualification uses a dedicated loopback PostgreSQL 17 container, synthetic schemas, a restricted
runtime role, actual built React and two independent Chromium profiles. The browser creates two
similarly named tasks, verifies full task IDs, observes Pause/Resume from the other online client,
selects without writes, starts an independent unassigned timer, and reloads **both** profiles after
terminating/reaping the first server and launching a different process. Exact state, segment IDs,
endpoints and seven finalized operation receipts survive; no SQLite/timer file is created, no
completed work is manufactured, and no page errors or failed HTTP responses occur.

Public API coverage also races same-task Starts, independent unassigned Starts and stale Pauses;
checks a SELECT-only reader against concurrent committed revisions; drops Pause/Resume responses
at the ASGI boundary; and rejects each transition's receipt at commit before retrying. These are
explicit synthetic faults, not fabricated successful API/browser results.

Using the disposable setup above, reproduce the focused timer qualification with:

```bash
(cd frontend/agenda && node scripts/generate.mjs --check && npm run check && npm run build)
TIMETRACE_TIMER_BROWSER=1 TIMETRACE_TASK_BROWSER=1 uv run --with playwright python -P -m pytest -q \
  tests/test_hosted_timer_workspace.py tests/test_postgres_spike.py tests/test_hosted_workspace_reads.py \
  tests/test_hosted_task_create.py tests/test_hosted_vercel_preview.py
# These fixture-driven SQLite tests deliberately exercise synthetic idle observations, not OS idle.
TIMETRACE_IDLE_DETECTION_ENABLED=true uv run python -P -m pytest -q \
  tests/test_multiple_timers.py tests/test_timer_plan_context.py tests/test_stop_review_67.py \
  tests/test_task_launcher.py tests/test_tasks_api.py
node --test tests/test_multiple_timer_control.cjs tests/test_task_launcher.cjs \
  tests/test_react_timer_recovery.cjs tests/test_react_stop_recovery.cjs
(cd frontend/agenda && node --test tests/hosted-task-registry.test.ts tests/activity-transport.test.ts \
  tests/timer-display.test.ts tests/agenda-keyboard.test.ts)
```

Checked locally: 42 hosted/API/browser tests; 78 focused SQLite tests; 39 shared-controller/launcher
Node tests and 8 focused frontend tests; generated-client check, TypeScript, Vite build, scoped Ruff
and whitespace checks passed. Existing datetime/alias warnings remain. The red checkpoints were
Pause returning 404, the built shell missing Active timers, and a SELECT-only list returning 503.
An initial combined run timed out; its task-only role failure exposed the read-lock defect fixed
above, and its SQLite idle fixture failed under the globally disabled idle setting. The separate
final focused commands pass with the documented environments. Full suites, cloud Preview, physical
devices, broader/imported timer data, auth and whole-app acceptance were not run or qualified.
No deployment, issue mutation, personal data or provider calls accompany this local slice.

## Local all-day events (#143)

The opt-in local workspace also serves `/all-day-events-preview`, reusing the existing React
all-day list/editor and authoritative `AllDayEventService` through the real `/all-day-events`
routes. The shared capability shell composes these events into native Calendar/Agenda as well, without Google providers.
The default hosted API and deployed Preview remain unchanged/API-only. See the
[qualification receipt and migration ordering](hosted-all-day-events-143.md) for the additive
`0003_all_day_143` schema, restricted-role grants, built-browser checks and explicit release limits.
## Habits edit/log/progress (#149, local qualification only)

The same `workspace_ui=True` opt-in now serves `/habits-preview` (`/habits-view` redirects)
with the existing React Habits editors, explicit per-day Save/Clear, delete confirmation,
Reminders metadata and Progress inspector. Only this local opt-in mounts `/habits` and its
native definition/log/stats routes. The default hosted/Preview API still has no Habits routes or
browser shell. On the original branch, `hosted-habits` suppressed Google/timer providers, Assistant, Notifications and
unavailable navigation. Stored reminders are metadata, **not notification delivery**; the page
says so. The loopback/authentication/cloud restrictions above remain unchanged.

### Local dates, history and duplicate semantics

- React sends its calendar day as optional `effective_from` on definition create/update. Both it
  and log `date_str` require a real, exact `YYYY-MM-DD`; no UTC slicing or database timezone
  conversion is involved. Legacy callers omitting `effective_from` retain the server-day default.
  This additive field is in the generated daemon contract, not a second hosted schema.
- A target change upserts only the effective day's target entry. Other days' targets and saved
  log outcomes/notes are untouched; editing today's definition does not reclassify old logs.
  An explicit numeric log write derives completion from the target effective on that log date.
  Before all known history, it uses the earliest recorded target (matching the chart); only
  imports with no history use the definition's current target. Zero remains Pending.
- Hosted mutations lock the parent habit through commit, including absent daily rows and delete.
  PostgreSQL enforces unique `(habit_id, date_str)` and `(habit_id, effective_from)` keys.
  Repeating an absolute `set_value`/boolean result updates the same log ID; simultaneous deltas
  are serialized without lost increments. **Delta requests remain additive, not replay-safe.**
  There are no habit operation receipts or exactly-once/ambiguous-create guarantees. After an
  unknown response, read/check the saved record before retrying. Distinct-habit creates are not
  deduplicated by name. SQLite has unchanged schema and sequential upsert behavior; the new
  concurrency/uniqueness qualification is PostgreSQL-only.
- Clear removes only the chosen habit/day; deleting a definition explicitly removes its logs
  and targets. The existing list window (365 days), stats' latest 30 logged dates and UI coverage
  warnings remain unchanged; outside-window absence is not evidence that no record exists.

### Forward migration ordering and runtime privileges

The frozen `0001_hosted_timer_slice` → `0002_hosted_workspace_reads` revisions are unchanged.
This branch adds `0003_hosted_habits149` **after 0002**, then requires that exact revision. It
creates only `habit`, `habitlog`, `habitgoalhistory`, indexes and daily uniqueness constraints;
it rewrites no existing tasks, plans, work or history. Use explicit `migrate_hosted` before
starting the candidate; startup never performs DDL. As other slices integrate, order/merge new
unreleased revisions explicitly; do not modify the frozen revisions, stamp over a failed
upgrade, or migrate the deployed v1 pair in place. Destructive downgrade remains refused.

The local test runtime role has SELECT on hosted tables, INSERT on `task` (the #139 grant),
and SELECT/INSERT/UPDATE/DELETE on the three habit tables only. `FOR UPDATE` requires habit
UPDATE privilege even for logging. Migration/admin credentials are not used by the API process.
The fixture denies DDL and task UPDATE; revoking habit UPDATE returns a visible safe 503 without
changing the habit, targets or logs. No deployment grants/entrypoint change is included here.

### Reproduce and bounded evidence

Use the isolated directory/container/URL setup above (choose your own container/ports). Build the
actual bundle first, then run only the focused slice checks:

```bash
(cd frontend/agenda && npm ci && npm run generate && node scripts/generate.mjs --check && npm run check && npm run build)
TIMETRACE_HABITS_BROWSER=1 TIMETRACE_TASK_BROWSER=1 uv run --extra hosted --with playwright python -P -m pytest -q \
  tests/test_hosted_habits.py tests/test_hosted_habits_browser.py tests/test_habit_cards_api.py \
  tests/test_react_habits_preview.py tests/test_hosted_task_create.py tests/test_hosted_workspace_reads.py \
  tests/test_hosted_vercel_preview.py tests/test_postgres_spike.py
(cd frontend/agenda && node --test tests/local-day.test.ts)
```

TDD: the initial local-day/history tests failed on SQLite (ignored effective dates) and PostgreSQL
(unmounted Habits). Current focused run: **71 Python passed**, including both real Habits browser
cases and the existing Tasks browser regression; **3 local-day Node tests passed**. Generated
contract, TypeScript, Vite build, scoped Ruff and whitespace checks passed. The final rerun reported five existing task datetime
serialization warnings; an earlier run also reported the existing field-alias warning class.

Each Habits browser uses a restricted runtime role, actual built React and real FastAPI/PostgreSQL,
with no fake API responses. LA's UTC/local day mismatch and DST transition, and Kiritimati's
UTC/local year mismatch, exercise create/edit target dates, historical logs, exact absolute retry
identity, visible 50% progress, target progression, reload and actual server process replacement.
Each observes exactly five intended browser writes, zero page errors/failed HTTP responses, only
same-origin traffic and no SQLite file. API tests additionally cover Boolean result upsert/Clear,
invalid dates, no-history/earliest-history fallback, concurrent increments/target changes, direct
SQL daily uniqueness with distinct row IDs, restricted-role refusal, fresh migration and preserved
pre-Habits workspace upgrade with migration rerun. SQLite habit API regressions pass with the
approved historical-target correction (explicit old-day writes no longer use today's target).

Full Python/JS suites, physical devices/accessibility, private Preview/auth/denial/cold-function,
Neon, import/restore/rollback and owner acceptance were **not run** for #149. This is local slice
qualification, not completion of #138/#155–158 or approval for Production/personal-data cutover.

## Exact Task Details editing (#179)

Calendar Planning **Edit** opens the existing Task Details properties for the full task ID and
retains the Calendar return context. Standalone Details and the retained inspector share the same
editor. Hosted editing is available only with the task-management capability. The exact task,
status options and hierarchy must agree on the #140 workspace ETag; accounting and review reads
are display data, not a basis for a task write. Task changes, parent/subtask actions, deletion and
explicit schedule clearing use the existing hosted guarded endpoints. Completion clears use the
revision from the status acknowledgment, never from a later refresh. Native plans and recorded
work remain protected. Hosted title scheduling and the session-review requirement control remain
unavailable. The subsequent [#180 Outline restoration](#tasks-outline-and-retained-inspector-180)
uses this same guarded editor.

A stale rejection leaves the draft in place. Refresh only reads; if saved and draft edits overlap,
compare the saved values before keeping or discarding the draft. An unconfirmed write pauses new
actions until the user checks the saved task and explicitly allows new actions. A matching readback
becomes the saved baseline, not a durable operation receipt or evidence of which client wrote it.
Readback cannot recover a lost completion prompt and never replays a write. The SQLite editor
retains its local scheduling, review and write contract.

The opt-in built Chromium checks are in `tests/test_hosted_task_detail_179_browser.py`. They cover
Calendar handoff at desktop and phone widths, saved properties and parent after replacement-server
readback, stale conflict, typing during an acknowledged save, lost acknowledgment plus failed and
successful recovery reads, protected completion/deletion, and a SQLite task edit with an independent
review draft. These are local
synthetic checks, not whole-app #156 qualification or Preview acceptance.

## Tasks Outline and retained inspector (#180)

Hosted Tasks uses the regular Outline selector, ancestor context for matching descendants and
exact `selected` UUIDs on deep links. View and search history restore with Back/Forward without
replacing the retained inspector. Its properties, hierarchy, own history and review reuse the
Task Details workspace; there is no separate hosted editor or legacy writer. The existing
capability gates for task actions and the hosted schedule/work protections remain in force.

The paired opt-in tests in `tests/test_hosted_tasks_outline_180_browser.py` use built Chromium
on isolated SQLite and restricted PostgreSQL at desktop and phone widths. They cover layout,
focus, exact reload and history, draft-aware selection and departure, independent review drafts,
and one exact task update read back after server restart. This is local synthetic qualification,
not private Preview, physical-device or deployment evidence.

## Full-app acceptance before release

| Area | Hosted acceptance still required |
| --- | --- |
| Tasks and task details | Create/edit/status/subtask/delete and review/rating workflows; honor explicit completion policy and links; prove stale or competing writes do not remove plans or history. |
| Agenda and Calendar | Read and edit native plans and all-day events; recurring overrides/skips and scope changes; manual recording, reviewed Stop, exact corrections, associations, exports, and interrupted-save recovery. |
| Timers and Focus | Timer handoff across two online devices, exact receipts, actor-visible conflicts, restarts/cold starts, pause/resume, idle/focus behavior within the hosted scope. |
| Habits, Revision, Weekly Review, Goals, Preferences | End-to-end edits and reloads with seeded date, timezone and target/cap fixtures; no fallback to SQLite or background host activity. |
| Statistics and exports | Structured report editing and saved dashboards, comparison/attribution, overlapping work, local midnight and DST, full results and representative export sizes. |
| Browser and safety | Existing React shell and routing, owner access and signed-out/unrelated denial, phone and desktop workflows on the hosted Preview, retries with connection loss (not offline recording), and no private data in logs or caches. Verify deferred controls, deep links, indirect SQL dispatch and daemon/provider runtimes are unavailable using [#154's E1–E8 matrix](hosted-release-dispositions.md#fail-closed-and-ui-absence-acceptance-matrix). |
| Release rehearsal | Import and validate a disposable SQLite copy, preserve IDs/times/links/history, restore an encrypted backup into isolation, verify rollback and quota/latency on representative use. Only then consider Production and a separately approved personal-data cutover. |
