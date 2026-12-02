# Full-app hosted Preview: parity checklist (#73)

The hosted Preview will reuse the existing React pages. Do not mount the SQLite daemon on Vercel, or expose an editor whose writes are not supported. The live `dev` Git deployment is still the protected synthetic v1 API (timers, receipts, and a bounded report). No real-data cutover, offline capture, or multi-user rollout is included. Google Calendar, Assistant, raw SQL widgets and daemon-dependent notifications/focus need separate hosted work; do not treat them as equivalent or silently replace them with no-ops.

## Workspace reads (v2, local qualification only)

- Hosted reads use the existing task, rating and Agenda response contracts. Board statuses, task list, task properties/tree/stats, task ratings, Agenda range and native plan/occurrence inspection are included. Task/workspace edits, `/api/tasks/launcher`, local all-day events, and browser assets are not included.
- Calendar keeps the distinction between recorded work, uncertain legacy entries, persisted native plans and live projected occurrences. A moved occurrence retains its original anchor, skipped occurrences stay absent, and the same projection identity can be opened directly. PostgreSQL uses a repeatable, read-only snapshot for the Agenda range and task totals/detail; native reads do not query or expose Google state.
- The additive PostgreSQL migration preserves existing v1 records and custom statuses, and seeds normal board statuses only when the status table is empty. The hosted app enforces its exact schema revision. The old v1 app will reject a v2 database: **do not run this migration against the deployed Preview in place**. Use an isolated synthetic database or branch to qualify the complete workspace, then use an explicit deployment switch; keep a matched v1 app/database pair for rollback. The optional `deploy/vercel/preview-workspace-read-grants.sql` grants only SELECT on the added tables to the existing restricted role.
- The parity fixture compares JSON from the existing SQLite ASGI app and hosted PostgreSQL app on the same IDs and synthetic values. It includes a parent and subtask, a fractional-duration saved plan, recorded work, a task review with rating, a skipped occurrence, a moved occurrence and an unmaterialized occurrence. It checks read-back via exact links, absence of workspace writes and no read-side materialization. A separate test checks fresh schema startup, and v1 → v2 upgrade, preservation of a custom status and rerunning the migration.

## Full-app acceptance before release

| Area | Hosted acceptance still required |
| --- | --- |
| Tasks and task details | Create/edit/status/subtask/delete and review/rating workflows; honor explicit completion policy and links; prove stale or competing writes do not remove plans or history. |
| Agenda and Calendar | Read and edit native plans and all-day events; recurring overrides/skips and scope changes; manual recording, reviewed Stop, exact corrections, associations, exports, and interrupted-save recovery. |
| Timers and Focus | Timer handoff across two online devices, exact receipts, actor-visible conflicts, restarts/cold starts, pause/resume, idle/focus behavior within the hosted scope. |
| Habits, Revision, Weekly Review, Goals, Preferences | End-to-end edits and reloads with seeded date, timezone and target/cap fixtures; no fallback to SQLite or background host activity. |
| Statistics and exports | Structured report editing and saved dashboards, comparison/attribution, overlapping work, local midnight and DST, full results and representative export sizes. |
| Browser and safety | Existing React shell and routing, owner access and signed-out/unrelated denial, phone and desktop workflows on the hosted Preview, retries with connection loss (not offline recording), and no private data in logs or caches. |
| Release rehearsal | Import and validate a disposable SQLite copy, preserve IDs/times/links/history, restore an encrypted backup into isolation, verify rollback and quota/latency on representative use. Only then consider Production and a separately approved personal-data cutover. |
