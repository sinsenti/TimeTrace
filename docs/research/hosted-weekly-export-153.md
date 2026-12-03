# Local hosted Weekly Review and Calendar Markdown (#153)

Under #138, `create_hosted_app(workspace_ui=True)` now serves the existing React Weekly Review,
`GET /weekly-review`, and the existing Calendar Markdown dialog/`GET /api/agenda/export`.
The normal API-only/cloud entrypoint remains unchanged. This is local engineering qualification,
not Preview deployment, Production acceptance, personal-data import, or a new weekly journal API.

## Contract

- Weekly evidence uses the existing GoalService, structured queries and SessionService. A single
  PostgreSQL repeatable-read, read-only snapshot is shared by nested evidence reads. Nested reads
  join the caller's transaction rather than starting another transaction or committing it. SQLite
  retains its existing read-snapshot implementation.
- Canonical local week, saved workspace reporting timezone/week start and explicitly selected frozen
  context revisions remain authoritative. Unavailable epochs show no fallback totals. Whole intervals
  are selected by local start day; summed, elapsed-union, within-task-union and taskless-sum measures
  remain distinct. Plans, original/current schedules, projections and uncertain legacy are not work.
- Existing exact-date Day reviews and task reviews/ratings remain the edit destinations. There is
  no weekly-note submission. Existing task links preserve full IDs and return week/mode/epoch.
- Calendar reuses all six Markdown scopes and the existing inert preview and explicit download.
  Sessions Agenda reads persisted evidence plus SessionService's merged plans/projections inside
  one snapshot, retaining its 30-day planning horizon and legacy saved-session horizon. The existing
  15-entry Upcoming display now discloses its actual omitted count rather than appearing complete.
  No extra per-record reads or full-history scans were added.
- `all_date_range` retains inclusive **UTC session-start** dates, not the weekly reporting zone or
  interval-overlap semantics. Its saved Sessions Log does not manufacture rows from typed plans or
  projections; task/habit definitions remain unfiltered. Existing minute-rounded Markdown is not a
  lossless backup. Download bytes equal the exact displayed generated preview.
- Hosted Weekly links identify Calendar as the Markdown destination. Optional saved-work batch
  assignment and Agenda saved-history export are not enabled by this slice; neither are their
  unsupported presenters mounted. #154 Google/Assistant/raw SQL/daemon exclusions remain intact.

## Reproduction and bounded evidence

Use an owned disposable loopback PostgreSQL container following `hosted-workspace-parity.md`;
set `TIMETRACE_SPIKE_POSTGRES_URL` to that synthetic `tt_spike` database. Tests create/drop unique
schemas and restricted runtime roles. Set an absolute private scratch `TIMETRACE_DB_FILE` before
app imports. No personal storage or providers are used. Build the actual React app first.

```sh
uv sync --extra hosted
(cd frontend/agenda && npm ci && npm run check && node scripts/generate.mjs --check && npm test && npm run build)
uv run --extra hosted --with playwright python -P -m pytest -q \
  tests/test_hosted_weekly_export_153.py tests/test_markdown_export.py \
  tests/test_react_weekly_preview.py tests/test_goals.py tests/test_hosted_exclusion_guards_154.py
TIMETRACE_PREFERENCES_BROWSER=1 uv run --extra hosted --with playwright python -P -m pytest -q \
  tests/test_hosted_weekly_export_153_browser.py
```

TDD retained an early failing test commit (94ec67d9): missing weekly route returned 404; mounting it
exposed PostgreSQL nested-transaction failures (503), then the unchanged SQLite snapshot helper's
PostgreSQL incompatibility. The subsequent public test for the existing Upcoming limit failed before
its explicit disclosure was added. Probe corrections concerned existing accessible labels (task title,
select options, persisted textarea text) and explicitly setting authoritative `recurrence_rrule`, not
changing recurrence policy.

Public HTTP tests cover New York's 23-hour Sunday week, exact [4,3,2,2] non-additive totals, frozen
context/unavailable epoch, immutable original plan, task-review replacement-app persistence, exact
UTC saved-evidence export, a 201-record overlapping cohort without false display truncation, read-only
20-occurrence projection export, and absence of new routes from the API-only app. Existing SQLite
Markdown and Weekly tests preserve local contracts; a new SQLite public regression checks the same
Upcoming disclosure. The final focused run (also including hosted workspace reads, recurrence and reviews) passed 78 tests
with two pre-existing opt-in skips and 19 warnings. The final built Chromium run passed both widths.

Built Chromium runs at 1280px and 390px with a Tokyo device and saved New York/Sunday context.
They read the explicit historical epoch, verify literal totals and exact task/day links, switch reading
modes, save through the existing Day editor, reload and replace the actual server process, reopen
saved notes/evidence, and download an actual `.md` file equal to the displayed preview. Requests are
restricted to loopback; page errors, failed HTTP responses and deferred-surface requests are rejected.

Full Python/JS repository suites remain the final integration gate and were not invoked here. Physical
phones, accessibility, other engines, cold cloud processes, provider behavior and production performance
are not established. Existing PostgreSQL Decimal-to-float serializer warnings remain visible. Review
and owner acceptance remain separate gates; no cloud/issues/push operations accompany this slice.
