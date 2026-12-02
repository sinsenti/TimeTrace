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
