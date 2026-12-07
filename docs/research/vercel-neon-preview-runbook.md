# Protected synthetic Vercel + Neon Preview (#73, #138)

**Current status:** The full Git-connected `dev` Preview runs in Frankfurt against its own
synthetic-only Neon database and restricted runtime role. Vercel Authentication on all deployments,
not the app configuration, authenticates the owner. The former API-only Vercel and Neon projects
were deleted at the owner's request. They are **not a fallback**. Use only a compatible, known-good
full Preview artifact for Preview rollback, with the matched synthetic database and signing secret;
verify it remains eligible for trusted Git metadata checks.

`main` and the protected, credential-free Production placeholder are unchanged. The full Git
entrypoint still refuses Production, and the existing import operator is synthetic/loopback-only.
[Production and personal-data cutover preparation](https://github.com/sinsenti/TimeTrace/issues/197)
uses fake data first and does not authorize either Production release or personal-data transfer.
[Private Preview qualification](https://github.com/sinsenti/TimeTrace/issues/157) records the current
revision and remaining live checks; do not infer those checks from historical receipts below.

## API-only fallback: build and fail closed

**Retired procedure, retained for historical evidence only. Do not re-create or deploy this target.**
It served unlinked Start/Stop, operation and recorded-work reads, and a bounded report, not React.

From the hosting branch, stage a committed revision in a new directory. This uses a Git archive allowlist rather than uploading a working tree. No local SQLite state, keys, `.env`, React build, or local migration chain belong in the Vercel build. Start/Stop and the operation receipt share one PostgreSQL transaction.

```bash
./scripts/prepare-vercel-preview.sh /path/to/new/timetrace-vercel-stage <reviewed-commit>
```

Python 3.14 is required. When running `vercel build` locally, put the Python 3.14 executable directory on `PATH` first (e.g. `export PATH="$(dirname "$(uv python find 3.14)"):$PATH"`). The runtime build must report Python 3.14 rather than defaulting to 3.12. Preview builds do not need a database or any secret. Without approved Preview settings the deployed app has only `GET /health`, which returns 503; there are no data routes. Production and other environments stay disabled even if credentials are present. The enabled preview verifies its schema on its first request, without migrating or starting the SQLite daemon. Enable **Automatically expose System Environment Variables**; the entrypoint requires `VERCEL=1`, `VERCEL_ENV=preview`, `VERCEL_TARGET_ENV=preview`, and the generated `VERCEL_URL`. For browser POSTs use the exact generated deployment URL, not a branch alias; cross-origin and non-JSON writes are rejected.

## Operator checkpoints

**Historical API-only pilot.** For the full Preview use the later full-Preview checkpoints instead.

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

For read-only measurements of built-page usability with this fixture, use the
[ten-page readiness benchmark](../preview-readiness-benchmark.md).

## Full Preview: build the reviewed Git artifact locally (#138/#156)

From the reviewed checkout, stage an immutable commit in a new private directory. The full staging
mode is a **local build input** for the Git entrypoint, not a way to upload a manual data deployment.
It archives only named Git paths; no working-tree assets, env, local storage or operator SQL enters
this stage. Use Python **3.14** (put the real Python 3.14 executable directory on `PATH`) and Node
**24.x**. The build needs no database, signing secret, project link or provider token.

```bash
./scripts/prepare-vercel-preview.sh --full /path/to/new/full-preview-stage <reviewed-commit>
cd /path/to/new/full-preview-stage
uv sync --frozen --no-dev --extra hosted --no-install-project
bash scripts/build-vercel-workspace.sh
```

The Git project uses the same install/build commands from `vercel.json` at repository root (FastAPI).
Vercel installs the locked dependencies, not the TimeTrace wheel, and bundles its source without
migration, seed or restore tooling. Run operator commands only from the reviewed checkout.
The build recreates `deploy/vercel/workspace-assets/` using locked `npm ci` and Vite, copies the shared
browser allowlist, and seals the index, CSS, JS (including lazy chunks), and common assets with a
relative-path SHA-256 manifest. The function includes this directory next to `git_app.py`; neither
published CDN assets nor a pre-existing SQLite/React installation is needed. The Git entrypoint
refuses incomplete assets even with otherwise valid configuration. Assets and page/API routes are
served through the app with `Cache-Control: no-store`; there is no CDN/public asset copy. Opening `/`
on a qualified deployment leads to Agenda. Local loopback qualification remains separate.

The Git entrypoint refuses untrusted or missing project metadata (`VERCEL=1`, both environment
variables `preview`, generated `VERCEL_URL`, GitHub `sinsenti/TimeTrace`, Git ref `dev`, commit SHA).
It also requires the full Preview variables below. Missing configuration/assets gives a health-only
503 app; with config present but an incompatible/unavailable PostgreSQL schema, health, pages,
assets and data requests fail closed. The full Preview also remains unavailable until its
starter installation decision is committed by the explicit synthetic provisioning step below.
Readiness and dashboard GETs do not install starters; deleting the last board leaves the installed
workspace ready and empty, even after restart. There is no runtime migration or SQLite fallback.
Every write requires the **exact generated deployment origin** (not a branch alias). Non-DELETE writes require
JSON; bodyless DELETE requires that same Origin, no `Content-Type`, and an empty body. Cross-site
requests are refused and existing per-operation preconditions still apply. The existing hosted
capabilities govern unavailable Google Calendar, Assistant, raw SQL, daemon/OS-only behavior, and
in-app-only notices; see [release dispositions](hosted-release-dispositions.md).

Task workspace reads may receive the same app revision as a strong `ETag` on an uncompressed
response and prefixed with `W/` on a compressed response. The React client accepts either form
only for the app's full quoted SHA-256 revision, compares the full hash and sends the strong form
in `If-Match`. Missing, malformed or different revisions block revisioned changes. A 200 on task reads
is not proof of readiness: verify the exact task's visible title, properties and own history.
The packaged browser regression replays the observed header rewrite over real PostgreSQL reads
and also checks genuine 404 and revision mismatch behavior.

### Later operator checkpoints (#157; separate authorization)

1. **Keep a compatible full Preview rollback artifact and inert Production unchanged.** The
   retired API-only project/database is not a fallback. Use a separate owner-only
   protected project; before putting any data or credentials in it, verify **Vercel Authentication →
   All Deployments**, system variables enabled, fork protection on, and no bypass, exceptions,
   share links, external approvals or extra members. If configured with Git, keep new deployments
   blocked during setup, authorize only `sinsenti/TimeTrace`, and enable only trusted `dev` Preview
   builds. Keep `main` Production inactive and without credentials. If Vercel requires a first
   Production deployment on the new project, use only a protected, credential-free placeholder;
   verify owner-only access and 503 health before proceeding. Never change the existing pair.
2. **Provision a separate synthetic Neon project/database** `timetrace_full_preview`. From the
   reviewed checkout (not the staged function), set `TIMETRACE_DB_FILE` to an absolute unused path
   under a fresh temporary directory. Independently verify the project's direct hostname in Neon.
   Supply its direct URL privately as `TIMETRACE_HOSTED_MIGRATION_URL` only in the operator shell;
   do not store it in `.env`, staging, or Vercel. With `uv sync --frozen --extra hosted`, run:

   ```bash
   uv run --no-sync python -P -m timetrace.db.hosted_migrate --full-preview --neon-preview-endpoint "$DIRECT_HOST"
   uv run --no-sync python -P -m timetrace.preview_seed --full-preview --neon-preview-endpoint "$DIRECT_HOST"
   ```

   Optionally add `--busy --timezone America/Los_Angeles` to the seed command, but only on the fresh
   target. Do not skip the seed step for a full Preview or its disposable loopback package check:
   migrations alone intentionally leave the workspace unavailable. Re-run neither seeder against a
   populated target. Both commands require the exact verified direct endpoint and the separate
   database name; neither accepts the runtime role.
3. **Grant only runtime access.** In `psql` as the migration role on the verified database, create a
   new plain SQL login (`CREATE ROLE timetrace_full_runtime LOGIN`) and set its password with
   `\password timetrace_full_runtime`. Apply `deploy/vercel/full-preview-runtime-grants.sql` to that
   reviewed schema. Do not create the login as a privileged Neon Console role. Keep the migration
   login/URL local to the operator; remove it from the shell when finished. Use the restricted
   role's **pooler** URL named `timetrace_full_preview`, with `sslmode=verify-full` (optionally
   `channel_binding=require`). Scope exactly these settings to **Preview / dev**:

   | Setting | Purpose |
   | --- | --- |
   | `TIMETRACE_FULL_PREVIEW_ENABLED=1` | Opt into this target only. |
   | `TIMETRACE_FULL_PREVIEW_DATABASE_URL` (sensitive) | Pooled, restricted runtime URL. |
   | `TIMETRACE_HOSTED_CORRECTION_SECRET` (sensitive) | Stable, high-entropy server-only signing secret (at least 32 bytes). Keep identical across fresh processes and redeployments; do not print it, use a `VITE_` variable, or casually rotate it while signed reviews are pending. |

4. **Verify before enabling use.** Once #156's final candidate has passed, check the exact SHA,
   Preview/Git metadata, Python 3.14, Node 24, function size, manifest and lazy asset delivery on
   the protected Git deployment. Check signed-out and unrelated-account denial, plus owner access,
   on the generated URL and all aliases for pages, assets, health and data APIs; do not use bypass
   headers or a Vercel CLI authentication bypass. Verify same-origin CRUD, phone and desktop,
   supported workflows, excluded routes, signed correction, exact Stop receipt/readback after
   a cold process/Neon idle, and timing/quota observability. Local status checks do not prove these
   gates. If protection/privacy fails, disable the full enable flag, revoke the new restricted
   role and remove the affected full deployment. Retain the compatible known-good full Preview
   rollback target if it is still protected. Owner acceptance, Production and personal-data import
   are separate decisions.
