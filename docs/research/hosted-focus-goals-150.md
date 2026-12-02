# Hosted Focus & goals qualification (#150)

Local qualification under #138 and the [#154 release dispositions](hosted-release-dispositions.md).
This does not activate the protected Preview, qualify Production or authorize personal-data import.

## Supported boundary

The opt-in `create_hosted_app(workspace_ui=True)` shell serves the existing React
`/timer-settings-preview` page (`/timer-settings` redirects to it), with its navigation entry.
The ordinary hosted/Preview app still does not mount these workspace routes.

- Goals: create/edit, enabled state, task/descendant or global ownership, daily/weekly/total targets,
  supported daily/weekly task caps, historical settings, explicit reporting-context changes and
  exact operation retry/stale revision checks reuse `GoalService`.
- Goal progress remains **summed saved explicit recorded-work durations**, including overlaps.
  It is not elapsed recorded time, recorded task union time, task estimates, plans or live buffers.
  The API regression's overlapping one-hour records credit 7,200 goal seconds but only 1.5 elapsed
  report hours; a 5,400-second cap shows **30m over**, without a percentage.
- Hosted reporting initially uses persisted workspace Preferences, never the process timezone.
  Created goal epochs freeze timezone/week start; later Preferences do not rebucket those epochs.
- Focus: notify-only defaults and per-timer routines, initialization, explicit Take break,
  Keep working and Resume work, with the existing timer operation receipts and revision/generation
  guards. Pauses happen only through explicit user actions, not inferred host activity.
- In-app notices are checked while the **Focus & goals page is open and visible**, using server
  time. Expired work/break and two-hour notices can catch up on a subsequent check; no exact-time
  or closed-page delivery is promised. Dismissal is durable and never authorizes delivery.

The parent approved this exact interactive subset during implementation. Browser notifications,
permission requests, sound, native delivery, automatic breaks and unattended evaluators remain
excluded. Old automatic-break settings/periods are retained, labeled unavailable and never
silently converted or automatically paused. Sound-enabled retained defaults are read-only here.
A retained automatic-break routine can be explicitly changed to notify-only where otherwise
supported. Ordinary SQLite daemon behavior is unchanged.

## Runtime and route trace

`hosted.py` mounts individual focus handlers, not the daemon timer router or lifespan.
It exposes `/timer-focus/defaults` GET/POST, `/timer-focus/initialize` POST,
`/timers/{id}/focus-settings` POST, `/timers/{id}/focus-action` POST,
`/timer-notifications` GET, `/timer-notifications/capability` GET and
`/timer-notifications/{id}/ack` POST. It mounts `/goals` GET/POST, `/goals/{id}` PUT
and `/goal-reporting-context` GET/PUT, not Weekly Review as a side effect.

There are no notification claim/result routes, OS idle routes, legacy singleton fallback,
Google or Assistant mounts. The capability explicitly reports `in_app_only`; the shared
controller then returns without claiming or constructing a browser notification, even if an old
browser permission exists. React hides unsupported settings and permission controls; hidden-page
checks do not evaluate notices. Unknown capability reads do not authorize delivery.

The only hosted evaluator is a fresh `FocusEvaluator` called by the interactive notice read.
`evaluate_state` also explicitly refuses PostgreSQL continuity for automatic pauses, independently
of evaluator lifetime. The hosted lifespan checks schema/disposes its own engine only; it starts
no idle observer, FocusRuntime, native adapter, provider worker or background delivery loop.
Notification dismissal and goal/timer writes share the PostgreSQL timer-state row lock.

Forward revision `0005_focus_goals_150` adds only goal definitions/epochs/settings/receipts,
constraints and append-only history triggers. Existing migrations are unchanged. The structured
compiler adds only its trusted internal goal-scalar PostgreSQL path, not a new public reporting
or arbitrary SQL capability. No SQLite fallback or file timer store is used on PostgreSQL.

## Executed evidence

Worktree-owned disposable loopback PostgreSQL, separate synthetic schema per test, private Python
3.14 environment, isolated timer/DB files, fresh Chromium profile, no provider/cloud operations:

