# Hosted structured Statistics (#152)

Supporting local qualification for [#152](https://github.com/sinsenti/TimeTrace/issues/152)
under [#138](https://github.com/sinsenti/TimeTrace/issues/138). This is not a cloud deployment,
owner acceptance, personal-data import or release authorization.

## Boundary

The existing opt-in loopback `create_hosted_app(..., workspace_ui=True)` shell enables the existing
React Statistics page at `/stats-preview` (`/stats` redirects), including desktop/mobile navigation,
named dashboard/widget CRUD, ordering, Overview/reset, structured previews and comparisons.
Default hosted/cloud entrypoints do not mount dashboard, capabilities, batch or export routes.
The shell retains its prohibition on combining `workspace_ui` with `preview_origin`.

Reporting consumes the authoritative saved #151 reporting timezone and week start, not the device
or deployment timezone. Calendar's device timezone remains separate. Queries reuse QueryService
and the structured compiler, selecting PostgreSQL time, boolean, string and union fragments rather
than translating arbitrary SQL. SQLite's existing accounting and SQL sandbox remain unchanged.

- Whole intervals are selected/bucketed by local **start** day, including midnight/DST crossings.
- Existing stored-session duration is not reclassified as explicit performed work. Explicit recorded
  task time unions per task; elapsed time unions across tasks; unassigned time sums full records.
  These are not additive components. Existing metadata and overlapping/non-additive labels remain.
- Fan-out and split-evenly retain their existing accounting domains, including allocation before tag
  filtering without redistributing hidden shares. Existing recorded-work restrictions (bounded
  ranges, no gap filling/period baselines) still apply; supported stored-session/task comparisons
  retain previous-period, same-period-last-year and custom ranges and NULL/empty group identities.
- Raw SQL execution/schema routes are absent even when the daemon SQL flag is enabled. Saved SQL
  definitions are retained but never executed by dashboard data, independently blocked by the React
  loader/editor, and refused on create/update (including stale metadata-only edits). Deletion remains
  possible. No local SQLite SQL flag/sandbox behavior was changed.

## Complete per-widget JSON export

The hosted-only `POST /analytics/query/export` accepts the existing structured query/context contract.
React's **Export complete JSON** reruns the query rather than downloading a display preview. The
response includes the exact requested query, effective context, explicit 2000-row-per-period bound,
current rows/comparison metadata, and complete independent baseline rows (including baseline-only
categories). It uses one repeatable-read snapshot and measurement cutoff. Neither current nor baseline
may be truncated: exceeding either bound returns HTTP 400 `report_export_too_large` and no file.
At the bound, all 2000 rows export. Display previews retain their requested limit and explicit truncation
notice; a truncated comparison baseline also produces a warning. This is not a CSV or dashboard-wide
export; Calendar Markdown export belongs to #153.

Hosted bounded date windows are limited to 400 inclusive local days (including gap filling), query rows
to the existing 2000 maximum, and batches to the existing 40 queries. PostgreSQL report statements have
a five-second transaction-local timeout. All-time structured aggregates remain available with row and
time bounds; large requests can fail explicitly rather than silently produce a complete-looking file.
Dashboard execution isolates per-widget errors with savepoints and safe hosted diagnostics.

## Schema, locking and permissions

New forward-only hosted revision `0006_statistics_152` follows frozen `0005_focus_goals_150` and adds
`dashboard`/`dashboardwidget` with the existing model contract, unique slug, FK/cascade and indexes.
No frozen or SQLite migration changes. Startup checks the new head; migration remains an explicit
operator action. A fresh schema and an upgrade from seeded 0005 are tested, including rerunning migration
and reopening the exact preserved task through HTTP.

After migrating a **separate synthetic target**, runtime needs SELECT/INSERT/UPDATE/DELETE on these
two tables, in addition to the already-qualified grants. It needs no DDL/migration credentials. Overview
uses the existing first-read service seeding (and therefore INSERT privilege); no application startup
migration or SQLite fallback is introduced. Dashboard writes/initial seeding serialize slug/position/
reorder decisions with a dedicated transaction-scoped PostgreSQL advisory lock, separate from the
shared plan/timer lock. Existing non-receipted report writes retain the React uncertain-ACK recovery
flow; this is not revision-based dashboard conflict detection or exactly-once transport.

## Focused evidence and reproduction

Use the existing disposable PostgreSQL recipe in `hosted-workspace-parity.md`, with your own container,
loopback port, private scratch `TIMETRACE_DB_FILE`, and the `hosted` extra. Never use personal storage.
Build the actual UI before the browser tests. PostgreSQL tests create/drop their own unique schemas
and restricted runtime roles. Browser tests launch/stop only their own loopback server subprocesses.

```bash
(cd frontend/agenda && npm ci && npm run generate && npm run check && npm run build)
TIMETRACE_PREFERENCES_BROWSER=1 uv run --extra hosted --with playwright python -P -m pytest -q \
  tests/test_hosted_statistics_152.py tests/test_hosted_statistics_152_browser.py \
  tests/test_dashboards_api.py tests/test_analytics_query_service.py \
  tests/test_query_comparison_identity.py tests/test_query_date_validation.py \
  tests/test_recorded_work_widgets.py tests/test_unassigned_recorded_time.py \
  tests/test_sql_query_service.py tests/test_hosted_preferences_151.py \
  tests/test_postgres_spike.py tests/test_hosted_workspace_reads.py
(cd frontend/agenda && node scripts/generate.mjs --check && npm run check && npm run build)
```

TDD failures observed before fixes: missing dashboard schema/API, missing export route, unsupported
PostgreSQL structured queries, plan-comparison SQL, typed boolean predicates, and stale SQL-widget
metadata writes. Browser's initial missing Statistics navigation failed before enablement. Later
probe corrections fixed a Picker accessible-name selector, a Playwright callback binding, and explicitly
closed the existing mobile Actions popover before clicking a covered card; they are not product fixes.

The built browser saves/edits/reopens a named structured widget, reloads and actually replaces the
server, and downloads literal nonzero current/baseline/delta values with saved Los Angeles/Sunday
context from a Tokyo device. The same flow runs at 1280px and 390px. A separate real 2001-category
fixture shows preview truncation, explicit export refusal and **no download**, then verifies retained
SQL never requests execution and cannot be saved. No provider/SQL response fakes are used.
Public HTTP cases cover 2000/2001 rows in either period, baseline-only groups, all comparison modes,
NULL/empty identities, spring/fall DST, midnight whole intervals, tag attribution, per-task/elapsed/
unassigned overlap, plan comparisons, advertised supported dimensions, request bounds, concurrent
slug/position allocation and migration/replacement persistence. Existing SQLite/SQL regressions are
run separately from PostgreSQL fixtures.

Final focused combined run: **137 Python tests passed** (including 17 new public HTTP cases and
three built Chromium cases), with 1232 SQLite datetime/Pydantic warnings on the committed implementation. **14 focused Node
cases**, generated-client check, TypeScript, Vite build, scoped Ruff/format and whitespace checks pass.
The parent must independently review the exact final commit; these checks are not whole-app acceptance.

Final-candidate full Python/JS suites, whole-release parity, private cloud authentication/denial,
cold functions, import/restore/rollback, real devices/accessibility and owner acceptance remain unrun.
The parent owns independent review and final integration/release gates. No push, issue mutation,
provider call or cloud operation is part of this slice.
