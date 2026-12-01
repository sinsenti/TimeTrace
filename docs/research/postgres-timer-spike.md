# Local PostgreSQL timer proof of concept

Work packages 1–2 of the [Vercel + Neon plan](vercel-neon-implementation-plan.md). No cloud services or personal data were used. The hosted slice is separately runnable **on loopback with synthetic data only**. It does not have an owner access gate yet and must not be deployed publicly.

## What the proof covers

The tests use the real FastAPI timer, operation, recorded-work, and structured analytics endpoints via `timetrace.hosted:create_hosted_app`. The factory requires `TIMETRACE_HOSTED_DATABASE_URL` and validates the hosted Alembic revision on startup; it does not migrate, start daemon background tasks, or fall back to SQLite. The standalone `timetrace.db.hosted_migrate` command requires `TIMETRACE_HOSTED_MIGRATION_URL` and serializes releases on the PostgreSQL target. It refuses to adopt a nonempty unversioned schema. The separate hosted Alembic history is under `src/timetrace/db/hosted_migrations/`; the local SQLite migration history and entrypoint stay unchanged. Acceptance tests run the real migrations in disposable schemas; the tables are no longer created via ORM metadata in the PostgreSQL fixture.

Unlinked Start and direct Stop reuse the existing timer state transitions and recorded-work validation. An experimental singleton JSONB row is protected by a PostgreSQL transaction-scoped lock. The stopped state, recorded interval and finalized receipt commit together. The proof does not choose this row layout as the long-term schema; it serializes timer work for one owner and retains the existing JSON shape. The rollback test deliberately rejects the receipt **at commit**, then checks through the API that no interval or receipt survived and the timer is still running. Another test drops the successful Stop response and uses a new app instance to recover the same result and recorded interval. Concurrent Starts through separate request sessions select one timer for the same task while allowing independent taskless timers.

The report comparison uses otherwise identical New York local-day fixtures with overlapping intervals spanning local midnight. The grouped buckets each credit one hour by start day; the separate scalar is 1.5 hours of elapsed coverage, not their two-hour sum. The PostgreSQL report runs rows and evidence in a single repeatable-read transaction. Only this bounded, unfiltered elapsed-work report (scalar or grouped by day) is implemented for PostgreSQL, not the broader analytics port.

## Verification of this revision

PostgreSQL 17.11: nine contract tests passed, including refusal to start with a missing, unrelated or incompatible schema, and explicit migration on an empty schema (rerun is safe). The loopback Uvicorn smoke test ran health, taskless Start/Stop and receipt recovery with docs disabled and no SQLite directory created. A separate non-owner PostgreSQL role with no schema DDL privileges also completed Start/Stop and receipt recovery. Scoped Ruff passed and the wheel includes the hosted app and migration assets. Fresh SQLite migrations and the local daemon Start/Stop smoke also passed. The full suite was retried with four workers and a 600-second limit; it reported at least 82% progress without printed failures but timed out, so there is no full-suite pass. The disposable container and volume were removed. The earlier stage-1 run passed five PostgreSQL and 100 focused SQLite tests.

## Reproduce with Docker

The following uses PostgreSQL 17 (`postgres:17-alpine`, tested on 17.11). Confirm the eventual Neon project's major version before hosted verification. Use a throwaway Python environment, synthetic data and a loopback-only random host port. No HTTP listener is started by these tests.