- TDD: first corrected API tracer failed with hosted `/goals` 404; the focus-action tracer failed
  with `/timer-focus/defaults` 404; the built browser tracer failed before the shell was enabled.
  Fixture/request and locator errors during development were corrected separately, not called
  product failures. Early checkpoint: `5a277406`; implementation checkpoint: `5bd9f26b`.
- Latest completed integration `7395918e` was normally merged at `86f7c3a3` before final checks.
- **97 passed, 4 warnings**: `test_hosted_focus_goals_150.py`, `test_goals.py`,
  `test_goal_evidence.py`, `test_timer_focus.py`, `test_timer_focus_events.py`,
  `test_focus_delivery.py`. Includes real PG/SQLite targets/caps, exact retries, concurrent edit
  winner/stale rejection, forward migration from Preferences preserving a task, frozen IANA
  context, three-hour clock advance/restart with retained automatic-break state and no automatic
  pause, durable dismissal, and excluded OS/native boundary sentinels.
- **22 Node cases passed**: `test_timer_focus_ui.cjs`, `test_focus_alert_view.cjs`,
  `test_goals_ui.cjs`, `test_goal_refresh.cjs`.
- **1 built browser workflow passed on the merged source (72 seconds)**:
  `TIMETRACE_TASK_BROWSER=1 python -P -m pytest -q tests/test_hosted_focus_goals_150_browser.py`.
  Restricted PostgreSQL runtime role, goal create/edit with real readback, due notice/dismissal,
  explicit break/resume, reload and actual server process termination/replacement. Timer identity,
  running segment and saved work survive. Zero page errors, failing HTTP responses or excluded
  idle/provider/claim/result requests. The two overlapping records are explicitly synthetic database
  fixtures; browser/API mutations and reads are real. This is Chromium desktop, not physical phones.
- **57 passed, 1 intentional opt-in skip**: merged manual-recording, hosted Preferences and
  hosted timer-workspace API regressions. The first run exposed an obsolete assertion that all
  focus routes were absent; its two now-supported entries were removed, while the actual excluded
  paths remain asserted. This was an expectation update, not a bypass of an unsupported handler.
- TypeScript check, Vite build, scoped Ruff, changed-JS syntax and whitespace checks passed.
  Existing hosted browser navigation assertions now include the Focus & goals destination.
- An expanded focused run including process-recovery files timed out at 120 seconds after 98
  progress dots, without a final result; it is **not** counted as passing. The bounded 97-test run
  above subsequently completed. Full suites were intentionally not run for this handoff.

Independent review and the final-candidate #156–158 gates remain required, including full suites,
whole-app exclusions, private Preview authentication, cold hosted deployment, physical iPhone/
Android, accessibility and owner acceptance. This receipt does not claim their completion.

## Independent-review repair: unfinished receipt import gate

The P1 review found that the original defaults GET still entered SQLite-style `_reconcile`.
A retained `file_finalized=false` receipt could therefore install its `after_state_json`, including
an old automatic-break pause, during passive polling. The original software checks above did not
cover that adversarial import; they are not evidence that the defect was absent.

PostgreSQL defaults now read committed defaults without reconciliation. The shared PostgreSQL
writer reservation checks for **any unfinished mutation receipt** while holding the timer-state
row lock and returns `409 reconciliation_required`, before a Focus check, dismissal or other
serialized mutation can write. PostgreSQL reconciliation never replays file-era intents. Existing
non-null `pending_operation` JSON remains refused. Both state and receipts are left exactly intact;
no receipt is marked finalized, stamped, discarded or silently interpreted as hosted-compatible.
Safe recorded Stop and manual work receipts still finalize transactionally, without a file-replay
phase. SQLite defaults retain their existing reconciliation behavior.

