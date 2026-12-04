# TimeTrace agent guide

Shared working instructions for coding assistants in this repository.

## Read first

- Read this file at the start of a coding session.
- Use [docs/development.md](docs/development.md) for the code map, isolated development setup,
  testing guidance, and current implementation status.
- Read the relevant sections of [CLAUDE.md](CLAUDE.md) for owner decisions and historical rationale.
  Its statistics/dashboard decisions remain settled; do not silently redesign them.
- Before AI changes, read [docs/ai-maintenance.md](docs/ai-maintenance.md); consult
  [docs/ai-assistant-spec.md](docs/ai-assistant-spec.md) for historical rationale and settled
  design decisions.
- Before recurrence changes, read [docs/recurrence-engine-plan.md](docs/recurrence-engine-plan.md),
  including its final **Settled owner decisions** section, which overrides earlier proposals.
- Specs and roadmap notes contain historical code snapshots. Check current source and tests before
  treating a feature as missing. Report a conflict with an owner decision rather than quietly
  changing either the decision or the behavior.
- Use GitHub spec/parent issues and the invoked skill's specification/readiness process.
  Existing repository specs are supporting contracts; see [`specs/README.md`](specs/README.md).

## Agent skills

- Shared skills live in `.agents/skills/`; `.pi/skills` points to the same directory. Follow their
  default workflows; read [docs/agents/workflow.md](docs/agents/workflow.md) for invocation and updates.
  Project architecture, data-safety and user-change protections still apply.
- Use GitHub Issues (`sinsenti/TimeTrace`) for tickets; before reading, publishing, or migrating
  tickets, read [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).
- When triaging issues, read [docs/agents/triage-labels.md](docs/agents/triage-labels.md).
- Before exploring domain concepts or decisions, read [docs/agents/domain.md](docs/agents/domain.md).

## Working agreement

1. Inspect `git status --short` and the relevant diff before editing. Preserve existing user changes;
   do not reset, stash, or overwrite them to get a clean tree.
2. Trace the affected slice: JS/template or CLI → router/schema → service → core/model. Check other
   callers before changing a shared contract. Keep fixes scoped; do not bundle unrelated cleanup.
3. Add regression tests for behavior changes unless the user explicitly requests a manual-only
   change. Run focused tests during implementation, before checkpoint commits, and before pushes to
   non-deploying feature branches. Run the full suite on the final candidate before merging to a
   shared branch or pushing to a branch that triggers deployment. Run it earlier if focused checks
   cannot cover a shared-code or migration change. Reuse a full run for the same unchanged candidate.
   This timing also applies when a skill asks for an end-of-implementation run. Report passes,
   failures, and unrun checks; distinguish pre-existing failures from new ones.
4. Update the relevant documentation when behavior, commands, or architectural constraints change.
   Keep this file short and durable; put detailed maps/runbooks in `docs/`, not another history here.
5. Execute the invoked skill's normal commit, branch/worktree, delegation, merge, publication and
   cleanup steps without extra local approval gates. Stay within that skill and the requested scope;
   preserve existing user changes and follow the skill's own questions and review steps.
6. No new emoji in UI copy or code unless matching an existing convention in that file.
7. When drafting commit messages, follow [docs/commit-conventions.md](docs/commit-conventions.md).

## Commands

Python **3.14**, managed with `uv`; there is no frontend build step.

```bash
uv sync
uv run python -P -m pytest -q -n 2 --dist=worksteal tests/  # local full suite
uv run ruff check .
uv run ruff check --fix path/to/changed.py
uv run ruff format path/to/changed.py
node --check src/timetrace/interfaces/api/static/js/calendar.js  # substitute each changed JS file
```

Use Python safe-path mode (`-P`) for pytest because the repository-root `copy.py` shadows the
standard-library `copy` module. Use scoped autofix/format commands so unrelated files and user edits
stay untouched. Ruff uses
`E/F/I/UP/B`, 120 columns, `py314`; `B008` is currently ignored in `pyproject.toml`.

