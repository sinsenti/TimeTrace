# Protected Production cutover preparation (#197)

[Decision and readiness tracker](https://github.com/sinsenti/TimeTrace/issues/197). Use a separate
Frankfurt Neon project for Production. Leave the synthetic `dev` Preview and its credentials
unchanged. This preparation branch provisions nothing and is not an import or release approval.

## Production guard (local only)

`timetrace.hosted_production.create_production_app` is not selected by the Git entrypoint yet.
It requires both Vercel environment fields to be `production`, GitHub `sinsenti/TimeTrace` on
`main` with a full commit SHA, an explicit enable flag, and sealed assets. The configured
`TIMETRACE_PRODUCTION_HOST` must match Vercel's `VERCEL_PROJECT_PRODUCTION_URL`. Reject other
HTTP hosts, rather than forwarding them to a protected workspace or treating them as write origins.

Accept only the exact configured `TIMETRACE_PRODUCTION_POOLER_HOST` with the
`timetrace_production` database, `timetrace_production_runtime` role and verified TLS through
`TIMETRACE_PRODUCTION_DATABASE_URL`. Require a stable Production-only correction secret through
`TIMETRACE_HOSTED_CORRECTION_SECRET`; refuse Preview settings and migration credentials even if
empty. Provisioned project/database identity and the role's actual grants require provider-side
verification; host syntax and configuration checks cannot prove project separation or membership.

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
  operator-only module excluded from the web function. The remaining operator must refuse unresolved
  timer/receipt state and a nonempty or misidentified destination; never loosen the synthetic loopback
  rehearsal flags.
- **Data ledger:** verify native records, exact intervals, recurrence anchors/exceptions, linked
  work, Preferences and receipts. Keep unsupported integrations, credentials and Assistant
  records archived; preserve saved SQL definitions without executing them. Protect the full source
  archive and the separately held encryption/signing material.
- **Rollback:** preserve the original SQLite file as an archive, not a second writer. After hosted
  writes begin, freeze hosted writes and restore the **latest** verified encrypted PostgreSQL
  snapshot to a second compatible target; do not reopen stale SQLite. Rehearse this sequence and
  verify new accepted work, active timers and receipts before any real-data cutover.

See the [existing fake-data rehearsal](hosted-import-rehearsal-155.md) for lower-level evidence.
The local guard tests use fictional inputs and a stub composition seam only. They are not a cloud
smoke, a production-shaped import, or a release qualification. Keep any authorized private source
capture evidence outside this repo. No data uploads, cloud mutations, `main` changes or app release
are part of this checkpoint.
