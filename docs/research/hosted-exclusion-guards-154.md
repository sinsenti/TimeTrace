# Hosted exclusion guard checkpoint (#154)

Bounded evidence under #138, on product baseline `11d636ba`. The
[merged disposition inventory](hosted-release-dispositions.md) remains the contract; this does not
redo it, expand hosted scope, or complete E1–E8. Only tests and documentation change here.
The healthy app is the opt-in **local** `create_hosted_app(workspace_ui=True)`, not deployed Preview.

## Agreed public seams and observed coverage

| Seam / inventory cells | Executed observation | Limit |
| --- | --- | --- |
| HTTP → real FastAPI → disposable PostgreSQL; partial E1 | `test_hosted_exclusion_guards_154.py`: 40 correct-method normal requests each with SQL off and local SQL opt-in on. Google, Assistant (including both message streaming flags), direct SQL, legacy timer/idle and native notification claim/result return exact 404, no redirect, `no-store`. | Representative requests, not every local handler/method. Public generated API contract also excludes these route families, but schema-hidden routes are not enumerated by that check. Full actual route-table/method audit remains #156 work. |
| Same healthy HTTP app; partial E1 | Before denial, native task and plan create/read succeed under the existing restricted runtime role. Public task/Preferences/timer/Agenda state remains unchanged by denials (only read observation timestamps excluded). Plan point read remains identical. Structured recorded-work query succeeds with zero work; goals, focus defaults and interactive notices read successfully. Notice capability is explicitly in-app-only, without sound/native availability. | No claim that all supported workflows or background side effects are instrumented. No Assistant/Google credentials or provider configurations are supplied. |
| Built React → own loopback FastAPI → real PostgreSQL; partial E2/E3 | `test_hosted_exclusion_guards_154_browser.py`: desktop 1440px and phone-layout 390px. Preferences aliases/categories/Google callback fragment, Tasks, Agenda, Calendar and Focus & goals load. Stale browser settings and retained Assistant drawer storage, `assistant_chat`, Ctrl+Shift+A, Back/Forward/reload do not enable excluded controls or requests. Mobile More navigation and Task create dialog are opened. Supported Preferences Save, editable Task title, native all-day creation and notify-only routine controls remain available. | Chromium layouts, not physical phones/Safari. Named accessible controls (including hidden ones), not an exhaustive focusability/visual/a11y audit. No Statistics, Weekly Review, Habits, Revision, task-details or every plan/work dialog coverage in this new probe. |
| Built React capability bootstrap; partial E3/E6 | Three explicitly fake capability responses: 503, missing flags and contradictory Google enablement. Deferred deep link/storage cannot mount editors; no Preferences read or mutation occurs before confirmation. Explicit Retry against the real capability response restores supported Preferences. | This fakes only capability responses; it is not a real database outage, cold deployment, or all-page pre-bootstrap/transient-frame audit. |

Normal browser cases record zero page errors, failing HTTP responses, excluded requests or writes.
Capability-outage cases deliberately receive their synthetic failure; they are not called zero-HTTP-error
runs. The existing browser launcher constrains requests to its own loopback origin, starts/stops its
own server and verifies no SQLite fallback file was created. Per-test PostgreSQL schemas/roles are
disposable. No personal data, provider calls, cloud operations, issue writes, push or integration edits.

## Test-first execution and receipts

This is characterization/regression coverage of boundaries already implemented by earlier slices,
not a new product red→green implementation. Tests were added at the approved public seams first;
no product fix was needed and no deliberately weakened boundary/manufactured failure was introduced.
Initial test failures were harness errors: FastAPI's included-router representation, advancing read
observation clocks, the Task dialog name and the focus select's accessible name/read timing. These
were corrected in tests only; none is claimed as a product red or an exclusion defect.

Own environment: Python 3.14.6 (`uv sync --extra hosted`, test-only Playwright installed), locally
available PostgreSQL 17 Alpine Docker image, dedicated loopback database `tt_spike`/`tt_test`, fresh
schema and restricted role per test, separate temporary filesystem state, Chromium fresh contexts.
Idle/native delivery/tracing were disabled. Node dependencies installed with `npm ci`; existing React
bundle built from this worktree. No downloaded/provisioned database or paid/fake-success provider.

Executed commands/results:

- `npm run build --prefix frontend/agenda`: passed (Vite).
- `npm run check --prefix frontend/agenda`: passed (TypeScript).
- `TIMETRACE_TASK_BROWSER=1 .venv/bin/python -P -m pytest -q tests/test_hosted_exclusion_guards_154.py tests/test_hosted_exclusion_guards_154_browser.py tests/test_hosted_vercel_preview.py tests/test_hosted_preferences_151.py tests/test_sql_widgets_api.py tests/test_sql_query_service.py`: **68 passed in 71.10s**, with `TIMETRACE_SPIKE_POSTGRES_URL` set to the own disposable loopback database. Includes 2 new API and 5 new browser cases; existing local SQLite SQL off/opt-in sandbox tests and Preview/Preferences guards are bounded regression evidence only.
- Scoped `ruff check` / `ruff format --check` on the two new Python files and `git diff --check`: passed.

Local combined output: `/tmp/timetrace-154.RB8vQ8/focused-checks.log` (ephemeral, not a durable release
artifact). The tracked tests and explicit fixture opt-ins are the reproducible evidence. Browser
runs require `TIMETRACE_TASK_BROWSER=1`, built React assets, Playwright and local Chromium; without
those opt-ins they skip and must **not** be reported as executed acceptance.

## Still required before release

- **#152 / E4:** retained raw SQL widget read/edit/preview/export/data and create/update dispatch,
  exact retained-spec preservation and no SQLite fallback. This work does not edit or assume that
  parallel slice passes. Direct SQL 404 and `sql:false` are not indirect-dispatch proof.
- **#153:** ordinary Weekly Review, separately from the excluded Assistant insights endpoint.
- **#155 / E4–E5:** excluded Google metadata/credentials/drafts/SQL preservation, synthetic import,
  restore/rollback and unfinished timer/receipt disposition. No deletion/conversion is authorized.
- **#156:** one integrated candidate, full actual method/path matrix (including schema-hidden routes),
  all available React pages/dialogs and capability-loading states, retained-data cases, elapsed
  inactivity/process recovery, and complete Python/JS/client-contract/typecheck/build/SQLite gates.
  This checkpoint intentionally did **not** run full suites or runtime-recovery cases; prior slice
  evidence is not silently promoted to final-candidate evidence.
- **#157–158:** private Preview aliases/auth/denial, cold-process/quota/latency checks, physical iPhone
  Safari/Android Chrome and accessibility/owner acceptance. Production and personal-data import
  remain separately gated. Assistant, Google, raw SQL and daemon/OS-only behavior stay deferred.

Independent review is still required. This checkpoint is not a whole-app release or deployment pass.
