# Local PostgreSQL all-day events (#143)

Bounded qualification under [#138](https://github.com/sinsenti/TimeTrace/issues/138), not a cloud
release. No Preview/Production deployment, owner acceptance, personal import or full-suite result
is implied.

## Supported surface

`create_hosted_app(..., workspace_ui=True)` adds the existing all-day API router and serves
`/all-day-events-preview`. The small date-selected page reuses the shipped React
`LocalEventList`, `useLocalEvents` and all-day dialogs with the generated client. It supports
create, reopen, edit and delete, plus this/following/all recurrence scopes and the existing
shortening preview/confirmation. The server remains `AllDayEventService` and the date-only
recurrence engine; neither was forked or changed.

The shell emits `hosted-all-day-events`; this page does not mount Google or timer providers or
expose unsupported plan/work controls. It does not depend on #141's Calendar editor. Calendar
integration and the full hosted release capability/navigation are separate work. The default
hosted app does not mount these routes, and `workspace_ui` remains incompatible with
`preview_origin`. Run only on loopback: there is no authentication in this qualification shell.
No dummy Google, Calendar or other missing endpoints are supplied.

Dates are PostgreSQL `DATE` values, with an exclusive `end_date`. The UI's **Last day** is inclusive
and is converted using calendar-date arithmetic, not elapsed hours. Event aggregates/overrides/
skips live only in `local_all_day_event`; there are no task, plan, timer or recorded-work writes.
Existing revision compare-and-swap refuses stale/competing edits with 409. This is not a new
operation-receipt or lost-create-acknowledgment guarantee; uncertain creates must be reconciled
with a read before attempting a new create.

## Migration and integration ordering

- New forward revision **`0003_all_day_143`**, parent `0002_hosted_workspace_reads`, adds only
  `local_all_day_event` and its start-date index. The frozen `0001`/`0002` revisions are unchanged.
- `HOSTED_REVISION` and the required-table set advance together. Migrate an isolated synthetic
  candidate before starting its new app. Do not upgrade the deployed v1 app/database pair in
  place: the app enforces an exact revision, so old/new binaries are not interchangeable.
- If another integration slice adds a sibling revision, serialize the **new** revisions into one
  forward chain (or an explicit merge revision) and set the candidate's required head accordingly
  before migration tests. Do not rewrite frozen ancestors or stamp a target past a failed upgrade.
  This branch starts from integration `55f00724`; #143 itself needs no #141 schema/API dependency.
- Runtime needs SELECT on the existing hosted read tables and SELECT/INSERT/UPDATE/DELETE on
  `local_all_day_event`, USAGE on its schema, no schema CREATE or task/session mutation grants.
  Test roles are non-superuser/non-createdb/non-createrole/non-replication/non-bypass-RLS logins.
  Migration credentials stay outside the runtime. Existing frozen-preview grant scripts target
  their older schema; they are not deployment instructions for this candidate.
- Destructive downgrade refuses. Preserve a matching app/database backup; restoration and writes
  accepted after cutover remain separate release-rehearsal gates.

## Reproduce safely

Use the isolated Docker setup in [the Tasks qualification recipe](hosted-workspace-parity.md#reproduce-the-disposable-qualification),
with a fresh directory, independent container/random loopback port and the explicit
`TIMETRACE_SPIKE_POSTGRES_URL` (`tt_test` / `tt_spike`). Set absolute `TIMETRACE_DB_FILE` before any
TimeTrace import; no personal storage is used. Use a private `UV_PROJECT_ENVIRONMENT` for this
worktree. Each test migrates its own schema; the browser fixture creates its own restricted SQL
role, launches loopback Uvicorn processes and closes them afterward. Playwright and installed
Chromium are needed; `TIMETRACE_TEST_CHROME` overrides `/opt/google/chrome/chrome`.

```bash
uv sync --frozen --extra hosted
(cd frontend/agenda && npm ci && node scripts/generate.mjs --check && npm run check && npm run build)
TIMETRACE_EVENT_BROWSER=1 uv run --with playwright python -P -m pytest -q \
  tests/test_hosted_all_day_events.py
uv run python -P -m pytest -q tests/test_all_day_events_api.py \
  tests/test_hosted_task_create.py tests/test_hosted_workspace_reads.py \
  tests/test_hosted_vercel_preview.py tests/test_postgres_spike.py
(cd frontend/agenda && node --test tests/local-day.test.ts)
```

Without the explicit PG URL the database tests skip; without `TIMETRACE_EVENT_BROWSER=1` the
browser cases skip. Skipped tests are not qualification. Remove only the container/volume and
processes created for this run, not shared runtimes.

## Local evidence and remaining limits

Test-first API/migration tests failed against the starting revision (missing event table in the
runtime fixture and upgrade test), then passed after implementation. Browser probe development retained failures for
strict label/name locators; corrected accessible-role selectors passed without mocking HTTP.

`tests/test_hosted_all_day_events.py` exercises fresh migration and frozen-workspace upgrade with
preserved task/recorded-history rows; safe rerun; restricted-role CRUD; malformed dates and range
bounds; preview cancel/confirm; following/all changes retaining moved/skipped exceptions; stale
and competing writes; permission-denied writes with no partial state or false success.

The two real built-React browser cases use **America/Los_Angeles** and **Pacific/Kiritimati**, each
with an opposite-zone peer. They create a March DST-spanning multiday event, verify identical
labels through the last inclusive date and no event at the exclusive bound, edit/reopen/delete,
move/skip weekly occurrences, shift the following cadence without resurrecting exceptions,
restart the actual Uvicorn process, reopen exact persisted identities/revisions, cancel/confirm a
shortened series and remove it. Only event POSTs occur, no off-origin requests, page errors or
HTTP failures. Public Agenda and recorded-work reports remain unchanged while events exist and
after removal; persisted session/plan counts remain zero in the dedicated CRUD fixture. Existing
SQLite all-day migration/restart tests remain covered separately.

Checked locally: **55 focused Python tests passed**, with **4 existing datetime-serialization
warnings**, including both #143 browser cases and the existing Tasks browser restart case;
**3 local-day Node tests**, scoped Ruff/format, generated-client freshness, TypeScript and Vite
build passed. These are PostgreSQL 17 / desktop Chromium results, not provider checks. Full suites
were intentionally not run for this slice. Chromium desktop qualification is
not phone/accessibility/other-engine certification, authenticated Preview acceptance, import/
restore rehearsal, offline support, cross-device polling, or full Calendar workflow qualification.
