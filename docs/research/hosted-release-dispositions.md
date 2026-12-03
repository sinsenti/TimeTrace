# Hosted release dispositions and exclusion acceptance (#154)

Supporting contract for [Account for features that are not yet hosted (#154)](https://github.com/sinsenti/TimeTrace/issues/154)
under [the full-app PostgreSQL qualification spec (#138)](https://github.com/sinsenti/TimeTrace/issues/138)
and [hosting umbrella #73](https://github.com/sinsenti/TimeTrace/issues/73).
This inventories the candidate release boundary; it does **not** implement hosted capabilities,
qualify a deployment, or change local behavior. Source baseline: `26e3677e` (workspace-read slice).
See the [current parity checklist](hosted-workspace-parity.md) for included workflows and the
[implementation plan](vercel-neon-implementation-plan.md) for migration and rollout constraints.

## Decision precedence and candidate scope

- #138 requires explicit hosted capabilities, no dead controls and no unsupported route mounts.
  The existing candidate plan defers Google Calendar, Assistant, raw SQL widgets, OS idle/native
  delivery, unattended focus actions and remote CLI. Retain those deferrals, not simulated success.
- The [owner's #75 resolution](https://github.com/sinsenti/TimeTrace/issues/75#issuecomment-7205024067)
  explicitly excludes Assistant from the first redesigned desktop/mobile release, prohibits pausing
  timers based on the hosted server's inactivity, and does not require identical Linux notifications,
  CLI or local maintenance on phones. Current local Assistant code remains delivered; this exception
  is not permission to delete it or its data.
- Local statistics/SQL and AI decisions in [CLAUDE.md](../../CLAUDE.md),
  [AI maintenance](../ai-maintenance.md) and [recurrence settled decisions](../recurrence-engine-plan.md#12-settled-owner-decisions-2026-09-01--these-override-10)
  still apply. The local-only Google exception and later consented operations are described in the
  [Google backend contract](../google-calendar-backend.md). Hosted deferral does not reverse them.
- **Not deferred by this inventory:** native plans/recurrence, local date-only events, explicit timer
  controls, reviewed Stop/corrections, goals/caps, supported interactive focus/in-app timer notices,
  structured dashboards, Weekly Review, ordinary exports and non-Assistant Preferences. These remain
  #138 requirements; their implementation/qualification is not established by route reuse.
- If an excluded feature becomes required for launch, its unresolved inclusion is a **release blocker**:
  track separate implementation and acceptance before the final candidate. Do not silently include it,
  reduce its semantics, or send the owner partial slices to discover the gap. No such new inclusion
  decision is made here; #150 must qualify the exact interactive focus/notice subset, not assume all
  focus is deferred or that unattended behavior already works.

## Current entrypoint boundary (observed source, not a deployment pass)

[`hosted.py:create_hosted_app`](../../src/timetrace/hosted.py) registers selected handlers individually,
not the daemon's `api_router` or `web_router`. At this baseline it exposes health; unlinked timer
Start/direct Stop and reads; operation and recorded-work reads; a bounded structured query;
and task/status/tree/stats, rating-definition, Agenda and native plan/occurrence reads. It has no
React assets/pages, Google, AI, SQL, idle, focus or notification routes. Its lifespan checks the
hosted schema and disposes its PostgreSQL engine; it does not run daemon migrations or runtime loops.
[`MultipleTimerService.mutate`](../../src/timetrace/services/multiple_timer_service.py) additionally
refuses PostgreSQL actions other than unlinked Start/Stop. That spike guard is not completion of
the full timer contract, and must not be bypassed by merely exposing more routes.

[`hosted_preview.py:create_preview_app`](../../src/timetrace/hosted_preview.py) activates that slice
only for explicit Preview configuration and a constrained Neon runtime URL. Otherwise only an
unavailable health route is installed. [`deploy/vercel/git_app.py`](../../deploy/vercel/git_app.py)
requires `dev` Git metadata. Deployment Protection, not that factory, authenticates the owner;
route absence is not an authentication test. The [Preview runbook](vercel-neon-preview-runbook.md)
retains the protected deployed v1 app/database pair. This local v2 read source is **not** evidence
that the live Preview was upgraded. Do not upgrade it in place or activate Production for this ticket.

By contrast, [`main.py:create_daemon_app`](../../src/timetrace/main.py) includes the complete local
[router aggregate](../../src/timetrace/interfaces/api/routers/__init__.py), initializes SQLite and
starts idle, focus and Google runtimes. **Do not mount the daemon, its aggregate router or lifespan
on the hosted app to gain UI parity.** Existing route absence must survive the later full-app port.

## Inventory: Google Calendar — deferred on hosted

| Slice / source | Local behavior to preserve | Hosted exclusion to verify |
| --- | --- | --- |
| [`google_calendar.py`](../../src/timetrace/interfaces/api/routers/google_calendar.py), `GoogleCalendarService`, `GoogleCalendarProvider` | Installed-app OAuth, selection, bounded cached timed/date-only/recurring imports, pause/resume/retry/disconnect. Callback defaults to `http://127.0.0.1:{port}/google-calendar/oauth/callback`, not hosted login. | No `/google-calendar` router, OAuth redirects/callback processing, account/calendar reads or connection writes. No Google credentials on hosted. |
| Same router; `GooglePublicationService`, `GooglePlanSyncService`, Google recurrence/scope/review services under [`services/`](../../src/timetrace/services/) | Explicit destination consent, plan/master/occurrence edits, publication/removal, linked-work and Google-origin work review, overlap choices and action receipts. Following + both retains its local v1 zero-write refusal; do not broaden it here. | No publication, capture, sync, review/approval/dismissal or scope operations, including preview endpoints. No enqueueing or hidden provider side effects from native task/plan/work writes. |
| [`GoogleCalendarRuntime`](../../src/timetrace/services/google_calendar_runtime.py) | Manual sync and lifecycle polling share locks/recovery. | No startup poller, scheduled sync or provider transport. Empty client configuration alone is not the boundary. |
| [`main.tsx`](../../frontend/agenda/src/main.tsx), [`google/state.tsx`](../../frontend/agenda/src/google/state.tsx), [`google/settings.tsx`](../../frontend/agenda/src/google/settings.tsx), [`google/`](../../frontend/agenda/src/google/) consumers | Global status polling; Preferences connection/destinations; Agenda/Calendar Google layers; plan/work editors and Notifications reviews. | No Google provider polling, settings categories/connect buttons, Google overlays or Google-origin review/publication actions. An informational hosted-unavailable notice may explain the omission, without a usable action. |

Native date-only events and native recurring tasks are **not** Google features to suppress. The
PostgreSQL branches of [`SessionService`](../../src/timetrace/services/session_service.py) currently
avoid Google planning lookups; final native reads/writes must still prove absence of provider
access, including when source fixtures contain excluded metadata. Preserve exact native recurrence
anchors, skips/moves, immutable original plans and recorded history; no read-side materialization.

## Inventory: AI Assistant — deferred on hosted

- Local [`ai.py`](../../src/timetrace/interfaces/api/routers/ai.py) owns **all** `/api/ai/*`:
  status; provider catalog/configuration/model discovery/activation/connectivity tests; settings;
  conversations and streamed/nonstreamed messages; quick-add classification/parsing; deterministic
  insights; instruction proposals; draft read/edit/reject/accept/undo/reapply and bulk undo.
  Exclude the whole router, including model-free endpoints, rather than only disabling chat sends.
- Local services include `AIChatService`, `AIProviderService`, `DbAIToolGateway`, `AIInsightsService`,
  `AIInstructionService`, `AIDraftService` and audit services. Tools create drafts only; real changes
  still require approval through domain services, stale/conflict checks and append-only audit.
  Hosted deferral must not introduce a direct-write substitute or change local restore behavior.
- [`preview-navigation.tsx`](../../frontend/agenda/src/preview-navigation.tsx) currently always mounts
  [`AssistantDrawer`](../../frontend/agenda/src/assistant/drawer.tsx). Exclude its launcher, shortcut
  (`Ctrl+Shift+A`), retained/deep-linked drawer (`assistant_chat`), proposal entry points, overlays
  and automatic status/history reads from the hosted experience. Preferences must not render
  `AIBehavior`/`AIProviders` or their directory entries, even via direct URLs.
- Do not provision provider/API keys, Fernet key files or Pi credentials/runtime on hosted. No probe,
  model call, local Ollama request or Pi process may be triggered by an excluded action.
- Deterministic **ordinary Weekly Review** at `/weekly-review` and its React page/export are separate
  from `/api/ai/insights/weekly-review*`; #153 remains required. Native title syntax/task creation is
  not the deferred AI quick-add workflow.

## Inventory: raw SQL widgets — deferred on hosted

- Local [`analytics.py`](../../src/timetrace/interfaces/api/routers/analytics.py) exposes
  `POST /analytics/sql` and `GET /analytics/sql/schema` only functionally when
  `TIMETRACE_SQL_WIDGETS_ENABLED=true` (otherwise service validation returns 400).
  [`SqlQueryService`](../../src/timetrace/services/sql_query_service.py) deliberately ignores the
  supplied ORM session for execution. It uses [`db/readonly.py`](../../src/timetrace/db/readonly.py)'s
  separate SQLite `mode=ro`/`query_only` connection, default-deny authorizer, row/length/time bounds.
  Passing a PostgreSQL session does **not** port this sandbox; it could access local SQLite instead.
- Hosted must not mount either SQL route or enable SQL via environment/browser preferences. A later
  hosted analytics capability response must report `sql_enabled: false` independently of a local
  opt-in. The current local [`QueryService.capabilities`](../../src/timetrace/services/query_service.py)
  derives this value from settings; blindly mounting it is not a hosted policy.
- [`statistics/widget-editor.tsx`](../../frontend/agenda/src/statistics/widget-editor.tsx) already gates
  mode controls on `sql_enabled` and locks saved SQL editors when disabled. Verify final hosted
  creation/edit/preview/schema/export paths cannot run SQL; no editable SQL mode or enable instruction.
- Also exercise saved `mode: "sql"` specs through dashboard create/update widget APIs and
  `POST /api/dashboards/{id}/data`. [`DashboardService`](../../src/timetrace/services/dashboard_service.py)
  validates saves by execution and dispatches SQL specs to `SqlQueryService`; hiding `/analytics/sql`
  alone would not block this indirect path when dashboards are ported. Reject unsupported writes
  without executing SQL or modifying existing specs; retained widgets need an honest unavailable
  presentation, not an empty successful chart, structured conversion, deletion or SQLite fallback.
- Structured reports/dashboard editing and comparisons remain #152 requirements. Do not defer them
  or change local-day bucketing, tag fan-out/split-evenly, overlap accounting or truncation disclosure
  as a consequence of excluding arbitrary SQL.

## Inventory: daemon/OS-only behavior

| Behavior / source | Hosted candidate disposition and retained requirement |
| --- | --- |
| OS idle observation: [`core/idle_detector.py`](../../src/timetrace/core/idle_detector.py), `main.py:idle_checker_loop`, [`timer.py`](../../src/timetrace/interfaces/api/routers/timer.py) (`/idle/toggle`, `/idle/resolve`, legacy `/timer/*`) | Defer host activity sampling and idle enablement. Server inactivity, browser hiding/closure or function sleep must never become evidence of owner inactivity or automatically pause a timer. Do not expose the legacy singleton adapter as a fallback for missing multi-timer operations. Explicit Pause/Resume/Stop and legitimate imported-gap recovery remain required work, not simulated idle detection. |
| Preferences/individual timer idle switches: [`preferences/use-preferences.ts`](../../frontend/agenda/src/preferences/use-preferences.ts), [`timer-workspace.tsx`](../../frontend/agenda/src/timer-workspace.tsx), shared legacy JS controllers | Remove hosted enable/pause-when-idle actions and startup reconciliation calls to `/idle/toggle`, including from stale browser storage. Saving supported Preferences must not issue an unavailable idle write or report it saved. Local controls/semantics stay intact. |
| [`FocusRuntime`](../../src/timetrace/services/focus_runtime.py), [`timer_focus_service.py`](../../src/timetrace/services/timer_focus_service.py), [`timers.py`](../../src/timetrace/interfaces/api/routers/timers.py) | Defer continuously running evaluator, unattended automatic breaks and exact-time closed-page delivery. Do not start a daemon loop/cron surrogate or promise behavior while the function sleeps. #150 must qualify supported interactive focus and in-app notices, defaults/actions/receipts and recovery; the current hosted app mounts none. Do not present automatic-break settings as usable until their semantics are supported and verified. |
| [`LinuxNotifications`](../../src/timetrace/services/notification_delivery.py), [`focus-settings/focus.tsx`](../../frontend/agenda/src/focus-settings/focus.tsx), [`agenda-focus.tsx`](../../frontend/agenda/src/agenda-focus.tsx), [`notifications.tsx`](../../frontend/agenda/src/notifications.tsx) | Defer Linux session-bus/native submission and closed-page guarantees, not all in-app notices. Local adapter success already means submitted, not seen. No hosted native capability claim, permission affordance promising closed-page delivery, sound/delivery success or shell invocation without implementation. Any supported open-page/browser delivery must be separately explicit and qualified by #150; browser permission alone is not proof. |
| [`interfaces/cli/commands.py`](../../src/timetrace/interfaces/cli/commands.py), local DB/migration/recurrence audit, timer JSON/signing/encryption files | Remote CLI and local-host maintenance are excluded. Do not expose filesystem/admin operations through hosted web routes, share the laptop daemon or use ephemeral files as durable hosted state. Preserve the local CLI, report-only recurrence audit and explicitly confirmed deletion contract. Hosted migration/import/backup/restore are controlled operator work (#155), not UI simulation. |

Retained-gap recovery is implemented separately by [#160](../hosted-idle-gaps-160.md): the existing
IdleReview permits an explicit claim/discard of an imported gap with exact revision and identity.
This does not enable activity observation, idle switches, automatic pauses or native delivery.

## Fail-closed and UI-absence acceptance matrix

These are **required future checks**, not results. Use the #138 agreed seams: built React browser
→ real FastAPI → disposable local PostgreSQL, plus public API negative tests, then the private
synthetic Preview. Start with a failing exclusion case when implementing each capability boundary;
only then make that slice pass. No tests or application changes are introduced by this docs-only
work; source inspection is not a red/green behavioral test.

| ID / seam | Concrete fixture/action | Required observation |
| --- | --- | --- |
| E1 — hosted API | Against a correctly configured, healthy local hosted app, enumerate the actual route table and send correct-method requests to every deferred route family listed below. Use valid synthetic bodies so malformed-input 422 cannot mask an enabled handler. Repeat with local SQL opt-in set true. | Deferred handlers absent; HTTP 404 (or 405 for a method excluded on an otherwise supported path), never 2xx, stream, consent redirect or provider invocation. Native endpoints still work. No writes, SQL execution, credential access, transport or job side effects. An auth rejection alone is not exclusion proof. |
| E2 — built React | Visit every page in `preview-routes.ts` on desktop and phone layouts. Open navigation, Preferences directory/categories, Notifications, Calendar/Agenda layers and plan/work/task dialogs. Inspect accessible controls and network traffic. | No usable Google/Assistant/SQL/OS-idle/native/unattended controls, hidden-but-focusable actions, automatic reads/polling or failed-feature retry traps. Supported workflows retain controls. Informational omissions explicitly say unavailable on hosted. |
| E3 — direct/retained entry | Visit `/settings/ai`, `/settings?category=providers`, `/settings-preview?category=ai`, `?category=providers`, `?category=google`, `#google-calendar`, `?google=complete`, and any page with `?assistant_chat=<synthetic-id>`. Restore drawer/browser preferences from local/session storage; press `Ctrl+Shift+A`; use Back/Forward/reload. | No excluded editor, drawer, connect/approval/enable action or request appears, including before capability load. Deep links give an honest unavailable state or safe supported destination. Failed/unknown capability loads fail closed; storage cannot enable a server capability. |
| E4 — indirect dispatch | Seed a retained SQL widget with synthetic SQL, then read/reopen/preview/export it, request dashboard data, and attempt create/update via widget APIs with `mode: "sql"`. Exercise native create/edit/record with excluded Google metadata fixtures. | SQL stays unavailable with no execution/local DB fallback; rejected edits preserve saved specs. Native writes do not publish or queue Google work. Supported structured widgets and native plans/recorded work still round-trip. |
| E5 — runtimes/recovery | Start a synthetic timer; hide/close the browser, restart/replace the process and simulate elapsed host-idle time. Reopen and read the same timer/operation; test supported interactive #150 actions separately, including expired/stale and lost-response recovery. | No OS activity sampling, native send, Google sync or daemon background evaluator. Timer is not paused due to host/browser inactivity. Same identity/state/receipts recover without duplicate work. No claim of unattended notice delivery; imported unresolved gaps remain explicit, never silently discarded or auto-claimed. |
| E6 — disabled/misconfigured app | Missing hosted URL, wrong schema, disabled/wrong Preview environment/branch; unavailable capability read; obsolete client build/API requests. | No SQLite fallback, route activation by defaults or successful no-op. Visible safe unavailability, private no-store errors, no secret/path leakage. Schema refusal and ingress failures do not replace E1 on the enabled candidate. |
| E7 — local regression | Run the existing SQLite/React/JS feature regressions with fake Google/AI/native transports, SQL off and opt-in cases, native recurrence and ordinary exports. | Hosted gating does not remove local features, change draft approval/privacy, sandbox enforcement, recurrence scope/history, original plans, recorded-work accounting or Preferences ownership. No real providers, credentials or personal data. |
| E8 — final release | #156 runs the complete matrix/full suites on one integration candidate. #157 repeats owner/denial checks on all Preview aliases, desktop/physical iPhone Safari/Android Chrome, cold-process/idle recovery and quota/latency checks. #158 presents that one verified candidate with omissions. | Owner sees the actual supported boundary once, not partial development slices. Production stays separately gated on owner approval; personal-data import remains separately approved. |

E1 route families (derive full method/path cases from the routers on the final revision):

- **Google:** every `/google-calendar/*`, including `/status`, `/events`, `/actions`,
  `/oauth/callback`, `/connection`, `/connection/complete`, `/sync`, `/roles/*`, `/publications/*`,
  `/recurring-plans/*`, `/native-occurrences/*`, `/series/*`, `/plans/*`,
  `/recorded-work/*`, `/record-and-publish`, `/work-review/start`, `/work-proposals/*`.
- **Assistant:** every `/api/ai/*`, including model-free status/insights/classify, provider tests,
  messages with both streaming modes, instruction acceptance, drafts/overlay and undo/reapply.
- **SQL:** `POST /analytics/sql`, `GET /analytics/sql/schema`, plus SQL dispatch through
  `/api/dashboards/*` and widget save/data endpoints. Those shared dashboard routes are not wholly
  excluded: structured mode must work without accepting arbitrary SQL.
- **Daemon/OS:** `/idle/toggle`, legacy `/idle/resolve` and `/timer/*` are not hosted fallbacks;
  no host-activity mutation is exposed. `/timer-focus/*`, `/timers/{id}/focus-settings`,
  `/timers/{id}/focus-action` and `/timer-notifications*` are currently absent, but their future
  supported interactive subset belongs to #150. Do not label every such endpoint permanently
  excluded or mount native claim/result channels just to make browser errors disappear.

## Evidence and remaining release gates

At the source baseline, `tests/test_hosted_vercel_preview.py` covers disabled Preview configuration,
Git metadata, schema-check retries, ingress content/origin checks and safe no-store failures using
fakes (not live Neon/auth). `tests/test_hosted_workspace_reads.py` covers the native PostgreSQL/SQLite
read fixture, skipped/moved/projected identity and absence of workspace writers; it requires the
explicit disposable PostgreSQL fixture. Neither establishes E1–E8 for a built full-app candidate.
Existing `tests/test_sql_widgets_api.py`, `tests/test_sql_query_service.py`, AI/Google fake-provider
regressions, focus/timer tests and React probes are local regression prior art, not hosted passes.

Documentation-revision validation: the existing Preview, SQL API and SQL service tests above ran
in a temporary Python 3.14 environment with isolated storage and native sends/idle detection disabled:
**37 passed**. Local link-target checks passed (44 targets); a source-only AST audit found 17 explicit
hosted route registrations with no deferred prefixes or aggregate router mount. No new tests were
added and no behavioral red/green claim is made. Full Python/JS suites, PostgreSQL fixture tests,
client-contract/typecheck/build, browser/device and deployed checks were **not run** for this docs-only
revision; the final-candidate checks remain required under #156–158. No provisioning, deployment,
provider call, personal-data use or issue mutation accompanied these checks.

**Known gap:** current React `main.tsx`, navigation and Preferences mount Google, Assistant and local
settings unconditionally. Merely serving that bundle with today's hosted API would expose dead
controls and polling errors. No hosted capability/UI gating is implemented by this document. The
full-app implementation must close E1–E6 before release; #139's task slice is not changed here.

Keep excluded integration configuration, drafts/audit, cached provider state and saved SQL definitions
in the protected source/archive; exclusion never authorizes deletion, implicit conversion, provider
credential import or replay. #155 must inventory their exact preservation/disposition during synthetic
import/restore, and verify unfinished timers/gaps without inventing OS observations. Do not send local
keys/provider credentials to Preview. Any unresolved required inclusion or unsupported retained-data
handling blocks release rather than silently dropping it.

Outstanding acceptance: hosted capability implementation and negative/API/browser checks; #150's
interactive focus/notice boundary; #155 preservation/restore/rollback rehearsal; #156 full Python/JS,
client-contract, typecheck/build and SQLite regression evidence; #157 private Preview device/auth/
cold-process checks; #158 owner acceptance and the separate Production/personal-import decisions.
This inventory neither waives those gates nor asks the owner to retest partial slices.


### Later local Preferences boundary (#151)

The [#151 implementation contract](hosted-preferences-151.md) records the opt-in loopback
Preferences/Tasks shell's capability bootstrap, explicit exclusions, negative requests and real
PostgreSQL/browser evidence. It does not expose Calendar/report pages, activate the Preview or
claim E1–E8 completion. The earlier observed-source inventory remains historical; the final
whole-candidate UI/API/runtime/device matrix is still required. Google/Assistant/SQL/daemon settings
are not Preferences fields and cannot be enabled through storage or the hosted Preferences API.

### Later local exclusion guard checkpoint (#154)

The [test-only exclusion checkpoint](hosted-exclusion-guards-154.md) records bounded E1–E3/E6
HTTP and built React evidence on `11d636ba`, plus the exact remaining #152–158 gates. Its healthy
local PostgreSQL app now has supported native/Preferences/interactive-focus routes; the original
source inventory above is historical. This is not a full matrix, deployed Preview or release pass.
