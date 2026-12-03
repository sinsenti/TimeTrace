# Retained hosted timer inactivity gaps (#160)

## Boundary and implementation

Under #138, tests use public FastAPI operations on disposable restricted-role PostgreSQL,
actual SQLite snapshot/import, and the existing built React IdleReview. SQLite public timer
regressions retain the local contract. No activity sampler, automatic pause, native delivery,
new screen, plan inference or unrelated timer action is added.

The hosted app mounts only the explicit `/timers/{timer_id}/resolve` adapter to the existing
`mutate_timer` handler. The shared `MultipleTimerService` hosted allowlist requires the timer's
revision, exact gap identity and claim/discard decision. The existing resolver verifies retained
identity, unresolved status, proven return and claimable boundary. Claim buffers only the captured
gap interval/context; Discard excludes it. Both leave timing paused until explicit Resume.
Completed recorded work is created only by the existing Stop funnel, not by opening or resolving
a review. Other timers, plan associations and original/current schedules are not changed.

The existing timer transaction, receipt hash, writer reservation and PostgreSQL state/receipt
commit are reused unchanged. Exact retry recovers the original receipt; changed payloads, stale
revisions and newly keyed decisions against an already resolved gap fail. Unfinished file-era
receipts/pending file intents remain recovery barriers, never replay authority. No migration or
new durable storage is introduced. Hosted idle switches and unsupported timer controls stay hidden.

## Test-first evidence

The first product red, on `3e8b7125`, is
`test_imported_gap_resolves_exactly_once_and_recovers[claim-600]`: actual migrated SQLite
snapshot/import succeeds, the exact retained gap reads back, then POST
`/timers/{id}/resolve` returns `404 {"detail":"Not Found"}` instead of 200.
An earlier fixture setup error omitted required exported Preferences; that is not product red.
The offline fixture explicitly contains a retained gap, not simulated hosted activity.
Early red evidence and its regression were committed at `510b60f6`.

The second product red uses the actual old ActiveTimers component and rebuilt React bundle:
`test_built_idle_review_resolves_import_after_process_replacement[claim-600]` cannot find
`Review idle gaps`. Rendering the existing IdleReview in that same timer panel fixes the omission;
no Notifications/Google/Assistant capability or new screen is enabled. An earlier browser probe
incorrectly targeted hosted Notifications (intentionally absent); that was a harness error, not
a product red. Fixture-oracle corrections (historical query range, UTC `Z`, and fail-closed file
intent lookup/startup) did not change product behavior.

## Reproducible focused qualification

Use an independent disposable loopback PostgreSQL (`tt_spike` / `tt_test`) per
`tests/test_postgres_spike.py`, Python 3.14 with `uv sync --extra hosted`, test-only Playwright,
local Chromium and a built React bundle. All fixtures are synthetic, use private temporary
SQLite/timer files and isolated PostgreSQL schemas/restricted runtime roles. The browser helper
starts/stops only its own loopback processes and rejects off-origin requests.

```bash
npm ci --prefix frontend/agenda
npm run build --prefix frontend/agenda
npm run check --prefix frontend/agenda
npm test --prefix frontend/agenda
UV_NO_SYNC=1 npm run generate --prefix frontend/agenda -- --check
# Set TIMETRACE_SPIKE_POSTGRES_URL to your own disposable server; do not use personal storage.
TIMETRACE_TASK_BROWSER=1 .venv/bin/python -P -m pytest -q \
  tests/test_hosted_idle_gaps_160.py tests/test_hosted_timer_workspace.py \
  tests/test_hosted_focus_receipt_safety_150.py tests/test_hosted_rehearsal_155.py \
  tests/test_multiple_timers.py tests/test_hosted_exclusion_guards_154.py
```

The new 16 cases cover both decisions, exact imported/read-back boundaries and context, buffered
versus completed totals, Stop retry without duplicate work, missing identities, stale/repeated/
conflicting decisions, competing clients and exact concurrent retry, dropped HTTP acknowledgments,
commit-time database failure/rollback, uncertain/unreturned boundaries, unfinished file-era guards,
SQLite parity, and both built IdleReview decisions across real backend process replacement.
Browser cases observe one explicit resolve POST each, no other writes, no failing responses or page
errors, unchanged unrelated running timer, preserved receipt and decision after replacement, and no
SQLite fallback. Existing #150 process checks separately advance a synthetic wall clock while the
page is closed and replace the backend: no automatic pause or gap is inferred. This is not an OS
activity detector test.

Final focused results (2026-12-03): **79 passed, 10 skipped, 137 warnings in 304.26s**, exit 0.
All 16 new cases executed, including both real Chromium workflows. The separate existing two-client
timer browser opt-in and second-server restore cases were skipped; those are not claimed as executed.
The existing `test_closed_focus_page_and_replacement_process_never_replay_retained_pause` executed.
Warnings include existing Alembic/SQLite deprecations and one Pydantic `if-match` metadata warning.
Build, TypeScript, **90 frontend tests**, generated-client check, scoped Ruff/format and whitespace
checks passed. Local logs are under `.scratch/ticket-160/` (untracked, no database content).

No full-suite blocking run is part of this ticket; one early combined focused invocation was
interrupted by the command's 120-second limit, and is not reported as passing. It was replaced by
the completed invocation above. The integration branch tip was checked/merged in this feature
branch only (already an ancestor at `3e8b71252fc0a3aa0e5eb0c1f377b20f7f01a5c7`).

## Remaining gates

Independent review is required. This is not #156 whole-candidate qualification, private Preview,
Production, physical-device/accessibility or owner acceptance. No issue writes, push, cloud,
personal data, provider calls or real credentials are involved. The #154 E5 and #150/#155 recovery
contracts remain in force.
