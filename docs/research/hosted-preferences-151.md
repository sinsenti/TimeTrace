# Hosted workspace Preferences (#151)

Supporting implementation/evidence for [#151](https://github.com/sinsenti/TimeTrace/issues/151)
under [#138](https://github.com/sinsenti/TimeTrace/issues/138). The
[#154 disposition contract](hosted-release-dispositions.md) remains the release boundary.
This is **local disposable PostgreSQL qualification**, not Preview deployment or owner acceptance.

## Current integrated local candidate

The checkpoint `f823fac0` was qualified against the original Tasks-only baseline. Its integration
with `8cca2028` preserves the already-qualified native Calendar/Agenda/date-only, Revision, Habits
and Tasks timer capabilities and their guards, while requiring successful authoritative Preferences
bootstrap **before** those pages/providers mount. Preferences is added to desktop/mobile navigation;
Statistics, Weekly, Focus and all excluded providers/actions remain unavailable. This composition
supersedes the initial Tasks/Preferences-only navigation described below, not the cloud restrictions.

The integrated hosted planning container now consumes the saved Calendar view, week start, slots,
density and initial-scroll intent rather than hardcoded Day/Monday/15-minute values. The actual built
Calendar is checked after save/reload/server replacement: Sunday week starts `2090-04-30`, slots are
30 minutes, density computes to 28px per slot (56px/hour), and appearance remains dark. Existing
Calendar/Agenda plan, Habits, Revision and timer workflows are exercised with their existing real
PostgreSQL/browser probes; no provider or deferred page was enabled to make tests pass.

## Initial checkpoint supported boundary

The existing opt-in `create_hosted_app(..., workspace_ui=True)` shell now serves Tasks and
Preferences (`/settings-preview`, with `/settings` and `/settings/ai` redirecting there). Only those
pages are navigable. Category/hash/callback/Assistant deep links cannot mount Google, AI behavior,
Providers or Assistant. An informational notice describes their hosted omission. No Google,
Assistant, SQL, inactivity, native notification or unattended controls/requests are added. Default
hosted and cloud entrypoints do **not** enable this shell or its Preferences endpoints; combining
`workspace_ui=True` with `preview_origin` still refuses startup. Bind only to loopback: this local
qualification shell does not supply authentication.

`GET /api/workspace/capabilities` advertises only supported Preferences and explicitly denies
Google, Assistant, SQL and daemon capabilities. A marked shell does not mount a page/provider until
that response and a complete Preferences read succeed. Failure, missing capability fields or an
incomplete Preferences response shows a closed workspace with explicit read-only Retry. Browser
storage cannot activate a capability.

`GET /api/workspace/preferences` returns `{revision, preferences}`;
`PUT` takes the same complete shape. FastAPI rejects extra/invalid/missing fields (422), and the
service atomically compares the revision (409 on stale writes). Permission/database failures are
503, not successful no-ops. Responses are private `no-store`. Saves are explicit, with no background
write or retry. Failed/unconfirmed saves retain edits; Cancel/reload explicitly reads authoritative
values. A lost acknowledgement requires reading before retrying; this is not an operation-receipt or
exactly-once protocol. Another open tab retains its draft and sees a conflict on stale Save.

| Stored field | Default / meaning |
| --- | --- |
| `appearance`, `lightTheme`, `theme` | Light, Refined Archive, Midnight; existing manual appearance/treatment/palette choices. Explicit domain colors remain untouched. |
| `defaultView` | `auto` (remember last browser view); Day/3-day/Week/Month supported. |
| `firstDayOfWeek` | Monday (`1`); Sunday (`0`) also supported. Shared Calendar and report request context. |
| `slotDuration` | `auto` (remember last browser slot); 15/30/45/60 minutes supported. |
| `calendarDensity` | 88 px/hour; 56/72/88 supported. |
| `autoScrollNow` | True; existing Calendar initial-scroll intent. |
| `reportingTimezone` | **UTC**, explicitly selected IANA zone; never inferred from the deployment host or device. |

Supported saved values override stale browser-local values in the shared settings reader without
writing/importing local storage. Browser remembered view/slot and other local-only values are not
workspace Preferences. Immediate local-only navbar appearance controls are omitted from this shell;
hosted appearance uses the explicit Preferences Save. A fresh device reads the same saved values.
The local daemon retains its existing browser-owned preferences, appearance controls, Google/AI
editors and explicit idle side effect; local unknown stored hosted-zone keys cannot change its
reporting request context.

**Calendar timezone remains the device timezone.** Reporting timezone is separately labeled; changing
it does not move plans, reinterpret stored UTC timestamps, reclassify performed work or rewrite
historical/frozen goal reporting contexts. PostgreSQL structured reports validate and honor the
requested IANA zone using the existing bound compiler parameter, defaulting to UTC when omitted.
SQLite keeps its historical daemon-zone fallback/warning unchanged. Session buckets remain based
on the local calendar day of session **start**.

## Migration and least privilege

The hosted-only revision `0003_preferences_151` now follows frozen `0004_hosted_workspace_merge`
(which joins the three sibling additions after `0002_hosted_workspace_reads`) and creates/seeds a single `workspace_preferences` row (JSONB values, positive revision, singleton check).
The suffix includes **151** to avoid sibling-ticket collisions. Only this lane's unpublished
migration was linearized when integration advanced; its retained numeric filename is not ordering
authority: Alembic follows `down_revision`. No sibling/frozen revisions or SQLite schema/migrations
were edited. Apply this revision **before starting this candidate**; then grant
runtime `SELECT, UPDATE` on this table. It needs no INSERT/DELETE/DDL grants. Runtime tests retain
#139's task INSERT permission and read-only access to the other tables. Startup only checks the
schema; it does not migrate or seed data. No SQLite fallback exists.

Fresh schemas and upgrades from a real seeded 0002 schema are tested, including rerunning migration
and reopening the preserved task ID/title through HTTP. The existing v1-to-current read fixture also
runs. Existing cloud v1/v2 grant scripts and app/database pairs are intentionally unchanged: **do not
apply this migration in place to the protected Preview**. A separately qualified synthetic target,
new candidate grants, import/restore/rollback and deployment gates remain #155–158 work. A later
sibling migration must link after the then-current head, not edit this revision or stamp a database.

## Reproduction and bounded evidence

Use the isolated Docker/database/browser recipe in the
[workspace parity checklist](hosted-workspace-parity.md#reproduce-the-disposable-qualification),
with an independently named container and loopback port. Build the actual React app; install
Playwright only for the test invocation. With `TIMETRACE_DB_FILE` pointing into a fresh private
scratch directory and `TIMETRACE_SPIKE_POSTGRES_URL` selecting that disposable container:

```bash
(cd frontend/agenda && npm ci && node scripts/generate.mjs --check && npm run check && npm run build)
TIMETRACE_PREFERENCES_BROWSER=1 TIMETRACE_TASK_BROWSER=1 uv run --with playwright python -P -m pytest -q \
  tests/test_hosted_preferences_151.py tests/test_hosted_preferences_151_browser.py \
  tests/test_preferences_sqlite_151.py tests/test_hosted_task_create.py \
  tests/test_hosted_workspace_reads.py tests/test_hosted_vercel_preview.py tests/test_postgres_spike.py \
  tests/test_react_preferences_preview.py tests/test_analytics_query_service.py \
  tests/test_query_date_validation.py tests/test_query_comparison_identity.py
(cd frontend/agenda && node --test tests/hosted-preferences.test.ts tests/preferences-directory.test.ts \
  tests/calendar-context.test.ts tests/statistics-format.test.ts tests/weekly-comparison.test.ts tests/weekly-times.test.ts)
```

TDD failures were observed for absent storage/API, incomplete browser bootstrap being incorrectly
accepted, wrong PostgreSQL day bucketing, numeric coercion, incomplete PUT replacement,
host-dependent `localtime` zone acceptance and a late reload overwriting newer edits. Local client-schema
generation is also checked with the PostgreSQL driver explicitly unavailable. The corresponding implementation fixes passed. Before integration, bounded checks: **113 focused Python tests**
(including six new Chromium Preferences cases and the existing Tasks browser case), **17 focused
Node cases**, generated-client check, TypeScript, Vite build, scoped Ruff/format and whitespace checks.
Existing datetime serializer/SQLite adapter warnings remain.

The built browser saves supported values through real HTTP/PostgreSQL and verifies appearance and
form values after reload, actual server-process replacement and a separate fresh 390px browser
context with a different device timezone. A stale local idle setting and an actually open retained
Assistant state do not produce excluded requests. The ordinary save produces exactly one PUT,
with zero page errors/failed responses. Separate explicitly simulated HTTP failure/incomplete reads
prove closed bootstrap and retained drafts; two real clients prove stale-write conflict, and held
real read/write acknowledgements preserve newer edits. Restricted SQL roles prove failure instead of saved success without UPDATE privilege.

Downstream evidence is deliberately bounded: an actual saved HTTP read from a replacement app feeds
the shared React Calendar/reporting context functions, then the real PostgreSQL analytics endpoint.
A known `2000-01-04 00:30 UTC` interval buckets to `2000-01-03` in Los Angeles; Sunday context yields
the expected Calendar week range and report metadata. The initial checkpoint did not expose Calendar, Statistics or Weekly pages. The integrated
Calendar checks above now prove its actual grid view/week/slot/density and appearance consumption.
Automatic current-hour scroll timing still needs separate verification. Statistics and Weekly remain
unmounted: later integration must verify saved structured widgets/exports and Weekly contexts using
these values, including cross-view rendering and frozen epochs. No new partial report surface was
built just to claim those checks.

Full Python/JS suites, complete #154 E1–E8, physical devices/accessibility, private cloud/denial/cold
function tests, import/restore, Production, personal data and owner acceptance were **not run**.
No provider, issue mutation, push or cloud operation is part of this qualification.


### Post-merge validation

The resumed lane committed its safe checkpoint before merging `integration/hosted-release-73` at
`8cca2028` into its own branch. A focused API/SQLite/bootstrap/Tasks-browser/schema-convergence batch
passed **47 tests**, including upgrade from the frozen integrated merge head and preserved sibling
rows. The existing sibling probes are run with `TIMETRACE_PLAN_BROWSER=1`,
`TIMETRACE_HABITS_BROWSER=1`, `TIMETRACE_REVIEW_BROWSER=1` and `TIMETRACE_TIMER_BROWSER=1` on the same
owned disposable PostgreSQL container. An initial new Calendar assertion failed on the hardcoded
hosted container described above; its focused corrected run passed **8 tests**. The final combined sibling/Preferences batch passed **28 tests** (including real browser workflows)
after the Calendar consumer correction. These focused checks do
not replace the parent's pending final-candidate full suite.

## Independent review corrections

Independent review of `14220838` found three blockers that the earlier probes had missed. All were
reproduced before their fixes:

- An ordinary DOM without the workspace marker yielded `undefined !== null`, incorrectly entering
  hosted bootstrap. Both a document-stub test and a real disposable SQLite daemon/built-React smoke
  failed: the latter observed an unwanted `/api/workspace/*` request. Bootstrap now checks actual
  marker presence and normalizes its content separately. Unmarked SQLite Tasks and Browser
  Preferences render normally, issue no hosted-bootstrap requests and produce no page errors;
  unknown or content-less marked shells still fail closed.
- Visible hosted top-level Calendar links forced `view=timeGridDay`, defeating the saved starting
  view. The updated save/reload/restart probe failed against the actual link, rather than bypassing
  it with a bare URL. Only hosted top-level navigation now omits that forced view, preserving the
  date and leaving intentional plan/day handoffs unchanged. Clicking Calendar after saving Week
  now opens the real Week grid, including its saved Sunday boundary, slots and density.
- With saved `defaultView="auto"`, an explicit Month selection was lost after leaving and reopening
  Calendar (both 1280px and 390px probes returned Week). Explicit view selection now stores the
  browser-owned `lastSelectedView` using the existing local settings writer. Visible Tasks/Calendar
  navigation and reload preserve Month, without a Preferences PUT or any other HTTP mutation.
  An explicit date/Day URL still opens Day without replacing the remembered Month; the existing
  native-plan probes also follow the visible intentional Calendar/Agenda handoff links.

Final focused checks on these fixes: **38 Python tests** including the real SQLite React smoke,
eight hosted Preferences cases, two native Calendar/Agenda browser workflows, and API/SQLite
regressions; **21 Node tests** including four marker/document boundary cases. Generated-client,
TypeScript, built React, scoped Ruff/format and whitespace checks passed. The existing datetime
serializer warning remains. No full suite, cloud, issue mutation, push or personal-data operation
was performed. Independent re-review and the remaining release gates above are still required.

To reproduce with the same isolated setup and a newly built UI:

```bash
TIMETRACE_PREFERENCES_BROWSER=1 TIMETRACE_PLAN_BROWSER=1 uv run --with playwright python -P -m pytest -q \
  tests/test_hosted_preferences_151.py tests/test_hosted_preferences_151_browser.py \
  tests/test_preferences_sqlite_151.py tests/test_preferences_sqlite_151_browser.py \
  tests/test_hosted_native_plans_browser.py
(cd frontend/agenda && node --test tests/hosted-workspace.test.ts tests/hosted-preferences.test.ts \
  tests/preferences-directory.test.ts tests/calendar-context.test.ts tests/statistics-format.test.ts \
  tests/weekly-comparison.test.ts tests/weekly-times.test.ts)
```
