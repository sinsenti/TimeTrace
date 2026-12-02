# Full-app hosted Preview: parity checklist (#73)

The hosted Preview will reuse the existing React pages. Do not mount the SQLite daemon on Vercel, or expose an editor whose writes are not supported. The live `dev` Git deployment is still the protected synthetic v1 API (timers, receipts, and a bounded report). No real-data cutover, offline capture, or multi-user rollout is included. The [#154 release-disposition inventory and acceptance matrix](hosted-release-dispositions.md) records the candidate deferrals for Google Calendar, Assistant, raw SQL widgets and daemon/OS-only behavior, with actual route/UI seams and outstanding fail-closed checks. Supported interactive focus/in-app timer notices remain #150 work; they are not blanket-deferred with unattended/native delivery. The inventory does not establish full-app UI gating or acceptance; the bounded local-only #139/#141/#143/#144 capabilities below do not qualify those release gates.

## Workspace reads (v2, local qualification only)

- Hosted reads use the existing task, rating and Agenda response contracts. Board statuses, task list, task properties/tree/stats, task ratings, Agenda range and native plan/occurrence inspection are included. The default hosted API still excludes task/workspace writes, `/api/tasks/launcher`, local all-day events and browser assets. The opt-in local workspace below adds ordinary task create/read and #141's native plan writes and #143's all-day events with a bounded browser shell.
- Calendar keeps the distinction between recorded work, uncertain legacy entries, persisted native plans and live projected occurrences. A moved occurrence retains its original anchor, skipped occurrences stay absent, and the same projection identity can be opened directly. PostgreSQL uses a repeatable, read-only snapshot for the Agenda range and task totals/detail; native reads do not query or expose Google state.
- The additive PostgreSQL migration preserves existing v1 records and custom statuses, and seeds normal board statuses only when the status table is empty. The hosted app enforces its exact schema revision. The old v1 app will reject a v2 database: **do not run this migration against the deployed Preview in place**. Use an isolated synthetic database or branch to qualify the complete workspace, then use an explicit deployment switch; keep a matched v1 app/database pair for rollback. The optional `deploy/vercel/preview-workspace-read-grants.sql` grants only SELECT on the added tables to the existing restricted role.
- The parity fixture compares JSON from the existing SQLite ASGI app and hosted PostgreSQL app on the same IDs and synthetic values. It includes a parent and subtask, a fractional-duration saved plan, recorded work, a task review with rating, a skipped occurrence, a moved occurrence and an unmaterialized occurrence. It checks read-back via exact links, absence of workspace writes and no read-side materialization. A separate test checks fresh schema startup, and v1 → v2 upgrade, preservation of a custom status and rerunning the migration.

## Ordinary task create/read (#139, local qualification only)

`create_hosted_app(..., workspace_ui=True)` serves the existing built React Tasks page at
`/tasks-preview` (`/tasks` redirects there) and enables `POST /api/tasks`. It reuses `TaskCreate`,
`Task`, the existing task service and generated client. PostgreSQL remains the only hosted store;
there is no SQLite fallback, startup migration or schema change in this slice. Creation needs
SELECT on the existing hosted tables and INSERT on `task`, not UPDATE/DELETE or DDL rights.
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

## Native plans (#141, local qualification only)

The opt-in workspace now adds native Calendar/Agenda scheduling, exact-link reopening,
revision-checked current-schedule edits and consented **Remove schedule** with linked work kept.
See [the capability boundary, migration order and focused evidence](hosted-native-plans.md).
The #139 checkpoint above remains historical evidence; task edits and recurrence are not enabled
by #141. The same local-only flag still cannot be combined with a cloud Preview origin.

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
- Task search explicitly adapts the complete native `/api/tasks?status=all` registry and statuses
  for the shared launcher. It orders exact/prefix/literal-contains matches, then priority, title and
  full ID; only the displayed matches are limited to 20, and users can refine the search. No fake
  `/launcher` endpoint, schedule hints or recorded-hours evidence is returned. Schedule/recent-work
  ranking and fuzzy matching remain **outstanding integrated qualification**, not an accepted
  Production omission. The local launcher is unchanged. Representative registry size/latency remains
  a final-candidate gate.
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
