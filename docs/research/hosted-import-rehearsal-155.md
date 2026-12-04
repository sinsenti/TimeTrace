# Synthetic import, encrypted recovery and rollback rehearsal (#155)

Under [#138](https://github.com/sinsenti/TimeTrace/issues/138), on integration base
`3add5e87`. This is an **offline, synthetic-only operator workflow**, not a deployment,
production importer, personal-data approval, browser migration wizard or SQLite fallback.
The implementation is [`db/hosted_rehearsal.py`](../../src/timetrace/db/hosted_rehearsal.py).
No new schema, migration rewrite, source reconciliation or revision stamping is involved.

## Authority and prerequisites

Stop **all** source writers before taking the coordinated snapshot, and all target writers
before import/restore/cutover backups. `stopped_synthetic=True` is an explicit operator
attestation, not automatic process discovery or a distributed writer fence. Keep the old
SQLite source stopped and archived after switching; never restart it as a writer. Failure
before release means keep writes closed, preserve evidence and recover explicitly.

Use a private temporary HOME/data directory and an environment allowlist **before imports**;
never source the repository/root environment or inherit personal daemon/provider settings.
See [isolated development](../development.md#isolated-development). Explicit database URLs
must select `127.0.0.1`, database `tt_spike`, and an isolated `spike_<32 hex>` schema through
`options=-c search_path=spike_<32 hex> -c statement_timeout=5000`. Cloud URLs, public-schema
URLs and missing URLs are refused. This deliberate rehearsal restriction is not a future
personal-data migration interface.

Prepare fresh targets with the existing **forward** `migrate_hosted(explicit_url)` operator
step. Never stamp, downgrade, run metadata `create_all`, or migrate inside HTTP startup.
Schema and exact table inventory must match the installed release. Additional unaccounted
tables block backup/import rather than disappear. Nonempty targets and modified bootstrap
statuses are refused. Only migration-created status/Preferences/timer bootstrap rows can be
replaced, inside the same transaction as data installation and exact verification.

Keep migration/import credentials out of the web runtime. Installation requires native-table
SELECT/INSERT, bootstrap DELETE and table-lock privileges (UPDATE/DELETE suffice for the lock),
not superuser, role creation or schema creation at runtime. Grant the runtime only the
workflow-specific privileges in the existing slice runbooks. A SELECT-only backup role needs
schema USAGE and table SELECT, no DDL/writes. Tests prove restricted-role HTTP readback,
read-only capture, denied runtime writes and mid-install rollback using a revoked INSERT.

## Operator sequence

The public Python functions take explicit arguments and never choose an ambient target.
They return safe counts/digests or accounting; do not print URL objects, file contents,
keys, signed approvals or receipts to shared logs. Keep returned manifests private too.

1. With the synthetic source stopped, call
   `snapshot_sqlite(source_db, timer_file, new_archive_dir, stopped_synthetic=True)`.
   Supply the timer file separately; no sibling key path is guessed. SQLite's backup API
   opens the source read-only, verifies a supported revision and foreign keys (see
   [Statistics starter migration](../statistics-starters.md) for `0034` and `0035` compatibility),
   and writes an exclusive private archive plus exact SHA-256 manifest. The source is not
   upgraded or modified. Preserve any additional recovery artifacts explicitly.
2. Export the **supported** browser Preferences subset explicitly (the
   `WorkspacePreferences` contract). Pass that object to
   `import_snapshot(archive_dir, target_url, preferences=export, stopped_synthetic=True)`.
   Do not substitute cloud-host timezone/default browser preferences for the source reporting
   context. Separately protect the complete browser export, including unsupported settings;
   supported-subset selection is not permission to erase the rest.
3. An unresolved `pending_operation`, unfinished database receipt, invalid/v1 timer identity
   or enabled OS-idle state blocks qualification. Preserve the snapshot and recover the
   **source** through its supported local workflow under the separately approved operator
   procedure, then take a new consistent snapshot. Never clear a pending field, flip
   `file_finalized`, replay `after_state_json`, silently convert idle settings or discard gaps.
   Import and restore also compare the supplied timer generation with finalized timer-bearing
   receipts; a stale file or contradictory same-generation state is refused, never replayed.
   Valid v2 running/paused/frozen/stopped identities, segments, gaps and retained focus settings
   are copied exactly, not evaluated during import. This ticket does not automate recovery.
   A snapshot manifest authenticates neither writer shutdown nor that two separately supplied
   files belong together: snapshot capture preserves diagnostic inputs, while import/restore
   perform the consistency gate described below.
4. Review the returned per-table counts/digests and `archived` inventory, then verify public
   HTTP reads, reports and operation receipts on the target. Native IDs, timestamps,
   parent/plan/work links, exceptions and correction/goal history are inserted without domain
   service replay. Every native table is read back and compared inside the transaction;
   any constraint, privilege or comparison failure rolls the entire installation back.
5. Generate a **new synthetic** Fernet backup key into an explicit owner-only `0600` file
   outside the archive. `backup_postgres(target_url, new_encrypted_file, backup_key_file,
   stopped_synthetic=True)` uses a repeatable-read, read-only snapshot of every native table,
   authenticates/encrypts it and decrypts the actual written bytes to verify it. Files are
   exclusive `0600`; directories created by the snapshot are `0700`. Existing outputs are
   not overwritten. Reject incomplete outputs rather than attempting an implicit retry.
6. `restore_postgres(encrypted_file, second_target_url, backup_key_file,
   stopped_synthetic=True)` decrypts/authenticates **before** touching the replacement,
   requires the exact migration revision, gates unresolved timer state, restores and verifies
   every table atomically. Use a second disposable PostgreSQL **server**, not just a second
   schema in the original server. Install the pinned application/migration artifact separately.
   This data archive is not a cluster/roles/extensions/schema dump or an automatic release tool.

### Separate archives and secrets

[The #154 dispositions](hosted-release-dispositions.md) still apply. The complete SQLite
snapshot preserves excluded AI/integration configuration, drafts/audit, cached provider state,
FTS and all other source tables; the returned `archived` inventory records counts/digests.
These are **archived, not deleted or imported into hosted provider tables**. Native saved SQL
widget definitions remain byte-exact in dashboards, honestly unavailable and never executed
on hosted. No provider credentials or local encryption keys are loaded by import/backup.

Use `protect_file(explicit_source_file, new_encrypted_file, backup_key_file)` for the complete
SQLite archive and each explicitly named recovery/key/browser-export artifact; `recover_file`
restores to a new exclusive `0600` path. Input archive/key files must be owned `0600` regular
files; symlinks are refused. Preserve absent optional keys as **absent**, not invented values.
Do not put the encryption key in the encrypted archive or the same failure domain. No test
uses personal keys or provider data.

[The #147 signing contract](../hosted-work-corrections-147.md#signing-configuration-and-restore-prerequisite)
requires a separate stable hosted correction secret of at least 32 bytes, provisioned only
through the server secret store. It is not in timer JSON/receipts/native backups. Protect and
restore it separately; this rehearsal's file functions are not cloud secret provisioning.
A local SQLite signing key is not silently adopted as a deployment secret. Losing/rotating
the hosted key invalidates outstanding previews (obtain a fresh review), not finalized
receipts. Tests encrypt/recover synthetic signing material separately, commit an outstanding
signed preview after database restoration with the recovered secret, and read finalized
receipts after a synthetic key rotation.

## Rollback after accepted work

A pre-switch SQLite archive or baseline PG backup is **not** an adequate rollback authority
once new work has been accepted. Freeze hosted writes, preserve an encrypted latest snapshot,
and call `rollback_accounting(baseline_backup, latest_backup, backup_key_file)`. It reports
added/changed/removed primary identities for **every** native table, including recorded work,
correction/goal history, Preferences, timer state and receipts. This is snapshot accounting,
not a claim that every ordinary task edit has an operation receipt or that it can safely be
replayed against a different schema.

Restore the **latest** snapshot onto a fresh compatible PostgreSQL replacement. Verify all
rows/digests, exact finalized operation readbacks, accepted post-switch intervals and live
timers before reopening a single writer. Baseline is only a comparison input; no automatic
merge, loss waiver, stale-file repoint, external-side-effect replay or schema downgrade exists.
If the previous application cannot consume the latest schema/data, keep writes closed and
resolve that release compatibility gate; this ticket does not choose to lose accepted work.

## Reproducible bounded checks

`tests/test_hosted_rehearsal_155.py` uses the approved operator + public HTTP seams, scratch
Alembic SQLite, and two independent disposable loopback PostgreSQL 17 servers. Configure the
existing dedicated primary `TIMETRACE_SPIKE_POSTGRES_URL` and a second
`TIMETRACE_REHEARSAL_RESTORE_URL` (same synthetic database/user contract, different port).
No secret belongs on a command line in an actual operator environment; all checked URLs use
throwaway synthetic passwords. Run under the isolated allowlisted environment:

```sh
uv run python -P -m pytest -q tests/test_hosted_rehearsal_155.py
uv run ruff check src/timetrace/db/hosted_rehearsal.py tests/test_hosted_rehearsal_155.py
uv run ruff format --check src/timetrace/db/hosted_rehearsal.py tests/test_hosted_rehearsal_155.py
```

Coverage includes byte-unchanged source, 130 tasks/257 saved intervals, exact microsecond
endpoints, hierarchy and explicit work links, skipped/moved/projected occurrences, correction
history, task/Day reviews and ratings, explicit Preferences, structured report accounting,
retained SQL unavailability, active timer state and exact finalized receipts. Report comparisons
exclude only per-execution measurement timestamp and duration diagnostics; accounting and
reporting context remain exact. The source SQLite report explicitly uses the same process
reporting timezone as PostgreSQL, respecting its documented localtime limitation.

TDD red checks include the initially absent snapshot/import/recovery interfaces, modified
bootstrap overwrite and omitted unknown-table inventory. Initial implementation/harness errors
(`Path.open` opener, timer response shape, recurrence-anchor precision, report-context/diagnostic
comparison and invalid synthetic SQL spec) remain failed invocations, not product successes.
Focused final counts/checks are recorded in the implementation handoff. No full-suite blocking
run, browser/cloud/deployment/provider/personal-data operation, issue mutation or push occurs.
Independent review and the #156–158 whole-candidate/Preview/device/owner gates remain required.
This bounded fixture is not a production-scale performance or provider secret-store recovery test.

### Executed local checkpoint

Final source checks: **11 passed, 16 existing SQLite/Alembic deprecation warnings** in the
new rehearsal file, with both PostgreSQL servers actually enabled (no skips). Both imported
and restored full-history HTTP readbacks use separate SELECT-only, non-superuser runtime
roles. The receipt/workspace regression selection (`test_hosted_work_receipt_safety_147.py`,
`test_hosted_focus_receipt_safety_150.py`, `test_hosted_workspace_reads.py`) passes **14 tests**,
with **one intentional opt-in browser skip** and two existing serialization warnings.
Scoped Ruff, formatting and whitespace checks pass. Integration merge reports already up to
date at `3add5e87`; only this feature branch is written. Full suites, frontend/browser/device,
Preview, production-scale load and real secret-store recovery are unrun and remain separate
gates. New independent review is required before acceptance.

## Independent-review P1 repair: finalized timer receipt consistency

The initial checkpoint above did **not** prevent a saved Start-era timer file from being
paired with the database after finalized Stop. File finalization alone was insufficient:
that combination could resurrect a running timer beside already-recorded work. The initial
11 passing tests were not evidence against this defect.

The import/restore gate now uses the existing receipt model, without altering it:

- A timer-bearing `after_state_json` contains the complete v2 store snapshot. Its embedded
  global revision must match the receipt's `after_revision`, and that must advance its
  nonnegative `before_revision` by one. The optional public `timer_store_revision` must agree
  too; historical receipts without that newer result field remain supported.
- A DB-only receipt has the exact `{}` after-state sentinel and no timer-bearing result.
  Its resource revisions (for example, a plan's 100 → 101) are **not** timer generations.
  Receipt IDs, prefixes, insertion order, UUID suffixes and wall-clock cutoffs do not select
  the latest timer evidence. Malformed/unknown payloads or multiple timer operations claiming
  the same generation refuse qualification rather than being ignored, even when their saved
  snapshots agree: each timer operation advances the generation in the current receipt model.
- The greatest validated timer `after_revision` is a lower bound for the supplied file.
  A lower file generation is stale. At the same generation the **entire** state must agree,
  not just the selected timer ID, revision or running flag. Failure occurs before any target
  installation writes. Neither source files nor receipts are repaired, replayed or stamped.
- A strictly later file generation is not overwritten or forced equal to an older receipt:
  historical file-only transitions can legitimately advance it. The operator still must
  supply a coordinated, same-installation snapshot with writers stopped. Revision checks
  cannot authenticate arbitrary edits, forged counters or the provenance of a later file;
  uncertain pairing remains an operator recovery gate, not permission to bump a generation.
  Today's ordinary timer HTTP mutations use the receipt funnel. The later-file positive
  test is explicitly a synthetic historical storage-boundary fixture, not an assertion that
  today's HTTP mutations should omit receipts. Sources without timer-bearing receipts still
  rely on the same operator provenance/shutdown obligation.

The new public-seam regression actually starts a scratch SQLite timer, saves the running
file, advances time, finalizes Stop with one recorded interval, and then supplies the old
file. Both independent disposable PostgreSQL targets refuse it. A same-generation running
contradiction is also refused on both targets. Full before/after native backup inventories
prove no target rows changed; source DB/current/stale timer bytes remain unchanged.
Positive cases preserve active and finalized timers plus real DB-only extension receipts
with larger resource revisions through import and second-server encrypted restore, using
SELECT-only HTTP readback roles. The accepted-post-switch-work/signing restore regression
remains part of the focused qualification.

Repair execution: the stale/same-generation tracer first produced **4 failures**, reproducing
acceptance of the bad pair on both PostgreSQL servers. Additional red checks reproduced
misclassified timer evidence, contradictory result-generation evidence and duplicate-generation
evidence before their guards were added. On the final repair source, bounded split invocations
passed **all 25 rehearsal cases**: 14 new cases (28 deprecation warnings) and the original
11 cases (16 deprecation warnings), with both PostgreSQL servers enabled and no skipped
rehearsal case. The existing #147/#150/workspace receipt selection again passed **14 tests**,
with one intentional opt-in browser skip and two existing serialization warnings. Scoped
Ruff, formatting and whitespace checks pass. No full suite, browser rerun, deployment,
provider/personal-data operation, issue change, integration-branch write or push is claimed.
Fresh independent review of this repair is still required.