**Never use the personal database for experiments.** Set `TIMETRACE_DB_FILE` to an absolute path
in a temporary directory **before any `timetrace` import or command**. Settings, the DB engine,
and timer state are initialized at import time. Timer JSON and the AI encryption key are siblings
of the database, so use a separate directory, not just a different filename in `~/.timetrace`.
Use a non-8002 port for a scratch daemon and the same environment for its CLI. The safe recipe is
in [docs/development.md](docs/development.md#isolated-development).

## Architectural boundaries

- The actual app is `src/timetrace/main.py:create_daemon_app` / `daemon_app`, served by
  `timetrace daemon` (default `127.0.0.1:8002`). Do not wire features into the unused
  `interfaces/api/main.py` app. Bare `timetrace` shows timer status; there is no current Textual TUI.
- Ordinary CLI operations talk HTTP. Routers stay thin; business logic and DB queries belong in
  `services/`. Export new services from `services/__init__.py`. Keep `core/` free of FastAPI/DB
  dependencies; the structured query compiler produces SQL but does not execute it.
- Raise domain exceptions from `core/exceptions.py`, not `HTTPException` inside services.
  The root app maps not-found to 404, validation/timer errors to 400, and AI provider errors to 502.
- Frontend code is plain JS plus Jinja2 templates under `interfaces/api/`; use the shared
  `static/js/api_client.js`. There is no common base template, so check every affected page include.

## Invariants to preserve

- **Data and migrations:** schema changes in `db/models.py` require an Alembic migration in
  `db/migrations/versions/`. Startup runs migrations. Test both a fresh DB and a disposable copy of
  an existing DB; never hide a failed upgrade by stamping head or falling back to `create_all`.
  Keep the `Optional[...]`/quoted `Relationship()` annotations and Ruff exemptions: modernizing
  these can break SQLAlchemy mapper resolution at the first query, despite a successful import.
- **Identifiers:** DB ids are UUIDv7 strings. Short display ids are **suffixes** via `core/ids.py`,
  not timestamp-heavy prefixes. Never `int()`/`parseInt()` an id or emit an unquoted inline JS id.
  Session APIs also accept synthetic `virt:` recurrence ids; do not reject them as invalid UUIDs.
- **Time:** DB datetimes are naive UTC. Normalize at API/comparison boundaries with `ensure_utc()`
  in `interfaces/api/utils.py`; use `core/timezones.py` for shared local conversions. Statistics
  bucket by local calendar day of session **start**, with explicit week-start context. Do not
  derive a local day by slicing a UTC ISO string.
- **Timers and recurrence:** running timers are file state, not session rows. Route calendar reads
  and occurrence writes through `SessionService` so real rows, virtual projections, and exceptions
  stay consistent. Do not restore bulk pre-generation, resurrect skipped/moved occurrences on task
  edits, or let series-wide operations erase logged history.
- **Tasks:** preserve quick-add title parsing, parent-tag inheritance, and loose `status`/`status_id`
  synchronization in `TaskService`. Forward completion-policy prompts to the caller; never silently
  clear scheduled sessions on completion. Own-session selection and subtree clearing are independent.
- **Analytics:** use `QueryService`/the structured compiler rather than Python full-table aggregation.
  Default multi-tag attribution is fan-out (label overlapping totals); split-evenly is the alternative.
  Do not conflate scheduled/projected time with performed work.
- **AI approval and privacy:** tools propose draft rows only, never real task/session writes.
  Accept/undo/reapply go through `AIDraftService` and the domain services, with stale/conflict checks
  and append-only audit history. Preserve `parse_title_syntax=False` on snapshot restoration.
  Render model text as text, not HTML. Do not log/expose API keys, enable LangSmith tracing, or
  make paid/provider calls with personal data for testing without permission; use fakes.

## Scope guard

Statistics/custom dashboards are shipped and include the query engine, persisted named
dashboards/widgets, optional read-only SQL widgets, and comparison baselines. Review the sandbox
and migrations carefully when touching that slice. Recurrence and the AI assistant have shipped.
External integrations are explicitly deferred: do not add Redis, queues, Postgres, OAuth, or sync
groundwork. Multi-user scoping and native clients are not implicit follow-up work. See `CLAUDE.md`
for the detailed settled scope and historical ship order.
