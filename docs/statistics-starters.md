# Statistics starter dashboards (#164)

A newly migrated local workspace installs **Overview**, **Focus & Activity**, **Planning & Estimates**,
and **Habits & Reviews** the first time its dashboard list is read. The full hosted Preview instead
requires explicit synthetic provisioning: it stays unavailable until the operator's seeder has
committed the starter installation decision. Preview dashboard reads never install starters.
Statistics opens Overview unless there is a valid saved or explicit selection. Dashboard and widget edits, positions and deletions
are normal persisted changes. **Reset Overview** replaces only that board's widgets with its own
original defaults; it does not rename, move or recreate boards. An upgraded legacy Overview keeps
its original reset template, including the performed-time preset.

An upgrade does not add anything in the background, even if the old dashboard list was empty.
**Add starter dashboards** appends the set once without switching boards, reusing an existing
seeded Overview as that workspace's Overview (even if it was renamed). A user-named board is never
merged or overwritten; a name clash receives a distinct starter name. After deleting the last
board, Statistics stays empty on reload. **Restore starter dashboards** is an explicit action
available only on an empty canvas; it creates new boards, not a recovery of previous edits. An Add
retry does not become a Restore when the workspace empties, and retries do not duplicate boards.

## Report bases and current limits

- Elapsed recorded time, top tasks, unassigned time and activity patterns are based on bounded,
  explicit recorded work. Elapsed time unions overlaps; recorded task time unions per task;
  unassigned time sums full intervals. Multi-tag fan-out groups overlap; their totals are not
  additive. Time groups use the record's local start bucket, not elapsed minutes sliced into buckets.
- The current `recorded_work` contract has no period baseline, interval count or average interval
  length. Overview therefore keeps the daily **elapsed recorded** trend and a separate **ended
  stored session duration** comparison. Focus uses **ended stored sessions** for count and average
  length. These stored-session views can include legacy history; they are not typed-work-only reports.
- Planning puts estimates for tasks **created** in the last 30 days beside recorded task time for
  **all** tasks in that period. They are separate cohorts, not an estimate-to-actual ratio. Estimate
  accuracy is the existing all-time breakdown using **stored session duration** against estimates.
  The inside/outside widgets compare explicit work to persisted, matching same-task windows on the
  **current** schedule basis; planned time is not credited as performed. `plan_fill` requires
  explicit plan IDs, so there is no all-plans or dynamically least-filled starter. For a known
  set of plans, add a **Plan fill** widget with those IDs, the desired basis, and value-ascending
  sort. Its unit is filled hours, not percent of plan length or an additive total.
- Habit percentages are completion rates among stored habit logs, not scheduled habit targets.
  The day-review source exposes ratings, not a review-activity count. **Daily review ratings** shows
  the stored ratings by date with no invented zeroes, activity counts or task/session-review totals.

## Data, operations and verification

SQLite `0035_dashboard_starters` and hosted PostgreSQL `0008_dashboard_starters` add only an
installation-state table. The decision and starter rows commit together under the backend's
workspace dashboard writer lock; there is no foreign key from the installation history to
Overview. Keep a consistent pre-upgrade backup and matching app version before applying either
forward migration. The hosted runtime role additionally needs `SELECT, INSERT, UPDATE` on
`dashboard_starter_state` (no delete, DDL, or raw-SQL grant). Apply permission changes only to the
intended separately authorized target. The schema-independent hosted SQL exclusions are unchanged.

The stopped-synthetic SQLite importer accepts snapshots from `0034` or `0035`, preserves saved
boards/widget specs, and treats a missing historical decision as opt-in. The current encrypted
PostgreSQL backup includes the decision even when there are no boards. Older encrypted PostgreSQL
backups remain release-pinned: restore with the matching release first, then migrate forward.
The disposable fixture seeder installs the starters and a separate fictional field guide dashboard
with synthetic activity, plans, habits and reviews; no deployment or personal storage is required.
Follow the [Preview runbook](research/vercel-neon-preview-runbook.md#later-operator-checkpoints-157-separate-authorization)
for explicit full Preview provisioning. An installed workspace with zero boards remains ready and
empty, including after process restart.

With isolated SQLite and the dedicated loopback PostgreSQL fixture configured (see
[hosted Statistics](research/hosted-statistics-152.md)), run:

```bash
(cd frontend/agenda && npm ci && npm run generate && npm run check && npm run build)
TIMETRACE_STARTERS_BROWSER=1 uv run --extra hosted --with playwright python -P -m pytest -q \
  tests/test_dashboard_starters.py tests/test_statistics_starters_164_browser.py \
  tests/test_hosted_rehearsal_155.py tests/test_preview_seed.py
```
