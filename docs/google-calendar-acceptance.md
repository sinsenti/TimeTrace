# Google Calendar assembled backend acceptance (#107)

Scope: amended [#96](https://github.com/sinsenti/TimeTrace/issues/96), including the owner-approved
[#102](https://github.com/sinsenti/TimeTrace/issues/102) v1 exception. This is backend evidence for
[#94](https://github.com/sinsenti/TimeTrace/issues/94), not a Notifications UI or live-account receipt.
Historical checkpoints in [the backend contract](google-calendar-backend.md) remain intact.

## Final local integration disposition

**Accepted on `integration/google-calendar-backend-96`, not deployed.** Source reviewed and tested
at `1ab35583e0d63ed6b5d6a470b05351bfcc3a49d2`, based on `1f1808a2`. This summary supersedes all
pending or candidate status in the historical receipts below; their original failures and limits
remain as measured. Independent Standards and Spec rechecks found no remaining issues.

- Full Python: **1,639 passed, 2,469 warnings** using two workers. The tested repair and the
  integrated source tree are identical. Fresh checks on the integration checkout: **72 passed**
  across the native-occurrence and fresh/copied Google migration cases. Alembic has one `0032`
  head. Scoped Ruff, formatting and whitespace pass; the whole-repository Ruff baseline remains
  separately reported below.
- Beyond the historical checks, public HTTP coverage exercises native-series exceptions moved
  outside the display window, unchanged occurrence edits resolved on demand, and deliberate
  **Use Google version** after a local-only overlay. Native callers can preview and confirm via
  `/google-calendar/native-occurrences/{identity}/use-google-preview` and
  `/google-calendar/native-occurrences/{identity}/use-google`. Preview does not capture a native
  occurrence. Confirmation is scope- and version-bound, makes no Google write, and preserves
  unrelated overlays, Original plans, and recorded work. Restart and stale/protected cases are
  covered with isolated SQLite and fake Google.
- No remote merge or deployment, real-account/provider verification, Notifications UI, local
  all-day event creation, or provider-side **This and following** split from TimeTrace. The split
  remains a separate follow-up in [#108](https://github.com/sinsenti/TimeTrace/issues/108).

## Historical #107 candidate checkpoint

At this checkpoint the coordinator repair passed focused acceptance and real-socket checks, but a
valid final full-regression result was still required. Shared-host startup deadlines blocked the
repaired full run. This record is retained so those initial failures are not mistaken for passes.

## Provenance and safety

The managed writer starts at `d0f2fc52cfe019e44ee60757e91e608ce5d75c5c`, containing reviewed #102,
`b11ba9d8` (#105) and `c66a8a27` (#106) as verified ancestors. Only #107 was claimed, for sinsenti,
after an explicit-repository, per-command credential check returned ADMIN. Upstream implementation
issues are still open; ancestry is not an issue-closure claim. No source integration ref is updated
by this writer; latest integration is merged into its own checkout before delivery.

Absolute private DB, timer and TMPDIR settings were exported before application imports; desktop
sends were disabled. No process-wide idle override was applied. Existing individual daemon fixtures
control their own background loops. All data/accounts/credentials are synthetic. Google is replaced
only at its transport boundary. No personal database, live Google, real-provider write, deployment,
frontend change, remote push or ticket closure is authorized or claimed.

## Acceptance map

All listed Python suites run against the production daemon app, using HTTP requests, migrated
private real SQLite and fake Google. `test_google_calendar_http.py` additionally binds a real
Uvicorn socket and checks sanitized callback logs. The migration suites inspect synthetic SQLite
only to prove schema/data preservation, not as a substitute for public behavioral readbacks.

| Contract | Source-named evidence |
| --- | --- |
| Ordinary stage, both roles off, no write grant; source copies, DST, unanswered/redacted/declined and date-only exclusive ends | `test_google_calendar_api.py`, `test_google_calendar_http.py`; zero native credit and provider writes asserted |
| Pagination, complete page sets, expired cursors, failed resets, independent coverage, access loss, backoff, startup/resume/pause and manual coalescing | `test_google_calendar_api.py`, persisted interpreter lifecycle in `test_google_calendar_migration.py` |
| Separate owned destinations, selected visibility versus authority, initial/new publication, replacement/disable/disconnect, unchanged native credit | `test_google_calendar_publication.py`, `test_google_calendar_work_publication.py`, combined two-role scenario in `test_google_calendar_acceptance.py` |
| Two-way plan identity, Originals, same-field conflict, unrelated fields and protected deletion | `test_google_calendar_plan_sync.py` |
| Local-only following/All overlays, private exception resumption and real restart | `test_google_calendar_local_scopes.py`, `test_google_calendar_recurrence.py` |
| Zero-write refusal for direct Google following split; supported Google-origin predecessor review, independent taskless successor, unchanged history/work | `test_google_calendar_following.py` |
| Native master publication and conditional/reviewed supported master changes, partial pages, ownership/version races and lost-ACK restart | `test_google_calendar_series.py` |
| No proposal credit before approval; backlog/backdating, stale previews, decline, selected mixed batches, overlap/timer guards and goals | `test_google_work_review.py`, `test_google_work_overlap.py` |
| Linked-work review, native edits, explicit removals, preserved credit, same event identity, uncertain PATCH/DELETE restart | `test_google_work_lifecycle.py`, `test_google_work_lifecycle_integration.py` |
| Privacy-safe batch action counts, dismissal versus decline/cancel, stale/destination states, account isolation, decision-time 30-day expiry | Ten scoped HTTP/lifecycle cases in `test_google_calendar_acceptance.py` |
| One intended Google event and one native interval after accepted insert/lost ACK, with unchanged one-hour native credit | New three-interpreter acceptance case, plus retained publication and work-lifecycle restart tests; retry GETs the fixed ID without another insert |
| Fresh full Alembic chain, synthetic SQLite backups of 0013 through 0031, exact old columns/rows including native associations, private overlays and uncertain master/work intents; FK integrity and daemon boot | `test_agenda_migration.py`, `test_google_calendar_migration.py`, `test_google_calendar_recurrence_migration.py` (new populated 0031 backup case) |

## Verification record

Measured final combined results are recorded with the delivery commit. Red-first checkpoints and
non-final/failed invocations are retained rather than relabeled as inherited failures:

- Missing action endpoint: new test failed at HTTP 404, then passed after the scoped repair.
- One-action-per-batch test failed against per-proposal presentation, then passed after grouping.
- Resolution-retention test failed when expiry began at inbox read, then passed after operation-time
  snapshots. Manual coalescing remains nonblocking and passed in the focused import suite.
- Intermediate test assertions incorrectly compared create-only `warnings` to GET work, and expected
  a materially changed proposal to retain the old batch identity. Both were corrected to use public
  native GET snapshots and the existing new-batch contract; no domain protection was weakened.
- Pre-coordinator-repair acceptance/fresh-and-copied migration run: 14 passed, 24 warnings, 133.73s
  (146.73s measured wall time). The original 13 changed/new Python files passed scoped Ruff and formatting.
- Early shared-code/migration full run was interrupted to freeze the final batch/retention revision:
  1027 passed, 1488 warnings, 649.06s; exit130, incomplete, not a final-revision full pass.
- Focused action/import run: 38 passed, 111 warnings, 137.53s. Earlier action/migration run:
  11 passed, 15 warnings, 85.07s (before batch/retention refinements); these are not final full receipts.
- Combined two-role/selection/replacement/approval scenario: 1 passed, 3 warnings, 4.36s.
- Node regression: 1053 passed, zero failed/skipped, 22.55s wall time; no frontend files changed.
- Final coordinator/action follow-up: all 10 acceptance cases passed, 27 warnings, 301.88s
  (366.25s wall). Held-discovery concurrency plus both unchanged real-socket tests passed:
  3 passed, 3 warnings, 126.91s (157.40s wall).
- A combined follow-up command hit its 180s tool limit and was terminated with partial output.
  The new restart scenario separately hit the shared helper's 45s process cap during startup on a
  heavily loaded host. Its three private child processes now use an explicit 180s cap, leaving
  every existing caller at 45s; no provider/native assertions or domain-clock rules changed.
  The subsequent 10-case pass includes all three actual interpreters.
- First frozen full run: 1579 passed, 1 failed, 2290 warnings, 1743.01s
  (1757.36s wall). The real-socket import test read no events: a presentation finalizer held the
  shared operation lock, and Sync now incorrectly reported an in-flight sync that had never started.
  A red-first public HTTP/held-Google-discovery regression reproduced the same coordinator defect.
  The coordinator now coalesces only actual sync runs and waits for other operations; this is a
  repaired integration defect, not an inherited lint/test failure or a relaxed socket assertion.
- Repaired full run: 134 passed, 4 timed out, 1233 warnings, 372.28s
  (430.71s wall), then intentionally interrupted for diagnosis (exit2). All four failures were
  existing 45s child-process deadlines in Agenda migration startup guards: unversioned database,
  missing Alembic assets and truncated-chain checks for 0032 and 0014. These are not classified as
  inherited or waived; no existing deadline/guard was relaxed. Load exceeded 40 on eight CPUs.
  At this candidate commit, a serial retry of those exact four cases and a bounded opportunity for
  a final committed-source `-n 2` run remain pending; actual follow-up belongs to the delivery artifact.
- All 14 changed/new Python files pass scoped Ruff/format checks, and whitespace checks pass.
- Full Ruff: 17 findings in the 0002 migration, CLI commands and analytics service. Both output streams
  from uncached checks byte-match a private `git archive d0f2fc52` baseline, and the three source files
  are byte-unchanged. The existing models-noqa warning is also reproduced. No global lint-clean claim.

## Explicit limits

No live authorization/renewal/account behavior or real-provider concurrency is certified by a fake.
No browser/Notifications UI, desktop send, physical accessibility, deployment or real-account smoke
check was run. Direct provider-side following splits and their two-leg recovery belong to #108 and
remain unimplemented/unrun, not acceptance failures under the amended v1 contract. Existing specific
recurrence rule/zone/anchor-mapping refusals remain visible, not approximated or claimed as supported.
No exhaustive cross-product of accounts, roles, timezones and native workflows is claimed.
Independent review and parent integration are separate from these software receipts.

## Retained-source final validation recovery (2026-11-29)

This appended receipt supersedes only the pending final-regression gate above, not its historical
failures or explicit limits. The retained candidate was clean at
`18559d2844a4ac0450ad8778781f2df40bd4f0e8`; all 14 prior repaired-input SHA-256 entries matched.
The latest local `integration/google-calendar-backend-96` remained
`d0f2fc52cfe019e44ee60757e91e608ce5d75c5c`, verified as an ancestor before and after validation.
No implementation or test inputs were changed or rebuilt.

The prior committed-source four-case serial diagnostic remains a failed receipt: 2 passed,
2 failed at the existing 45s startup deadlines, 209.20s (255.54s wall), exit1. The unversioned-old-DB
and missing-Alembic-assets cases timed out; both truncated-chain cases passed. Those failures are
retained, not relabeled inherited or waived. The earlier full-run coordinator defect remains a
repaired product defect covered by the existing focused and unchanged real-socket receipts above.

A bounded local wait allowed at most 45 minutes, sampling host load once per minute. After 1442s,
one-minute load on eight CPUs trended below 16 for two consecutive observations (13.09 then 9.07),
down from 31.42 initially. No unrelated process was stopped, reniced or otherwise controlled.
Exactly one new full Python invocation then ran on the committed candidate:

```bash
uv run python -P -m pytest -q -n 2 --dist=worksteal tests/
```

**1581 passed, 2293 warnings, 822.92s; 826s measured wall, exit0.** The run started
2026-11-29T18:54:10Z and ended 2026-11-29T19:07:56Z. A 5400s outer safety bound scoped only this
new test command; it did not expire. Existing subprocess/assertion deadlines were unchanged.
No targeted cases were rerun. New private absolute DB/timer/TMPDIR were set before imports,
normal idle settings and niceness0 were retained, desktop sends were disabled, and the existing
fake-Google/fake-provider seams were used. No personal data, real authorization or live provider
operation was used.

All 560 tracked source/test/runtime-configuration inputs matched before and after the full run;
the tree remained clean. The SHA-256 of that full input manifest is
`61cab6d8f34d5bf1c2f6a8801b76626c5f0b6b395893e60ab1aaa8522caa2d3b`.
The full Python output SHA-256 is
`20b642f5a6b72ee963156fb336cec9675169b1f58c64efbeaeebab61c26aa49a`;
the bounded load-observation log SHA-256 is
`0275d25909bea65ff64da9b30f7eabb60b88e9659b2e8f1ab2a7dec3f808df1b`.
The external delivery receipt retains exact log paths and the previous blocked receipt unchanged.
Only this evidence appendix is committed after the passing run; executable/test inputs remain
identical. Prior focused/API/socket/migration/Node/lint evidence and failed attempts above remain
valid bounded historical receipts, not new reruns. Full Ruff still has its 17 proven baseline
findings; no global lint-clean claim. No new product defect was identified in this recovery.
Independent review and parent-owned integration remain required; #107 stays open. No integration
checkout edit, remote push, deployment or GitHub issue write occurred.

## Independent final-review repair verification

The fresh managed repair checkout and its local integration ref both started clean at
`877d786d1f154c0dcb43982d215e654a4b25effa`, with
`1f1808a267e30e321d5132b1fbf981b2c8e787f0` verified as an ancestor. Both independent review
reports were read completely and their six findings confirmed against the current call paths:

- Native published instances were skipped before move/cancel handling. Red-first HTTP tests now
  cover both changes, stable anchors after accepted master timing changes, unchanged-slot suppression,
  private overrides and exact Use Google resumption, stale linked-work review, unfinished-timer refusal,
  same-field conflict consent and elapsed read-only history. This fixes the source finding without
  changing the accepted #108 provider-split deferral. The old unchanged-expansion suppression test is
  still correct, not evidence that changed instances should be ignored.
- Manual virtual recording used raw geometry and omitted overlay text. The regression now captures
  effective current geometry/text, raw Originals, one work row and a replayed receipt while paused.
- Work publication chose the task title above its associated block. The HTTP regression now verifies
  block precedence, stale-preview refusal after a block rename, and entry-note-only publication.
- Work-review timestamps were serialized as timezone-less UTC. HTTP assertions now require explicit
  UTC on both success and retry times using the existing serializer.
- Scope writers directly assigned native fields. Accepted sync staging now goes through
  `SessionService`, preserving caller-owned transactions and adding shared revision/history guards.
- Four master consent parsers duplicated the exact same format/validation. A shared parser retains
  all four operation-specific error messages; native malformed-consent HTTP checks pin those errors.

No finding was waived or proven false. Existing safe suppression and the distinct split deferral
were retained; neither supersedes the two confirmed P1s.

### Measured verification

All behavior tests use the production daemon HTTP API, migrated isolated real SQLite and fake Google.
Private absolute DB/timer/TMPDIR paths were set before imports; process-wide idle defaults were retained,
and the new native-instance suite explicitly enables normal idle detection. Existing other daemon
fixtures retain their scoped background-loop controls. Actual desktop sends were disabled.

- Final full Python: **1598 passed, 2346 warnings, 1173.58s**, with
  `uv run python -P -m pytest -q -n 2 --dist=worksteal tests/`, exit0. This includes overlapping
  receipt, timer, work, Agenda, native recurrence, real-socket Google and fresh/copied migration suites.
  All source/test inputs are hash-checked unchanged across this run; only documentation is appended
  afterward. No schema/migration input changed and Alembic still reports one 0032 head.
- Broad focused run: **322 passed, 770 warnings, 778.23s**, two workers, covering all Google suites,
  native recorded work, recurrence service and Agenda complete flow. A subsequent narrow guard avoids
  capturing an unaccepted provider change that was withdrawn; the final full run includes that guard.
- Node: **1053 passed**, zero failed/skipped. All application static JS files pass `node --check`.
  No frontend source changed; these are regression/syntax checks, not browser acceptance.
- All 14 changed/new Python files pass scoped Ruff check and format check; whitespace checks pass.
  Full Ruff retains **17 findings** in the same three unchanged baseline files. Both stdout and stderr
  byte-match an isolated archive of the incoming repair HEAD, including the models-noqa diagnostic.
  SQLite/Alembic deprecations and the existing task `created_at` serialization warning remain visible;
  no clean-global-lint or warning-free claim is made.

### Retained failed/intermediate evidence

The initial manual-overlay test failed on current geometry; after the fix an independent plan-count
assertion incorrectly counted the separate provider context and was corrected to compare the native
cohort and exactly two captured plans. Initial move/cancel, linked-work review, block-title and UTC
status regressions failed at their reported defects before passing. One edit-script invocation used
an unavailable `python` executable (no edit occurred); it was rerun with `python3`. A serial combined
command hit the 180s tool bound after partial output, so it is incomplete, not a pass. Intermediate
scoped Ruff found long lines, subsequently formatted and rechecked. Earlier delivery failures above
remain retained, not relabeled inherited or erased by these passing runs.

No live Google account/credentials, personal storage, frontend/browser action, real notification send,
provider split, deployment, push or GitHub issue write was used. No new migration was necessary.
Real-provider behavior and exhaustive account/timezone cross-products remain unverified; independent
review and parent integration are still separate acceptance gates.
