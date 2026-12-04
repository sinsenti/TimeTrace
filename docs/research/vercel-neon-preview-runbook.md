# Protected synthetic Vercel + Neon preview (#73)

Preview only: TimeTrace serves unlinked timer Start/Stop, operation and recorded-work reads, and one bounded elapsed-work report. No React UI, task editing, Goals, background jobs, or personal data. Do not promote the synthetic Preview into Production. Vercel Authentication is the owner access control; the app's Preview environment switch and branch checks are not authentication.

## Build and fail closed

From the hosting branch, stage a committed revision in a new directory. This uses a Git archive allowlist rather than uploading a working tree. No local SQLite state, keys, `.env`, React build, or local migration chain belong in the Vercel build. Start/Stop and the operation receipt share one PostgreSQL transaction.

```bash
./scripts/prepare-vercel-preview.sh /path/to/new/timetrace-vercel-stage <reviewed-commit>
```

Python 3.14 is required. When running `vercel build` locally, put the Python 3.14 executable directory on `PATH` first (e.g. `export PATH="$(dirname "$(uv python find 3.14)"):$PATH"`). The runtime build must report Python 3.14 rather than defaulting to 3.12. Preview builds do not need a database or any secret. Without approved Preview settings the deployed app has only `GET /health`, which returns 503; there are no data routes. Production and other environments stay disabled even if credentials are present. The enabled preview verifies its schema on its first request, without migrating or starting the SQLite daemon. Enable **Automatically expose System Environment Variables**; the entrypoint requires `VERCEL=1`, `VERCEL_ENV=preview`, `VERCEL_TARGET_ENV=preview`, and the generated `VERCEL_URL`. For browser POSTs use the exact generated deployment URL, not a branch alias; cross-origin and non-JSON writes are rejected.

## Operator checkpoints

