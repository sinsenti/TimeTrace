# Hosted workspace Preferences (#151)

Supporting implementation/evidence for [#151](https://github.com/sinsenti/TimeTrace/issues/151)
under [#138](https://github.com/sinsenti/TimeTrace/issues/138). The
[#154 disposition contract](hosted-release-dispositions.md) remains the release boundary.
This is **local disposable PostgreSQL qualification**, not Preview deployment or owner acceptance.

## Supported boundary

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

The new hosted-only revision `0003_preferences_151` follows `0002_hosted_workspace_reads` and
creates/seeds a single `workspace_preferences` row (JSONB values, positive revision, singleton check).
The suffix includes **151** to avoid sibling-ticket collisions. No frozen revisions or SQLite
schema/migrations were edited. Apply this revision **before starting this candidate**; then grant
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
generation is also checked with the PostgreSQL driver explicitly unavailable. The corresponding implementation fixes passed. Bounded final checks: **113 focused Python tests**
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
the expected Calendar week range and report metadata. Calendar, Statistics and Weekly **pages are
not exposed or claimed end-to-end qualified** by this slice. Their later integration must verify
actual grid density/slot/scroll/week behavior, saved structured widgets/exports and Weekly contexts
using these values, including cross-view rendering and frozen epochs. No new partial report surface
was built just to claim those checks.

Full Python/JS suites, complete #154 E1–E8, physical devices/accessibility, private cloud/denial/cold
function tests, import/restore, Production, personal data and owner acceptance were **not run**.
No provider, issue mutation, push or cloud operation is part of this qualification.