```bash
set -eu
scratch=$(mktemp -d)
container="timetrace-pg-spike-$(basename "$scratch")"
trap 'docker rm -fv "$container" >/dev/null 2>&1 || true; rm -rf -- "$scratch"' EXIT
export UV_PROJECT_ENVIRONMENT="$scratch/venv"
export TIMETRACE_DB_FILE="$scratch/local/timetrace.db"
uv sync --frozen --extra hosted
docker run -d --name "$container" -p 127.0.0.1::5432 \
  -e POSTGRES_DB=tt_spike -e POSTGRES_USER=tt_test \
  -e POSTGRES_PASSWORD=tt_disposable postgres:17-alpine
for i in $(seq 1 30); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U tt_test -d tt_spike >/dev/null; then
    break
  fi
  sleep 1
done
docker exec "$container" pg_isready -h 127.0.0.1 -U tt_test -d tt_spike
port=$(docker port "$container" 5432/tcp | cut -d: -f2)
export TIMETRACE_SPIKE_POSTGRES_URL="postgresql+psycopg://tt_test:tt_disposable@127.0.0.1:$port/tt_spike"
"$scratch/venv/bin/python" -P -m pytest -q tests/test_postgres_spike.py
```

Without the explicit test URL pytest skips the DB-backed tests. For a manual loopback smoke test, run the following against the **same disposable container** before the exit trap runs. The shared credential is for local Docker only; verify distinct runtime and migration roles before the cloud preview.

```bash
export TIMETRACE_HOSTED_DATABASE_URL="$TIMETRACE_SPIKE_POSTGRES_URL"
export TIMETRACE_HOSTED_MIGRATION_URL="$TIMETRACE_SPIKE_POSTGRES_URL"
"$scratch/venv/bin/python" -P -m timetrace.db.hosted_migrate
"$scratch/venv/bin/python" -P -m uvicorn timetrace.hosted:create_hosted_app --factory --host 127.0.0.1 --port 18073
```

The local API provides `/health`, unlinked Start/direct Stop and timer reads, operation lookup, individual recorded-work read, and one bounded elapsed-time report. There is no hosted React bundle, raw SQL, docs/schema endpoint, task CRUD, legacy timer or unattended jobs. No Neon pooling/permissions, Vercel functions, physical browser behavior, historical SQLite-to-PostgreSQL import, reviewed Stop, corrections, offline reconciliation or multi-user authorization are verified here.

## Fictional preview data

The shared **field guide** scenario has two weeks of recorded work: 17 recorded intervals, including overlapping work across midnight and an unassigned interval, plus one distinct legacy interval that should not count as recorded work. Replay the same calendar day and zone in both environments for comparisons.

- **Full SQLite reference:** start an empty loopback daemon with an absolute `TIMETRACE_DB_FILE` under a fresh `mktemp -d /tmp/timetrace-react-agenda-XXXXXX` directory and a non-8002 `TIMETRACE_PORT`. Run `uv run python -P frontend/agenda/scripts/seed-preview.py --full --day YYYY-MM-DD --timezone UTC`, substituting a past date. Use the same `TZ` for the daemon. This adds tagged tasks and a recurring subtask, a moved scheduled session and all-day event, active/paused timers, personal and task goals (including a cap), habits with logs, day/task reviews, a rating, and a structured dashboard. Do not copy this SQLite DB into the cloud; use it as reference input when porting features. The script refuses the normal daemon and refuses to rerun on an already seeded daemon.
- **PostgreSQL timer slice:** after applying the hosted migrations to the empty Docker database shown above, run `"$scratch/venv/bin/python" -P -m timetrace.preview_seed --day YYYY-MM-DD --timezone UTC`. Without `--day` it uses yesterday in the chosen zone. This seeds the matching three core tasks and history in one transaction. The default command refuses non-loopback hosts and nonempty targets. For the separately verified, disposable Neon target use the explicit mode in the [preview runbook](vercel-neon-preview-runbook.md). Start a timer over the hosted API if needed for a mutation test. Goals, habits, Calendar, reviews and dashboard screens do not exist on the hosted slice yet; add their fixture data to each hosted slice as it is ported rather than injecting unusable rows now.

Both seed commands were exercised against disposable databases and refused a repeated seed. The hosted report confirmed 17 recorded intervals over 14 days and 725 elapsed minutes for the UTC fixture. The 11 fixture/hosted tests passed; the full suite was not rerun for this seed-only change.