**Import gate (#155):** unresolved source receipts or pending file intents block hosted import
qualification. Inventory/preserve them, reconcile the source using its supported local recovery
workflow under the separately approved operator procedure, then export and verify a consistent
snapshot. Never clear `pending_operation`, flip `file_finalized`, stamp a migration or replay saved
receipt JSON on hosted to make an import pass. Health/schema success alone does not establish this
receipt gate; schema-valid state with an unfinished database receipt remains readable for diagnosis,
but Focus/serialized mutation access refuses it. This repair neither performs source recovery nor authorizes a personal-data import.

Repair evidence (`tests/test_hosted_focus_receipt_safety_150.py`):

- Red: a real PostgreSQL defaults request returned 200 instead of the required 409 with a matching
  unfinished automatic-break receipt. After repair, six adversarial path/fixture combinations refuse
  unfinished automatic-break state, malformed saved JSON and pending file intents, with exact
  PostgreSQL state/receipt preservation. A separate SQLite case still installs/finalizes its saved
  local receipt through the defaults read.
- A built Chromium page is actually closed before a controlled three-hour wall-clock advance and
  real server-process replacement. The retained automatic-break timer stays running with 10,800
  seconds elapsed and unchanged recording geometry; reopening catches up notices without pausing.
  After inserting an unfinished paused-state receipt and replacing the process again, the real
  React page reports defaults unavailable, both passive endpoints return 409, and the complete
  timer JSON plus all mutation receipts remain unchanged. The clock boundary alone is controlled;
  page closure, HTTP, process termination/new PID, built React and PostgreSQL are real.
- Focused combined check: **98 passed, 3 skipped, 2 serializer warnings**, covering the new repair,
  original goals/focus, hosted reviewed Stop, manual recording and SQLite timer recovery. The three
  skips are PostgreSQL-specific tests' SQLite parametrizations. An initial run with inherited
  `TIMETRACE_IDLE_DETECTION_ENABLED=false` caused nine synthetic-idle fixture failures; unchanged
  source passed with that local fixture input enabled. The hosted browser subprocess explicitly
  keeps idle detection/native delivery off; local TestClient fixtures do not run an OS observer.
- Scoped Ruff/format and whitespace checks pass. No migrations, frontend source, provider transport,
  cloud deployment, integration worktree or full suite is changed/run for this repair. The earlier
  expanded process-recovery timeout remains unclaimed; fresh independent review is still required.

## Local integration qualification on the #159/#146/#145 baseline

The merger rechecked the original review P1 against exact repair `14c4a0f5` and normally merged
through that commit onto clean `integration/hosted-release-73` at `4a95ab0a`. No production-source
adjustments were needed. `PostgresTimerStore.reserve()` remains the single shared refusal seam;
no parallel guard or #147 changes were introduced. The migration graph is already single-headed:
`0005_focus_goals_150` follows `0003_preferences_151`, which follows the integrated
`0004_hosted_workspace_merge`. Existing revisions were not rewritten.

Fresh disposable loopback PostgreSQL 17, this worktree's Python 3.14 environment and newly built
React/Chromium produced these scoped results (logs: `/tmp/tt-merge150.qxFNLz/`):

- **21 passed**: adversarial receipt/defaults/notice preservation, SQLite reconciliation, goals,
  fresh and forward migrations from each integrated sibling and Preferences with retained data.
- **221 passed, 4 skipped, 10 warnings**: task/occurrence recurrence, manual recording, reviewed
  Stop, server Preferences, timer workspace/spike, goals/evidence, Focus/delivery and SQLite timer
  recovery. Skips are three PostgreSQL-only Stop cases' SQLite variants and an opt-in timer browser
  case. Deferred-commit Stop and denied-receipt manual failures preserve work/plan/timer/receipt
  atomicity; ordinary finalized receipt retries remain successful under the new reservation guard.
- **22 Chromium cases passed**: Focus/Goals plus closed-page/three-hour controlled clock and actual
  process replacement (2), task recurrence and Calendar manual recording (8), recurring occurrences
  and reviewed Stop (4), Preferences (8). The first composed invocation skipped 12 cases because
  their separate opt-in flags were absent; enabling those flags subsequently executed all 12.
  Focus catches up interactively without automatic pauses, preserves retained settings/recording
  geometry, and refuses unfinished receipts without finalizing or replaying them after replacement.
- **90 frontend contract cases and 22 Focus/goal Node cases passed**; generated OpenAPI contract
  freshness, TypeScript, Vite build, all 16 changed Python files' scoped Ruff/format, changed-JS
  syntax and whitespace checks passed.

This is scoped local integration evidence, not a full-suite or release acceptance. The prior expanded
process-recovery timeout remains unclaimed. Independent integrated review, #156–158 release gates,
physical/mobile/accessibility/owner acceptance and Preview/Production qualification remain open.
No #147 merge/edit, personal data or keys, provider request, push, issue closure or deployment occurred.
