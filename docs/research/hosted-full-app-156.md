# Full-app local qualification (#156): post-#161 candidate

Under [#138](https://github.com/sinsenti/TimeTrace/issues/138).
**Current local gate: PENDING the new immutable candidate's full results and independent review.**
The earlier launcher gap is closed by integrated #161, not waived. No remaining required local
product gap is established by the current smoke fixtures. This does not establish private Preview,
Production, physical-device acceptance or permission to import personal data.

## Revision and evidence precedence

| Revision / attempt | Actual result and disposition |
| --- | --- |
| `3e8b71252fc0a3aa0e5eb0c1f377b20f7f01a5c7` | Complete short-TMPDIR run: **1,993 passed, 4 failed, 3 skipped**, exit 1. Three stale six-link navigation assertions and one stale recording-route absence assertion; corrected in #156, not hidden. |
| `43d6eb6ebf232160407840b57b0886be22dc5bee` | **2,017 passed, 3 skipped, 2,939 warnings in 2,497.01s**, exit 0. `final-v2` Node179/frontend90, contract/type/build/syntax/scoped checks and source/artifact hashes pass; global Ruff retains 18 matched findings. Its matrix's launcher FAIL describes that old candidate, not today's source. **This candidate is not rerun.** |
| `c5b95624` integrated #161 | The formerly missing shared launcher now provides real schedule/recent-work/fuzzy ranking. Native/generated cache distinction, forward migration, second-server import/restore and size limits have their own [#161 receipt](../hosted-task-launcher-161.md). |
| `6e67095530940e8292743fe3c2c48497bf3a2d0b` | Normal merge of exact `c5b95624` into this qualification branch only, preserving all #156 test repairs. No integration-branch write. |
| New qualification commit | Exact SHA is recorded in **`.scratch/ticket-156/final-v3/candidate.sha`**. This receipt and one stale exclusion assertion are the only new tracked changes after that merge. Complete rerun pending. |

All original logs, XML, browser observations, metrics and probe fixtures remain under private,
ignored `.scratch/ticket-156/`. They are **local artifacts, not public repository attachments**.
The earlier notes remain in Git history and `resume-c5b95624/pre-161-checkpoint.md`; earlier failed
Chromium long-socket launches, unconfigured manual-Node invocation and phone-entry probe are not
relabeled passing. Old `final-v2` logs/matrix/manifests are preserved unchanged.

## Focused validation of the new composition

Evidence prefix: `.scratch/ticket-156/resume-c5b95624/`.

- **39 passed, zero skipped, 25 warnings in 244.54s**, exit 0 (`smoke.log/.xml/.exit`), serial:
  paired SQLite/PostgreSQL launcher parity (14), actual 1440/390 launcher browser workflows (2),
  forward/cache import/encrypted second-server restore/tamper checks (5), combined fresh/sibling
  schema integration (8), timer capability witness (1), hosted all-page exclusions/outages (6),
  SQLite all-page/fresh-plan-tags regressions (2), and representative #155 exact-history/report/
  active-timer/finalized-receipt import/restore (1).
- Locked frontend install, generated-client freshness, TypeScript, actual Vite build,
  **89 frontend tests** and **179 canonical automatic Node tests** pass. #161 removes its former
  registry-adapter unit test with that adapter; API/browser parity now tests the shared endpoint.
- Scoped Ruff/format and whitespace pass. Global Ruff still reports **18 inherited findings**
  plus the existing models `noqa` warning; combined output byte-matches the original baseline.
  This is not a globally lint-clean claim or permission for unrelated cleanup.

One additional stale assertion was found after merging #161: the timer exclusion test still
expected `GET /api/tasks/launcher` to return 404 on an enabled workspace. `stale-red.log/.exit`
records the actual 200-versus-404 failure. The corrected test checks the real supported suggestion's
exact task ID/title, unchanged empty timer state and zero performed work. The default API-only
composition still returns 404. Unsupported timer writers remain denied. No product behavior,
capability, schema or route is changed to satisfy this test.

The original tag-reset regression remains ported, not skipped: at both widths the real SQLite React
Calendar types/discards a tag draft, saves a tagged plan, opens a fresh empty Tags field and saves
an untagged plan; public exact-ID reads retain each plan's own tags. This is the surviving controlled
`PlanCreate`/`CalendarTagsField` behavior replacing the removed legacy `tags_engine.js` module. The
obsolete Node test was retired only after those browser actions passed; its bytes and first failed
phone-entry invocation remain preserved in the prior evidence directory. Canonical Node uses
nullglob so the absence of remaining automatic `test_*.js` files cannot fabricate a missing-file error.

## New freeze and detached full qualification

The new launcher is `.scratch/ticket-156/final-v3.sh`; results use **`final-v3/` only**. It refuses
another SHA or a dirty tree, captures `product.sha256` and `tests.sha256`, installs locked dependencies,
builds real React and captures `build.sha256`. Terminal checks verify all three manifests, unchanged
HEAD and a clean tree. Do not edit frozen source/tests until this invocation finishes.

Two **fresh independent disposable PostgreSQL 17 servers** bind only to loopback random ports.
`{primary,restore}.{name,container,address,version}` records their exact identities. Each test migrates
its own schema and uses its declared restricted runtime grants; migration credentials are not web
runtime credentials. Both `TIMETRACE_SPIKE_POSTGRES_URL` and `TIMETRACE_REHEARSAL_RESTORE_URL` select
these owned servers. Existing servers, logs and fixtures are retained, not repointed or cleaned.

An environment allowlist supplies private HOME/SQLite state before imports and a short private
Chromium `/tmp/tt156-final.*` TMPDIR. No repository `.env` or personal daemon/provider settings are
loaded. Native delivery/tracing are disabled. Synthetic SQLite idle fixtures receive idle enabled;
hosted/browser subprocesses explicitly disable real observation. Browser traffic stays on its own
loopback origin. `versions.txt` and `launchers.sha256` identify runtime/tool inputs.

All eight source-discovered browser flags are enabled, including the shared flag used by #160/#161:

```sh
TIMETRACE_TASK_BROWSER=1 TIMETRACE_EVENT_BROWSER=1 TIMETRACE_TIMER_BROWSER=1
TIMETRACE_PLAN_BROWSER=1 TIMETRACE_HABITS_BROWSER=1 TIMETRACE_REVIEW_BROWSER=1
TIMETRACE_STOP_BROWSER=1 TIMETRACE_PREFERENCES_BROWSER=1
```

**There is no extra 10k opt-in** in the installed tests. Both representative-size files are ordinary
collected cases and will execute. Their documented database-wide migration advisory lock requires
serialization; running the heavy backfill beside another migration can cause unrelated five-second
lock timeouts. Accordingly the same frozen candidate runs three non-overlapping phases:

1. `python-upgrade-10k`: serial `test_hosted_task_launcher_161_upgrade_limits.py` — existing 10,000-task
   forward backfill, Unicode/typo readback, native ETag detail/edit/rename/stale checks and metrics.
2. `python-size-10k`: serial `test_hosted_task_launcher_161_limits.py` — 10,000 tasks, 1,001 recorded
   intervals, one current plan, repeated public ranking queries, actual candidate EXPLAIN and storage.
3. `python-rest`: full `tests/` with **two workers**, ignoring only those two already-executed files.
   All remaining launcher/import/migration/browser regressions and SQLite/hosted workflows run here.
   For parallel qualification, use an independent disposable `tt_spike` PostgreSQL server per
   xdist worker: set `TIMETRACE_SPIKE_POSTGRES_WORKER_PORTS=<gw0-port>,<gw1-port>` in `python-rest`,
   alongside the usual guarded `TIMETRACE_SPIKE_POSTGRES_URL`. Each server must use the same
   synthetic `tt_test` credentials. Separate schemas on one server still share the database-wide
   migration lock. Use the base URL for serial phases and keep the restore server independent.
   Record and stop each owned worker container just like the primary and restore servers.

Every invocation uses `python -P`; full/browser output is unbuffered. Heavy phases have 30-minute
outer limits and the remainder two hours, with durable terminal exit capture. No suite blocks a
foreground tool call. All three raw logs/XML/exits remain distinct. `python-all.exit` aggregates their
exit statuses; it is not the final release decision.

`collect-all.log` captures the complete collection (expected **2,043 cases**). The terminal
**`collection-coverage.json/.exit`** compares every collected node ID against the union of the three
JUnit files, refusing missing/unexpected/duplicate cases. Only the three already documented
PostgreSQL-specific Stop cases' SQLite skips are accepted; missing browser/database dependencies or
new skips cannot silently qualify the candidate. No check is deleted by phase partitioning.

After all phases terminate, `workflow-matrix.json` and `matrix.log` record actual per-workflow
PASS/FAIL/UNRUN, individual test IDs, skip reasons, command exits and collection coverage. The summary
now derives launcher status from **executed #161 tests**, not the preserved old failing probe. Raw
Ruff failure remains visible; exact inherited-baseline matching is checked separately. Absent terminal
exit/matrix files mean **pending**, not success. No old-candidate suite is rerun to fill new cells.

## #138 workflow mapping and result boundaries

The following prior-full PASS values come from the completed `43d6eb6e` XML/matrix. They are not
promoted to the new SHA. **The new full-run cells remain UNRUN to completion until `final-v3` terminal
receipts reconcile them.** A passing page read is not a workflow-save substitute.

| #138 target / workflow | Prior full result | Current smoke / actual evidence seam |
| --- | --- | --- |
| Tasks: create, properties, tags, subtasks, statuses, completion/deletion guards (1–2) | PASS | Integrated schema/cache/identity checks pass; complete board edit/concurrency/lost-ACK flows are in the new full remainder. |
| Task-to-time discovery | Historical FAIL / gap then | **PASS** paired API and both built browser widths: schedule/recent union-work ordering, labeled fuzzy results, no fuzzy Enter auto-start, explicit Start, exact receipt, independent paused selection and new backend PID. |
| Agenda/Calendar plans, originals, recurrence and date-only events (3–6) | PASS | All page reads and projection ranking/exception context pass; create/edit/remove/cross-view persisted workflows remain separately in the full remainder. |
| Shared timers and reviewed Stop/recovery (7–9) | PASS; three intentional SQLite variants skipped | Launcher-to-timer receipt/Pause/selection/replacement pass; retained-gap decisions/retries and same-day/overnight Stop/consent/race faults remain in the full remainder. |
| Manual recording, corrections, explicit association (10–11) | PASS | Actual Calendar recording/overlap/optional-link/lost-ACK and saved-inspector adjustment/association workflows run in the full remainder, not inferred from page loads. |
| Task/day reviews and ratings (12) | PASS | Page reads pass; explicit save/reload/new-PID/scoped-rating cases remain in full. Session editing/ratings are not this story's task/day requirement. |
| Habits and dated progress (13) | PASS | Page reads pass; both zone-specific log/target/progress/restart workflows remain in full. |
| Goals/caps, supported focus/in-app notices (14) | PASS | Page reads pass; explicit actions, real page closure/controlled three-hour elapsed time/new PID and receipt barriers remain in full. No unattended/OS behavior is inferred. |
| Saved Preferences (15) | PASS | Bootstrap, all-page outages and local non-hosted shell pass; saves/stale-client/late-ACK/reload/Calendar consumption run separately in full. |
| Structured dashboards/comparisons/exports (16) | PASS | Page reads pass; actual widget edits, complete JSON downloads, report inspection, attribution/DST and retained-SQL refusal remain in full. |
| Weekly Review/Calendar Markdown (17) | PASS | Page reads pass; exact-week task/day review destinations, real downloads and real overflow/retry remain in full. |
| Explicit unavailable features (18 / E1–E4/E6) | PASS, bounded | Current route-table and all-ten-page checks pass at 1440/390 with stale storage, shortcut, More and capability failure; retained-data/indirect SQL cases remain separately in full. |
| Private desktop/phone hosting (19) | UNRUN | Loopback/browser layouts are not deployed authentication/denial or physical devices. #157 remains required. |
| Synthetic migration/import/encrypted restore/rollback (20) | PASS: 25 #155 cases | Current native-history/receipt/report import/second-server restore and five #161 cache migration/tamper checks pass. Both 10k phases and the full #155 selection remain in final-v3. |
| One final verified candidate (21) | Previous SHA checked, superseded | New SHA has focused validation only until detached terminal results/review; no partial owner decision or Preview claim. |

## Exclusions, parity limits and next gates

All ten `preview-routes.ts` destinations are exercised: Calendar, Agenda, Tasks, exact task details,
Statistics, Habits, Revision, Focus & goals, Preferences and Weekly Review. Normal hosted visits check
hidden accessible controls and network traffic, with zero page errors/failed HTTP responses/deferred
requests. Every page fails closed under an explicitly fake capability 503 without Preferences reads
or writes; that expected response is the only HTTP failure. Existing #154 cases separately exercise
missing/contradictory capabilities, aliases and Back/Forward/reload. SQLite visits reject hosted
bootstrap and verify fresh-plan tag persistence, not all local saves.

The current actual route inventory includes the supported #161 launcher and #160 resolver; all
**107 deferred method/path entries** remain absent/404/no-store with local SQL off and opted in.
Healthy native task creation/read establishes that this is not denial against a disabled app. E4
retained SQL/indirect dispatch and E5 closed-page/timer recovery are separate real tests, not proved
by a route count. E7 retains local SQLite/provider-fake/sandbox regressions. All-page checks are not
transient-frame, exhaustive focusability or accessibility certification.

Scope is the agreed **#138 supported hosted workflows**, not every duplicate local editing surface.
Local Outline/retained inspector, task-details property/hierarchy editing, active-timer notes/correction/
Split/whole-timer Discard and Start-from-plan differ from the qualified board edits, saved-work
corrections/associations and explicit timer controls. Approved history/protected-plan deletion guards
are not missing permission to erase history. These differences remain visible and are **not newly
inferred release blockers or newly accepted deferrals**. The toolbar's old recurrence-unavailable copy
is stale despite enabled #159 controls. Any actual required contract failure must still be recorded,
not waived by this distinction.

Google, Assistant, raw SQL, OS observation/native delivery, unattended focus and remote CLI retain
[#154's explicit dispositions](hosted-release-dispositions.md). #161's generated caches impose real
storage/write amplification; local 10k timing and EXPLAIN do **not** establish Neon quota suitability,
remote/cold latency or production scale. Those are #157 gates, not new local product failures.

E8 remains incomplete: private Preview aliases/auth/denial/cold functions/latency/quotas, physical
phone Safari/Chrome, AT, real touch, other engines, zoom/motion/forced colors and owner acceptance
are UNRUN. #157 and #158 remain separate. Finish the new terminal matrix and independent local review
before any next release disposition; no integration write, issue operation, push, cloud/provider call,
personal-data use or owner waiver is performed here.

## Independent review repairs — separate local branch (#156)

Review of `e47d9559` established a **P1**, not an accepted omission: imported ordinary and
recurrence-override `legacy_uncertain` rows were filtered out of hosted Calendar/Agenda and exact
selection rejected them. The separate `fix/hosted-release-review-156` repair starts with checkpoint
`85bce7f7947ac9f69e49011ddf56b3b03ec4108e`; it does not change the intentionally frozen running
qualification worktree or qualify that older candidate as containing this repair.

The hosted composition now uses the shared uncertain-history labels/grid/ledger, with read-only
details, exact intervals/notes/identity and cross-view links. No legacy mutation, plan conversion or
performed-work credit is enabled. The narrow typed read is documented in
[the Agenda contract](../agenda-contract.md); it is not mounted in hosted API-only mode. Virtual
anchors still use the existing exact occurrence resolver. Lookup fallback only follows real 404s.
The task detail lookup/missing handling/UTC response preparation now belongs to `HostedTaskService`;
the router still owns its transaction and ETag. Both existing writer-lock wrappers share one
internal dialect reservation implementation without changing their flush/expiry/locking order.
No migration or capability bootstrap changes are involved.

Focused evidence on this branch (not a full release qualification):

- TDD first reproduced the absent typed route and zero visible legacy rows in built Chromium;
  the new service test also failed before extraction. Initial harness/fixture failures are retained
  separately, not counted as successful product regressions.
- **83 passed, 3 skipped, 9 warnings** in the focused task-detail/history/task-management/native-plan/
  recurrence/consent/receipt/session set. The three existing SQLite skips explicitly cover
  PostgreSQL-only receipt, deferred-commit and independent-connection scenarios; their PostgreSQL
  counterparts passed. **4 more exclusion/default-route tests passed** (four browser cases were
  deliberately deselected from that supplemental invocation).
- The new browser case uses an actual migrated synthetic SQLite snapshot imported into disposable
  PostgreSQL and a SELECT-only runtime role. Both Calendar/Agenda render and select both legacy rows;
  cross-view links work. Ordinary IDs, moved override IDs and original virtual anchors resolve
  outside the display window, after reload and across **six real server-process replacements**.
  The inspector has no mutation buttons; there are zero page errors and zero browser writes.
  Expected plan-lookup 404s are part of exact legacy fallback, not an HTTP-error-free claim.
- SQLite/PostgreSQL route regressions preserve microsecond UTC endpoints, recurrence metadata,
  classifications and row counts; work-only reads reject legacy rows. The performed-work report
  credits only the explicit ten-minute recording, not the eighty uncertain minutes.
- Locked frontend install, generated-client freshness, TypeScript, actual Vite build,
  **96 frontend tests** (seven new exact-read cases), **179 canonical Node tests**, scoped Ruff,
  scoped format and whitespace checks passed.

Private synthetic fixtures and raw attempt logs are retained at `/tmp/tt156-review.0Kz34M/`;
final invocation logs are under its `evidence/` directory. Only the owned PostgreSQL container and
test servers are stopped after checks. No cloud, issue write, push, personal data or migration edits.
The full suite is intentionally **not rerun here** while the original frozen qualification runs.
Fresh two-axis review and subsequent final-candidate full qualification remain required; Preview,
physical-device, function-replacement/cloud privacy and owner/Production gates remain unproven.
