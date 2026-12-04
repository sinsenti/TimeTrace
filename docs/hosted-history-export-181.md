# Hosted Agenda saved-history export (#181)

**Export saved history** in the regular Agenda uses the existing date, filter, checkbox, and
CSV/Markdown workflow. Hosted uses the browser's IANA timezone so the same selected day has the
same midnight bounds as Agenda. SQLite still uses the daemon zone and explicitly warns if it
differs from the browser. Weekly Review, Calendar Markdown, and Statistics are separate reports.

The hosted workspace mounts only the existing read-only preview POST. It keeps existing
same-origin protection and no-store behavior in the packaged Preview, and remains absent from
the API-only app. There is no new writer, provider, stored export, or migration. The bounded
saved-row selection and exact-ID SQL totals share one repeatable-read, read-only snapshot on
PostgreSQL. Whole intervals are included by local **start** day, not the overlap ledger's window.
Plans, projections and live timers are not saved history. Opted-in uncertain legacy rows are
labeled and contribute no recorded duration. Text escaping and immutable preview/download bytes
use the same encoder on both stores. Stale IDs, over 400 days, over 10,000 candidates, more than
2,000 eligible rows or selected IDs, and over 4 MiB of combined artifacts are refused, not clipped.

## Local verification

Use a disposable loopback PostgreSQL instance and absolute scratch `TIMETRACE_DB_FILE` as in the
[hosted parity setup](research/hosted-workspace-parity.md), then build the real React app. Run:

```sh
TIMETRACE_TASK_BROWSER=1 uv run --extra hosted --with playwright python -P -m pytest -q \
  tests/test_hosted_history_export_181_browser.py tests/test_history_export.py \
  tests/test_hosted_vercel_preview.py
```

The red Chromium probe on the starting candidate reached the real hosted Agenda but the export
launcher was disabled. The paired probe uses 1440px desktop and 390px touch Chromium in a New York
browser over the spring DST boundary (hosted process in UTC). It checks exact filtered and selected
UUIDs, independent overlap totals, safe CSV/Markdown contents, whole overnight rows, legacy opt-in,
empty selection/results, stale selection and immutable downloaded bytes, and explicit refusal with
Download disabled. The HTTP probes exercise the candidate/byte bounds and packaged access boundary.
This is isolated synthetic verification, not #157's private Preview or physical-device evidence.
