# Protected Production cutover preparation (#197)

[Decision and readiness tracker](https://github.com/sinsenti/TimeTrace/issues/197). Use a separate
Frankfurt Neon project for Production. Leave the synthetic `dev` Preview and its credentials
unchanged. The separate Production database is provisioned but empty. Its separate Vercel project
has a credential-free, inert placeholder behind Authentication on all deployments. Signed-out probes
on the stable and immutable URLs redirect to sign-in; the owner session sees the placeholder.
This is not a deployment of the app or proof of unrelated signed-in non-member denial.

## Production guard (local only)

The Git entrypoint selects `timetrace.hosted_production.create_production_app` only for the
Production environment. The placeholder project remains unlinked with builds ignored. The factory
requires both Vercel environment fields to be `production`, GitHub `sinsenti/TimeTrace` on
`main` with a full commit SHA, an explicit enable flag, and sealed assets. The configured
`TIMETRACE_PRODUCTION_HOST` must match Vercel's `VERCEL_PROJECT_PRODUCTION_URL`. Reject other
HTTP hosts, rather than forwarding them to a protected workspace or treating them as write origins.

Accept only the exact configured `TIMETRACE_PRODUCTION_POOLER_HOST` with the
`timetrace_production` database, `timetrace_production_runtime` role and verified TLS through
`TIMETRACE_PRODUCTION_DATABASE_URL`. Require a stable Production-only correction secret through
`TIMETRACE_HOSTED_CORRECTION_SECRET`; refuse Preview settings and migration credentials even if
empty. [`production-grants.sql`](../../deploy/vercel/production-grants.sql) keeps the workspace
runtime, offline installer and SELECT-only backup logins separate. Verify there are no inherited
role memberships and that runtime cannot change the schema revision. Provisioned project/database identity and the role's actual grants require provider-side
verification; host syntax and configuration checks cannot prove project separation or membership.

Production requires the workspace installation record to exist, not the synthetic Preview's
starter-dashboard flag to be true. An imported workspace with no dashboards must remain empty and
usable. The sealed entrypoint test proves fresh migrations alone stay unavailable and a fake
legacy import becomes ready without seeding starters.

The runtime guard is not authentication. Before wiring a reachable Production build, verify the
Vercel project applies Authentication to **All Deployments**, permits only the owner, has no
bypass, and denies access to the stable and immutable URLs for signed-out and unrelated signed-in
visitors. Verify the trusted Git build and exact qualified SHA. Test with synthetic data before
connecting personal data. Do not select the new factory on current `dev` or in manual Preview.

## Cutover evidence still required

- **Import:** start from a stopped, consistent source archive and explicit browser reporting context.
  The offline `prepare_sqlite_copy` seam takes authenticated archive bytes and upgrades only a new,
  private SQLite copy to the pinned source revision. It has a fake `0032` fixture, checks SQLite
  integrity before and after the migration, and never opens or changes the live source. It is an
  operator-only module excluded from the web function. `hosted_cutover.import_production_archive`
  authenticates the archive, pins the explicit direct TLS endpoint and checks the actual SQL session
  inside the insert/readback transaction. The installer remains separate from the runtime role and
  refuses unresolved timer/receipt state or a nonempty target. The test drives this operator with a
  fake archive and real disposable PostgreSQL; the endpoint/TLS guard is tested without cloud access.
  The existing synthetic loopback rehearsal flags are unchanged.
- **Data ledger:** verify native records, exact intervals, recurrence anchors/exceptions, linked
  work, Preferences and receipts. Keep unsupported integrations, credentials and Assistant
  records archived; preserve saved SQL definitions without executing them. Protect the full source
  archive and the separately held encryption/signing material.
- **Rollback:** preserve the original SQLite file as an archive, not a second writer. After hosted
  writes begin, freeze hosted writes and restore the **latest** verified encrypted PostgreSQL
  snapshot to a second compatible target; do not reopen stale SQLite. Production backups encode
  the authenticated source endpoint and cannot be restored back over it or through a backup role.
  The local Production-shaped recovery test verifies an exact post-switch saved interval and receipt
  on a second disposable server. Still verify the live operator grants and app before real cutover.

See the [existing fake-data rehearsal](hosted-import-rehearsal-155.md) for lower-level evidence.
The local guard tests use fictional inputs and a stub composition seam only. They are not a cloud
smoke, a production-shaped import, or a release qualification. Keep any authorized private source
capture evidence outside this repo. No personal data uploads, `main` changes or app release are
part of this checkpoint.
