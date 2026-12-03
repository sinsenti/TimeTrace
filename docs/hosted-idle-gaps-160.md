# Retained hosted timer inactivity gaps (#160)

## Agreed seams and first red

Under #138, tests use public FastAPI operations on disposable restricted-role PostgreSQL,
actual SQLite snapshot/import, and the existing built React IdleReview. SQLite public timer
regressions retain the local contract. No activity sampler, automatic pause, native delivery,
new screen, plan inference or unrelated timer action is added.

The first product red, on `3e8b7125`, is
`test_imported_gap_resolves_exactly_once_and_recovers[claim-600]`: actual migrated SQLite
snapshot/import succeeds, the exact retained gap reads back, then POST
`/timers/{id}/resolve` returns `404 {"detail":"Not Found"}` instead of 200.
An earlier fixture setup error omitted required exported Preferences; that is not product red.
The offline fixture explicitly contains a retained gap, not simulated hosted activity.

Qualification is in progress. This is not a #156 whole-candidate, Preview, Production or owner
acceptance receipt. The #154 E5 and #150/#155 recovery constraints remain in force.
