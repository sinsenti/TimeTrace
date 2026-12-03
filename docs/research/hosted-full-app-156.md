# Full-app local qualification (#156): frozen rerun handoff

Under [#138](https://github.com/sinsenti/TimeTrace/issues/138). **Release gate: BLOCKED.**
The complete new-candidate suite is pending; launcher parity remains an unmet requirement.
This receipt does not authorize Preview, Production, personal import or a new release omission.

## Candidate, history and evidence location

The original product candidate was `3e8b71252fc0a3aa0e5eb0c1f377b20f7f01a5c7`.
Its complete short-TMPDIR run finished **exit 1: 1,993 passed, 4 failed, 3 skipped,
2,904 warnings in 2,335.43s**. All old logs, XML, browser observations, fixtures and the original
retained-gap probe remain under the private, ignored `.scratch/ticket-156/` directory.
They are local evidence, **not publicly reachable repository attachments**.
The earlier in-progress prose is retained verbatim at
`resume-9b512aac/original-checkpoint.md`; its pending-run and gap-blocker statements are historical.

This qualification worktree alone was fast-forwarded to the clean integrated
**`9b512aacb6fae3075eac79dc2e88e1d445bfa1bf`**, incorporating
[#160 retained-gap resolution and explicit retry](../hosted-idle-gaps-160.md).
The #156 continuation changes tests and this receipt only, not product code, contracts, grants,
migrations or deployment configuration. Uncommitted qualification tests/evidence were preserved.
No integration branch, issue, cloud deployment, push, provider or personal-data operation occurs.

The resulting qualification commit is the frozen input to `.scratch/ticket-156/final-v2.sh`.
Its exact SHA is recorded in **`final-v2/candidate.sha`**. That new directory is separate from all
old runs. `product.sha256`, `tests.sha256` and `build.sha256` pin the actual product, verification
sources and rebuilt artifact; terminal checks verify all three remain unchanged. Do not edit the
frozen sources while this invocation runs. Final results are authoritative only when the corresponding
exit files exist, not from an interim progress line.

## Contract corrections, not weakened feature checks

The four original failures were reconciled with the actual supported composition:

- Two Habits cases and the Tasks create/restart browser case completed their save/readback actions
  but failed the stale assertion that navigation contains exactly six links. The integrated shell
  also supports Statistics and Weekly Review. A literal permitted label/destination map now checks
  the exact link set, same-origin paths and the exact current-page marker. It does not derive its
  expected set from frontend source or merely change six to eight. Excluded controls remain absent.
- The all-day API test expected hosted `POST /recorded-work` to be absent. [#146](../hosted-manual-recording-146.md)
  explicitly mounts reviewed recording on `workspace_ui=True`. The enabled composition now checks
  malformed input returns 422 with unchanged public Agenda items and zero report cohort/time before
  and after. The default API-only composition still asserts that POST is 404. Supported recording,
  receipt and consent coverage is not replaced by this malformed-input check.

The obsolete automatic `tests/test_tags_engine.js` read a removed legacy module, causing the inherited
Node failure. Its intent was **a fresh session must not reuse a previously typed tag**. Equivalent
surviving behavior is the controlled `PlanCreate`/`CalendarTagsField` owner in the default React
Calendar, creating native scheduled sessions. The regression is now exercised through actual built
React and a disposable SQLite daemon, at 1440px and 390px:

1. Type `#discarded`, cancel and explicitly discard the draft.
2. Open a new Plan session and verify its Tags input is empty; save `#previous`.
3. Open another new Plan session and verify Tags is empty again; save without tags.
4. Public exact-ID reads retain the first plan's `#previous` and the second plan's empty tags.

Only after both browser cases passed was the missing-module test retired. Its original bytes are
also retained locally as `resume-9b512aac/retired-tags_engine.js`. This is a port to the real surviving
UI seam, not a blanket skip or an assertion about source text. The regression requires the documented
browser opt-in and is included in the final full run. Canonical automatic Node commands use nullglob
because no `test_*.js` automatic file remains; the 34 `test_*.cjs` files are still run.

TDD here is verification/characterization at the approved public seams, not a claim that stale tests
or launcher limitations were newly implemented product red/green cycles. No product behavior was
changed to make these checks pass.

## Completed continuation checks

Evidence prefix: `.scratch/ticket-156/resume-9b512aac/`.

| Check | Result | Receipt |
| --- | --- | --- |
| Locked frontend install, real Vite build, generated-client freshness and TypeScript | PASS | `npm-ci`, `build`, `contracts`, `typecheck` logs/exit files |
| Frontend unit/contracts | PASS: **90** | `frontend-tests.log/.exit` |
| Focused Python/API/browser selection | **36 passed / 1 failed**, 37 warnings, 223.08s | `focused.log/.exit/.xml`; the sole failure was the new phone probe not opening Calendar options before Plan session |
| Corrected local page/tag browser cases | PASS: **2**, 44.35s | `tag-repair.log/.exit/.xml`; the phone probe now uses the real Calendar options entry; tag/save assertions are unchanged |
| Original four stale failures | PASS on integrated source | Both Habits browser cases, Tasks create/restart browser, enabled/default all-day API test all passed in `focused.xml` |
| #160 retained gaps and recovery | PASS: **20/20**, no skips | Includes all six real browser import/replacement/request-loss/response-loss/explicit-retry workflows in `focused.xml` |
| Actual route inventory and all-page hosted reads/outages | PASS: **6/6** | `focused.xml` and per-case observations |
| Canonical automatic Node | PASS: **179**, no skips | `node-canonical.log/.exit`; after equivalent React regression passed and obsolete test was retired |
| Scoped Ruff/format and whitespace | PASS | `final-scope-lint`, `final-scope-format` receipts and `git diff --check` |
| Global Ruff | FAIL, inherited: **18** plus existing models `noqa` warning | `ruff.stdout/.stderr/.exit`; combined output byte-matches the original candidate run; no unrelated lint cleanup |
| Launcher parity diagnostic | Required workflow FAIL; characterization completed | `launcher-gap-probe.log/.exit`, `launcher-probe/.../launcher-gap-observations.json`; details below |

Do not relabel the first focused invocation as green: its phone entry harness failed before opening
the plan dialog. The separate corrected two-case invocation provides the actual replacement evidence.
The old long-TMPDIR run's Chromium `SingletonSocket` launch failures and overbroad Node invocation's
14 unconfigured manual-harness module-load failures remain preserved separately. Neither is promoted
to executed workflow acceptance.

## Full frozen rerun: isolation and durable terminal receipts

The final launcher refuses a different SHA or dirty tree, starts **two new independent disposable
PostgreSQL servers** on loopback-only random ports, and rebuilds from locked dependencies. It never
reuses a personal DB or either original server as the second restore target. Names, container IDs,
versions and ports are retained in `final-v2/{primary,restore}.{name,container,version,address}`.
Per-test migrated schemas and restricted runtime roles remain the application qualification seam;
migration credentials are not web runtime credentials. The earlier owned servers/fixtures are retained.

An environment allowlist supplies private HOME/SQLite state before imports, with tracing/native
notifications disabled. Synthetic SQLite idle fixtures receive idle enabled; browser/hosted helpers
explicitly disable real observation. A private **short** `/tmp/tt156-final.*` Chromium TMPDIR is recorded
in `final-v2/short-tmp.path`. No repository `.env` or provider credentials are sourced.

All browser flags were enumerated directly from test source (`resume-9b512aac/browser-flags.txt`):

```sh
TIMETRACE_TASK_BROWSER=1 TIMETRACE_EVENT_BROWSER=1 TIMETRACE_TIMER_BROWSER=1
TIMETRACE_PLAN_BROWSER=1 TIMETRACE_HABITS_BROWSER=1 TIMETRACE_REVIEW_BROWSER=1
TIMETRACE_STOP_BROWSER=1 TIMETRACE_PREFERENCES_BROWSER=1
```

Both `TIMETRACE_SPIKE_POSTGRES_URL` and `TIMETRACE_REHEARSAL_RESTORE_URL` are set for actual #155
second-server execution. `TIMETRACE_TEST_CHROME` selects installed Chromium. `versions.txt` records
Python/Node/Chrome and image identity. The detached full command is Python safe-path mode, two workers:

```sh
.venv/bin/python -u -P -m pytest -vv -n 2 --dist=worksteal \
  --basetemp=<private final-v2/pytest> --junitxml=<private final-v2/python-full.xml> tests/
```

It has a two-hour outer timeout with terminal exit capture, not a blocking tool call. It is expected
to collect **2,020 cases**, including the previous eight #156 cases and twenty integrated #160 cases.
The launcher additionally runs contract freshness, typecheck, clean build, frontend/automatic Node,
static JS syntax, scoped formatting/lint, global baseline lint, whitespace and source/artifact hashes.
Each command has its own durable `.log`/`.exit`; global Ruff has separate stdout/stderr and a baseline
comparison receipt. `orchestration.exit` is not a substitute for inspecting individual results.

After Python terminates, `python-full.exit/.xml/.log`, `finished.utc`, hash-check exits and
**`workflow-matrix.json` / `matrix.log`** contain actual terminal outcomes. The matrix lists individual
test IDs, failures, skips and per-workflow PASS/FAIL/UNRUN; it keeps physical/deployed checks UNRUN and
the known launcher gap FAIL even if automated suites are green. An absent exit or matrix is **pending**,
not success. The final candidate requires independent review and reconciliation of those receipts.

## Workflow matrix: historical full execution versus new frozen run

The following historical results come from the completed **3e8b7125** XML, not inherited prose.
A PASS describes the bounded actions/readbacks listed, never exhaustive parity. **All new full-run
cells remain UNRUN to completion until `final-v2` terminal receipts reconcile them.** Focused current
coverage is identified separately above; it is not substituted for the new complete suite.

| Workflow | Prior full result | Actual exercised seam/actions and limits |
| --- | --- | --- |
| Task create/reopen | FAIL, stale nav assertion | Real create, exact values, reload and process replacement completed; corrected case now focused PASS |
| Task management | PASS | Four desktop/mobile browser cases: properties/tags/hierarchy/statuses, completion choices, protected plans/history, competing stale editor and lost-ACK read recovery; API lock/concurrency cases too |
| Task recurrence | PASS | Six browser cases: create/revise, custom/paused rule, moved/skipped anchors, linked history, stale draft and negative-duration refusal |
| Native plans | PASS | Calendar/Agenda creation, original/current distinction, exact cross-view links, process replacement, stale edit and consented removal preserving work; public concurrency checks |
| Recurring occurrences | PASS | Two browser entry modes move/resize/scope/skip and reload; API capture/skip race and receipt rollback |
| Date-only events | FAIL, stale recording-route expectation | Two real browser zone workflows were among seven passing cases; corrected API case now focused PASS; dates remain outside performed work |
| Timers/multiple clients | PASS | Two independent online profiles select/pause/resume and reopen after new backend PID; API competing starts/stale controls/lost responses/exact receipts |
| Reviewed Stop | PASS; three SQLite variants SKIP | Two same-day/overnight browser workflows recover lost ACK without replay; real PG concurrency/deferred-commit variants run. Skips explicitly require PG, not missing browser flags |
| Manual recording | PASS | Two browser workflows: consented overlap/optional link with lost ACK/restart/read-only recovery; unassigned/completed-task recording without inferred links; exact saved readback |
| Saved corrections/association | PASS | Actual inspector adjustment/explicit attachment survive process replacement; signed API stale/replay/rollback checks preserve originals/history |
| Task/day reviews and ratings | PASS | Two desktop/mobile browser cases save/reopen across replacement; scoped scales/ratings persist; session edits/ratings remain unavailable on hosted |
| Habits | FAIL, stale nav assertions | Two zone cases performed dated definition/log/target/progress/restart actions before late nav assertions; both corrected cases now focused PASS |
| Goals/caps/focus/notices | PASS | Goals/caps and explicit focus actions; actual page closure plus controlled three-hour wall-clock advance/new PID never pauses timer; uncertain receipt stays refused |
| Preferences | PASS | Eight browser cases plus SQLite bootstrap: saved reporting/view settings, multi-client stale save, late ACK/draft ownership, failure retry and Calendar consumption |
| Structured Statistics/exports | PASS | Five browser cases: dashboard/widget create/edit, reload/new PID, real complete JSON download/comparison, chart-context inspection, overflow/retained-SQL refusal; API attribution/DST checks |
| Weekly Review/Markdown | PASS | Three browser cases: exact week context, task/day review destinations, reload/new PID, real Markdown downloads, real projection overflow and read-only retry |
| Import/backup/restore/rollback | PASS: 25 cases | Actual SQLite import, encrypted restoration to second server, exact records/receipts/signing material and accepted post-switch work accounting; stale/mismatched snapshots refused |
| Retained-gap resolution | FAIL / unsupported then | Original exact probe returned 404 for both decisions; **superseded by integrated #160 and current 20/20 focused PASS**, including explicit browser retry. Old probe is retained as historical red, not current failure |
| All-page exclusions/bootstrap | PASS, reads only | All ten pages, desktop/mobile, stale storage/shortcut/More, capability failure. No claim that rendering proves writes |
| Local SQLite page navigation | PASS, reads only | All ten routes at both widths without hosted bootstrap. Current focused port additionally proves fresh-plan tag persistence/reset |
| Launcher schedule/history/fuzzy parity | FAIL / unmet requirement | Current built hosted diagnostic below; not waived by task/timer save passes |
| Physical devices/AT/other engines/deployed owner checks | UNRUN | Not substituted by Chromium layouts, Playwright accessible clicks, source inspection or a new tab |

## All ten pages and E1–E8 boundary

The hosted and SQLite page probes visit Calendar, Agenda, Tasks, exact task details, Statistics,
Habits, Revision, Focus & goals, Preferences and Weekly Review. At 1440px and 390px, normal hosted
visits record no page errors, failed HTTP responses or deferred requests. Stale storage,
Ctrl+Shift+A and mobile More cannot expose Google/Assistant/SQL/OS controls. Each page also fails
closed under an explicitly fake capability 503: exactly that response fails, no Preferences read
or write occurs, and no page error is observed. Existing #154 tests separately cover missing and
contradictory capabilities, aliases and Back/Forward/reload. These are not transient-frame/a11y proofs.

On current integrated source the actual route inventory, including schema-hidden registrations,
contains **115 hosted method/path entries versus 248 daemon entries**. All **107** entries from the
deferred Google/Assistant/SQL/legacy timer/idle/native claim-result families are absent/404/no-store,
with SQL off and local SQL opt-in on; native task create/read still succeeds. The new #160 resolve
route is supported, not misclassified as deferred. Representative valid bodies and retained/indirect
SQL dispatch remain separate #154/#152 checks. Route absence alone is not instrumentation of every
possible side effect or an authentication check.

E1–E3/E6 have bounded current API/page evidence; E4 retained SQL/indirect dispatch and E5 elapsed
closed-page/recovery are separate actual slice tests in the full matrix. E7 includes real SQLite
regressions with fake Google/AI/native transports, not provider execution. **E8 is not complete**:
private Preview aliases/auth/denial, cold functions, quotas/latency (#157), physical iPhone Safari /
Android Chrome, AT, touch, other engines, zoom/motion/forced colors and owner acceptance remain UNRUN.
Production/personal import remain separate #158 decisions. No owner decision is requested here.

## Remaining concrete product gap: launcher parity

The [integrated launcher contract](hosted-workspace-parity.md#shared-timer-controls-144-local-qualification-only)
says schedule/recent-work ranking and fuzzy matching are outstanding qualification, **not an accepted
Production omission**. They remain absent in `hosted-task-registry.ts`:

- Hosted only ranks exact/prefix/literal-contains title, then priority/title/ID. Empty-search suggestions
  do not prioritize a currently scheduled low-priority task or break ties by recent recorded work.
- Actual restricted-role PostgreSQL/built Chromium reproduction: create **Reading**; open Tasks;
  search **Reading** and see its Start action; replace query with **raeding** and see **No matching
  tasks**. The local `/api/tasks/launcher?q=raeding` contract and existing tested Reading fixture return
  a labeled fuzzy match. The hosted probe records zero page errors and real registry/status reads;
  it creates no timer or work. Its script/log/observations are retained under `resume-9b512aac`.

The characterization command exits 0 because it successfully observes the gap; its workflow result
is explicitly **FAIL**, not accepted behavior or fuzzy qualification. Practical impact: existing local
launcher discovery/order is lost even though literal selection and exact timer receipts work. This
requires parent engineering disposition/follow-up before release-green; #156 does not implement,
waive or silently defer it. Representative registry latency remains unqualified as well.

Other honest differences remain: hosted Tasks lacks Outline/retained inspector; task-details property/
hierarchy edits are read-only while board editing works; deleting tasks with saved history/plans/live
work is refused. Active timer notes, active corrections, Split/whole-timer Discard and Start from plan are not the
supported saved-work correction/association workflow. Task/day review passes do not enable session
editing/ratings. The toolbar's old recurrence-unavailable copy is stale despite enabled #159 controls.
Google, Assistant, raw SQL, OS observation/native delivery, unattended focus and remote CLI retain the
explicit #154 dispositions. None is made successful by a render, a 404, or this receipt.
