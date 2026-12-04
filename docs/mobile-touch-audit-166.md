# Mobile touch audit (#166)

**Scope.** Built React from `busy-preview-data` (`563128de`) plus the #166 change. Chromium emulated
coarse touch at 320×690 and 390×844 CSS pixels in UTC. All ten routes were loaded at both sizes on
each backend (40 route/width/backend cells). The table gives representative interactions at 320px,
not exhaustive acceptance of every editor. No document-level horizontal overflow or failed HTTP
responses/page errors were observed on those initial route loads. For selected modal/form actions,
we also scrolled the control into view and checked the center hit target; opening/picking was by tap.

## Reproduce

- Build with `npm ci && npm run build` in `frontend/agenda`. Use the
  [isolated development recipe](development.md#isolated-development), with native notifications and
  idle detection disabled. For this audit the local daemon used `127.0.0.1:18566` and the fictional
  `seed_full_reference` fixture from `timetrace.preview_seed`, called over its public API. The
  PostgreSQL demo used `create_hosted_app(workspace_ui=True)` on `127.0.0.1:18568`, backed by an
  independent disposable PG17 instance populated with [`--busy --timezone UTC`](research/vercel-neon-preview-runbook.md#optional-busy-fixture-165).
  Set an absolute scratch `TIMETRACE_DB_FILE` before any import on **both** hosts. Block off-origin
  browser traffic. Use yesterday's UTC date for populated Agenda, Calendar and Revision evidence,
  and `week_start=<that date>` for the Weekly review source week; Habits defaults to today.
- To reproduce the launcher regression independently, start a **fresh, unseeded** local daemon
  with `TIMETRACE_DB_FILE=$(mktemp -d /tmp/timetrace-166.XXXXXX)/local.db`, `TIMETRACE_PORT=18566`
  (or another free port) and the safety flags above. Export the same DB path and port for
  `node --test tests/browser_react_task_to_time_166.cjs`. Use `PW` and `CHROME` for external
  Playwright and Chromium installs. The test verifies the health path before creating two fake tasks.
  It taps the Agenda launcher at 320px and exercises desktop Calendar keyboard/resize behavior.
  `test_hosted_task_launcher_161_browser.py` separately covers PostgreSQL Tasks at 390px/1440px.

## Verdicts

| Page / selector | Verdict and reproduction |
| --- | --- |
| **Agenda** `/agenda-preview` | **FIXED:** tap the search or **Task suggestions**, then type a close match. The row still shows **Close match** with its own **Start** action; no keyboard/ranking paragraphs in the phone flow. On both backends **Plan session → Choose a task** let us search and tap the exact same named row, **Record actual work** exposed its preview action, and a synthetic **Stop → Review Stop** exposed its cancel action. **MINOR COPY:** the separate, opt-in **Shortcuts & help** button opens a keyboard-only dialog on both backends; rename it **Keyboard shortcuts** or move it to optional help if it is not intended for phone users with external keyboards. |
| **Calendar** `/calendar-preview?view=timeGridDay&date=<day>` | **PASS.** **Calendar options → Plan session** opens a tap-accessible plan form; **Timers → Task to time** and **Planning tasks** are reachable without hover. The local plan form and hosted plan form differ, but both exposed **Add to schedule**. |
| **Tasks** `/tasks-preview` | **FINDING (scroll burden, not blocked):** on the busy PostgreSQL demo, leave one paused timer and open grouped Tasks. The always-open **Task to time** and **Active timers** precede the board: the first `.tasks-card h3 > a` began at ~1372px on a 320×690 viewport and ~1392px at 390×844, versus ~409px on local Tasks. Consider a phone timing disclosure, following Agenda/Calendar, without changing search/ranking. **PASS** for **Create task**, first card **More → Edit**, and **Move** dialog entry on both. |
| **Task details** `/task-detail-preview?task=<valid id>` | **PASS.** Open a task title from Tasks (local link opens a new tab; hosted uses the same tab); the navigation marks the Tasks section. **Save task review** is reachable on both. Local **Schedule session → Save schedule** is reachable; this hosted detail page instead shows saved properties and provides editing on Tasks, not a missing phone control. |
| **Statistics** `/stats-preview` | **PASS** for the saved **Overview**, rendered cards, explicit per-widget edit and reorder controls, and **Edit [widget]** with a reachable **Save widget** footer. No prototype or raw SQL surface was changed. |
| **Habits** `/habits-preview` | **PASS.** Tap the first **Log / correct** card; day buttons and status choices open, with reachable **Save** and **Close**. |
| **Revision** `/revision-preview?date=<day>` | **PASS.** **Save day review** and **Show evidence** were reachable; expanding recorded activity remained within the phone width. |
| **Focus & goals** `/timer-settings-preview` | **PASS.** **Add goal** and **Focus & breaks → Edit routine** open their editors; the save controls are in reach (disabled until valid/changed). Accounting and notification limits remain visible. |
| **Preferences** `/settings-preview` | **PASS.** Local **Browser preferences** opens from the directory; hosted **Workspace Preferences** opens directly. Both save controls are reachable. The local directory's reference to keyboard preferences describes a real configurable category, not an instruction to use keys. |
| **Weekly review** `/weekly-review-preview?week_start=<day>` | **PASS.** **Open full report** switches to focused review; **Refresh weekly evidence** and **Back to overview** remain available. |
| **Shared navigation** | **PASS** for the bottom bar, **More pages** links, **Close**, link navigation and the Agenda timer dock clearing the bar. Local Assistant and Notifications opened and exposed 44px Close controls; no provider was called. |

**Known capability differences, not mobile findings.** The PostgreSQL shell gates Assistant,
Google Calendar, raw SQL, OS idle/native notification delivery and unattended focus actions. It
supports a narrower in-app focus notices surface on **Focus & goals**, not the local header
Notifications panel. Keep hosted availability explanations and real review/consent copy; they are
not keyboard leaks. See [hosted dispositions](research/hosted-release-dispositions.md) for scope.

**UNRUN.** No physical devices, OS soft-keyboard occlusion, iOS Safari/Android browser matrix,
screen-reader speech, zoom/orientation or all gesture variants. No connected providers, hosted
cloud environment, destructive actions, or complete save/recovery/export matrix were exercised by
this audit. The launcher regression does verify actual timer Start/readback on disposable state.