1. **Create and verify the gate before credentials.** Use a dedicated standalone project on an owner-only Hobby team. In **Settings → Deployment Protection**, enable **Vercel Authentication → All Deployments**. Check allowed members, external grants, protection exceptions, share links and automation bypass. Do not configure any of those bypasses. If the setting is unavailable or an unrelated account can enter, stop. The [provider docs](https://vercel.com/docs/deployment-protection#all-deployments) list the feature on all plans. Standard Protection is not equivalent.
2. **Deploy a gate-only placeholder.** Link only the staging directory to the verified standalone project (CLI login is interactive; never paste credentials into chat). Do not set `TIMETRACE_PREVIEW_ENABLED` or any database URL. Vercel requires the first deployment of a new project to be Production; use the protected, credential-free placeholder there and do not deploy Production again for the synthetic pilot. Check the exact generated and any aliased URLs: a signed-out request and an unrelated account should be blocked by Vercel on `/health`, `/timers` and `/analytics/query`; the owner should see the app's 503 on `/health` and 404 for timer routes. Do not use a Vercel CLI authentication bypass to test the signed-out case. Recheck access after the data-enabled deployment; verify protection on all accessible URLs.
3. **Prepare the synthetic-only Neon Free project.** Create the named database `timetrace_preview`; don't reuse any app's database. Copy its direct connection string (pooling off) into a hidden local `TIMETRACE_HOSTED_MIGRATION_URL` shell variable; verify the direct endpoint hostname separately in Neon. Use `uv sync --frozen --extra hosted` on the hosting branch. Apply migrations with `uv run --extra hosted python -P -m timetrace.db.hosted_migrate --neon-preview-endpoint "$DIRECT_HOST"`, then seed with `uv run --extra hosted python -P -m timetrace.preview_seed --neon-preview-endpoint "$DIRECT_HOST"`. Point `TIMETRACE_DB_FILE` at a fresh absolute scratch path before running any TimeTrace command. The seeder refuses a nonempty target. The richer SQLite fixture remains the local reference for Goals, habits and other routes not yet ported.
4. **Create a restricted runtime login.** As the migration role on the dedicated database, use PostgreSQL to `CREATE ROLE timetrace_runtime LOGIN`, then use `\password timetrace_runtime` in `psql` to enter a strong password without putting it in SQL history. Do not create the runtime role in Neon's Console as a privileged Neon role. Apply `deploy/vercel/preview-runtime-grants.sql` on the verified target. Use that role's **pooled** Neon URL, named database `timetrace_preview`, and `sslmode=verify-full` (optionally `channel_binding=require`); percent-encode the password as needed. The hosted app and migration explicitly use the packaged CA bundle with hostname and certificate verification (`verify-full`). Enter that URL as sensitive Preview-only `TIMETRACE_HOSTED_DATABASE_URL`, and set Preview-only `TIMETRACE_PREVIEW_ENABLED=1`; scope to the trusted preview branch where available. Never set the direct migration URL in Vercel. Remove local credential variables after use. Redeploy a fresh Preview from the same reviewed artifact after setting Preview environment variables.
5. **Verify data and shutdown behavior.** Recheck signed-out, unrelated account and owner access before testing writes. With the owner signed in, verify the seeded report (17 recorded intervals and 725 elapsed minutes in UTC), Start, Stop, operation lookup and a same-ID retry that returns the original recorded interval. Check timings after Vercel/Neon idle and after a new function starts; observe free-tier usage in both dashboards. If protection or privacy checks fail, disable the Preview env flags and revoke the Neon runtime role's access immediately; remove the affected deployment. Never use real data to test this.

## Optional busy fixture (#165)

The small fixture above remains the default; its 17-interval/725-minute check does not apply to
`--busy`. The busy fixture is fictional, intended for workflow and visual smoke checks, not load
benchmarks. It uses the same guarded PostgreSQL seeder; it does not deploy anything. Seed only a
freshly migrated, unserved synthetic database. A second seed against populated data refuses instead
of appending or replacing rows. Do not clear the current Preview or a local demo to make room.

For **separately authorized** Neon work, first verify the dedicated direct `timetrace_preview`
endpoint as in checkpoint 3 and set `TIMETRACE_HOSTED_MIGRATION_URL` privately from that connection
string. After migrating that fresh target, use the reviewed revision with the hosted extra:

```bash
scratch="$(mktemp -d -t timetrace-preview-busy.XXXXXX)"
export TIMETRACE_DB_FILE="$scratch/unused.sqlite"
uv run --frozen --extra hosted python -P -m timetrace.preview_seed \
  --busy --timezone America/Los_Angeles --neon-preview-endpoint "$DIRECT_HOST"
```

To reproduce locally, use a fresh, dedicated loopback PostgreSQL 17 container (`tt_test` / `tt_spike`)
with its own port as in the [local hosted workspace setup](hosted-workspace-parity.md#ordinary-task-createread-139-local-qualification-only).
Set an absolute scratch `TIMETRACE_DB_FILE`, set `TIMETRACE_SPIKE_POSTGRES_URL` to that container, and
use the same seed command **without** `--neon-preview-endpoint`. To migrate the local container, pass
its URL as `TIMETRACE_HOSTED_MIGRATION_URL` just for `python -P -m timetrace.db.hosted_migrate`.

History ends yesterday in the selected zone by default; `--day YYYY-MM-DD` selects a different
historical anchor. For the starter dashboards' rolling ranges, use a recent anchor and the same zone
in the workspace. Upcoming plans always start from tomorrow in that zone, independent of the anchor.
Expect eight tasks per built-in status (40 total), 33 recorded intervals (24 across three dense days),
eight upcoming stored plans, four upcoming recurring projections, one historical plan and one date-only
event. The starter `today` elapsed tile is intentionally zero: no work is invented for the current or
future day. Compare recent and earlier work on the Overview and inspect estimates, habit logs and
varied day ratings in the other starters.

## Connect GitHub after the local build is verified

The Git build uses the repository root, FastAPI, Python 3.14 and `uv sync --frozen --no-dev --extra hosted --no-editable`. Its entrypoint is `deploy/vercel/git_app.py`; it serves data only when Vercel reports the **`dev` Git ref** in **Preview** and the explicit enable flag and validated Neon URL are present. Missing Git metadata is disabled, unlike the separate manual artifact. The root Git configuration enables deployments from `dev` only. Keep the existing manual deployment available until a Git-built replacement is qualified.

1. Keep **Vercel Authentication → All Deployments**, owner-only access, system variables enabled, fork protection on, and no bypass, exceptions or external approvals. Verify that trusted `dev` is at the reviewed revision and Production has no credentials. Vercel rejects branch scoping on an unlinked project, so **disable new Preview deployments** and temporarily set the [Ignored Build Step](https://vercel.com/docs/project-configuration/ignored-build-step) to `exit 0` before connecting. Verify both controls on the existing project; the already deployed API Preview stays active.
2. Connect only `sinsenti/TimeTrace` in the existing project (authorize GitHub for this repository only, if prompted). Keep the root directory at repository root, the framework FastAPI, and `main` as the planned Production branch. **While builds are still blocked**, scope **both** TimeTrace environment variables to Preview branch `dev` and verify no unscoped or Production copy remains. Prefer the provider's metadata-only update so the secret is not read. If it cannot be re-scoped, use the restricted runtime credential privately to replace it; do not download it into the repo or grant Production access. Finally change the dashboard's ignored build command to `[ "$VERCEL_GIT_COMMIT_REF" != "dev" ]` and re-enable Preview deployments. This guard is independent of repo config because `main` does not yet contain it. Do not authorize fork builds.
3. Check in Vercel that the new deployment says **Preview**, Git ref **`dev`**, expected commit, and generated hostname. Verify owner and signed-out behavior and run the synthetic report and exact Stop receipt checks before retiring any manual Preview URL. Keep the default Production alias inert. A move from `dev` to `main` is a separate release after hosted feature parity and a data-migration/restore rehearsal; never reuse the synthetic database or its credential in Production.

Use the dashboard for the initial credential and protection checks. [Vercel MCP](https://vercel.com/docs/agent-resources/vercel-mcp) is optional for deployment and log inspection. It is available on Hobby but requires an OAuth grant; inspect the applicable team scope before authorizing. No global Pi configuration or account token is required to build locally.
