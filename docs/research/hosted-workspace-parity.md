# Full-app hosted Preview: parity checklist (#73)

The hosted Preview will reuse the existing React pages. Do not mount the SQLite daemon on Vercel, or expose an editor whose writes are not supported. The live `dev` Git deployment is still the protected synthetic v1 API (timers, receipts, and a bounded report). No real-data cutover, offline capture, or multi-user rollout is included. The [#154 release-disposition inventory and acceptance matrix](hosted-release-dispositions.md) records the candidate deferrals for Google Calendar, Assistant, raw SQL widgets and daemon/OS-only behavior, with actual route/UI seams and outstanding fail-closed checks. Supported interactive focus/in-app timer notices remain #150 work; they are not blanket-deferred with unattended/native delivery. The inventory does not establish full-app UI gating or acceptance; the bounded local-only #139 and #143 capabilities below do not qualify those release gates.

## Workspace reads (v2, local qualification only)

- Hosted reads use the existing task, rating and Agenda response contracts. Board statuses, task list, task properties/tree/stats, task ratings, Agenda range and native plan/occurrence inspection are included. The default hosted API still excludes task/workspace writes, `/api/tasks/launcher`, local all-day events and browser assets. The opt-in local workspace adds ordinary task create/read and the separately bounded [#143 all-day workflow](hosted-all-day-events-143.md); neither enables the full Calendar or Agenda editor.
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

The shell emits an explicit `hosted-task-create-read` capability marker. React retains the board,
search/filter, create editor and a read-only **View** of saved task fields. It hides editing,
status management/movement/dragging, deletion, subtasks, recurrence, scheduling, Outline, unrelated
navigation, Google, Assistant, Notifications and timer providers. Ordinary title estimates, tags,
priority and description syntax remain native. Subtask/recurrence requests and hourly target-title
scheduling are refused before writes, not accepted as no-ops. Other workspace writers remain
unmounted except for separately listed slices below. No auxiliary fake-success endpoints are needed. Assets are restricted to the built
bundle and appearance/dialog helpers, with resolved-path containment checks.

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

## Local all-day events (#143)

The opt-in local workspace also serves `/all-day-events-preview`, reusing the existing React
all-day list/editor and authoritative `AllDayEventService` through the real `/all-day-events`
routes. Its separate capability marker omits unsupported Calendar, Google and timer providers.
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
