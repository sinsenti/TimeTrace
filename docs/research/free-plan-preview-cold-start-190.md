# Free-plan cold starts: health pings versus startup work (#190)

**Recommendation:** Keep Vercel Hobby and Neon Free, retain the private access gate, and measure
startup work before changing code. Don't add scheduled warming. A health ping can check if the
service answers now; it cannot promise that the next user gets the same Python process or a warm
database. This is a technical and operational recommendation, not a claim that external pings are
categorically prohibited by provider terms.

## What providers support

- Vercel [Cron usage and pricing](https://vercel.com/docs/cron-jobs/usage-and-pricing) limits Hobby
  schedules to once a day. [Cron behavior](https://vercel.com/docs/cron-jobs) targets Production
  deployments, not the protected synthetic dev Preview. More frequent third-party HTTP pings do
  not guarantee process reuse or warm capacity. Vercel [Fluid Compute](https://vercel.com/docs/fluid-compute)
  can reduce cold-start exposure, but paid Production pre-warming is not a Hobby guarantee.
- Neon [compute lifecycle](https://neon.com/docs/introduction/compute-lifecycle) documents Free-plan
  scale-to-zero after about five minutes of inactivity. A Vercel hit that does no query doesn't
  reset that database idle interval. Deliberate database pings would consume compute allowance and
  still would not pin the Vercel function. At 0.25 CU, continuously active compute for 30 days is
  about 180 CU-hours before provider-specific metering, versus the published 100 CU-hours/month
  Free project allowance in [Neon usage metrics](https://neon.com/docs/introduction/usage-metrics).
  This is arithmetic, not observed usage; [#198](https://github.com/sinsenti/TimeTrace/issues/198#issuecomment-7532269708)
  records a separate management snapshot with headroom under normal use.
- The Preview is protected on all deployments. Vercel [Deployment Protection](https://vercel.com/docs/deployment-protection)
  and [automation bypass](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation)
  are distinct. A signed-out uptime monitor that gets redirected did not execute the handler;
  don't add a public exception or bypass credential to make it work.
- The supported engineering patterns are to reduce startup/dependency work and to pay for warm
  capacity where strict cold latency justifies it. See [Cloud Run development tips](https://cloud.google.com/run/docs/tips/general),
  [Cloud Run minimum instances](https://cloud.google.com/run/docs/configuring/min-instances), and
  [AWS Lambda provisioned concurrency](https://docs.aws.amazon.com/lambda/latest/dg/provisioned-concurrency.html).
  These are examples of what other platforms document, not options available on Vercel Hobby.
  Distinguish readiness from liveness; see [Cloud Run's probe guidance](https://cloud.google.com/run/docs/configuring/healthchecks).

## TimeTrace's exact hosted health route

Trace [`deploy/vercel/git_app.py`](../../deploy/vercel/git_app.py) →
[`hosted_preview.py`](../../src/timetrace/hosted_preview.py) → [`hosted.py`](../../src/timetrace/hosted.py)
from `4d6891fa`, **not** the separate local-daemon health route. The hosted app builds a lazy
`NullPool` engine, then checks the Postgres schema and provisioning before its first otherwise
allowed request, including `/health`. The successful check is remembered for that process; warm
`/health` returns `{"status":"ok"}` without another database check or query. A local ASGI probe
with only the readiness check replaced by a counter observed `[1, 1, 1]` after three health reads
in one instance. This is neither a live warming test nor evidence that a provider pins instances.
A healthy instance can therefore coexist with an idle Neon compute.

## Measured next step

A fresh-process replay of the exact archived and sealed `4d6891fa` Git package on the shared local
host (one discarded primer, five measured samples, fake deployment settings, no database/network)
constructed the app in median **3,878 ms**, range **3,627–4,337 ms**. The previously deferred
LangGraph graph stayed absent; the eager local-only Google router still loaded. A separate
`-X importtime` diagnostic showed ~3.37 s inclusive for `hosted_preview`, ~1.68 s for the router
package, ~1.37 s for service exports and ~1.16 s for `ai_chat_service`. These are nested timings,
not additive, and exclude Vercel and Neon. Do not subtract these from provider logs to assign a
cloud latency budget.

Two additional in-memory counterfactuals used the unchanged sealed package. Fresh process per arm,
six alternating pairs per comparison after discarded primers, same interpreter and local-only
fake inputs. Both variants left the hosted and lazily assembled daemon route counts unchanged;
this is not full functional or security qualification.

| Counterfactual | Median paired change | Observed paired range |
| --- | ---: | ---: |
| Defer local daemon router assembly until explicitly requested, vs existing | −107 ms | −138 to +97 ms |
| Additionally defer the `AIChatService` package re-export, vs router-only | +121 ms | −556 to +989 ms |

The local Google router and, in the second variant, the chat service really did stay unloaded
until needed. But less code in the import graph is not proof of a meaningful gain: the router-only
result is small relative to the cold wait, and the extra change is noisy with no consistent win.
Do not ship either. Only a subsequent controlled candidate and matched repeated **verified-idle**
Preview comparison can support a cloud speedup claim. If runtime startup remains the limit, a
protected static document shell can make first paint earlier; authorizing data and writes must
still wait for the established readiness, capability and Preferences checks. Do not move those
checks or split packaging until a controlled experiment justifies the additional complexity.

## Optional cloud timing probe

For an exact qualified Git-connected **dev Preview** diagnostic artifact, scope
`TIMETRACE_PREVIEW_STARTUP_TIMING=1` to its synthetic Preview environment only. The production
project and local daemon do not use this flag. No extra server routes or browser requests are
introduced. Vercel Authentication, the synthetic database restriction, the asset seal and the
schema prerequisite still apply. Capture only `tt-preview-startup` records and provider's
invocation timings in a normal signed-in, read-only capture after verified natural idle:

- `construct`: elapsed from Python entry module to the factory (includes imports), and factory
  elapsed (includes metadata, asset seal, and app creation). There is no clock before entry into
  Python inside this app; provider initialization may overlap these values.
- `readiness`: elapsed schema gate, `engine.connect()` elapsed (driver/TLS/dialect initialization
  can be included), and success flag; a pre-connect failure leaves connection timing null.
  The connection duration is inside readiness; do not add them. Do not equate any remainder with
  a Neon-management wake duration or subtract unlike clocks to infer exact platform overhead.
- These events are server-log-only, contain fixed labels/booleans/durations and no request,
  database, identity or exception contents, and do not change HTTP responses. The gate logs one
  success per instance, and a failure may log once per retried attempt; warm requests emit none.

Compare matched cold document → direct follow-up reload pairs and keep warm, verified-idle and
phone evidence separate. Stop and discard if attribution is ambiguous or an authoritativeness,
privacy or receipt check regresses. Remove the opt-in flag after the measurement window.
No warm traffic scheduled or provider settings changed during local verification.

## First hosted probe on `18f278cd`

The protected Frankfurt synthetic `dev` deployment passed its signed local qualification
(2,275 passing Python cases, three intended skips, 57 early IDs counted once), plus signed-out
protection on both URLs. The branch-scoped timing flag was enabled on synthetic Preview only.
One normally authenticated Preferences visit followed a management-only idle precheck, then the
same tab reloaded once. The repeated hosted samples needed for a speed claim are not yet available.

| Observation | Verified idle first open | Immediate reload |
| --- | ---: | ---: |
| Browser first byte | 19.20 s | 0.112 s |
| Browser full HTML | 25.24 s | 0.173 s |
| Browser visible readiness upper bound | 40.13 s | 9.53 s |
| Matched Frankfurt Vercel start type | cold | hot |
| Provider initialization | 5.22 s | not reported |
| Provider handler | 778 ms | 5 ms |
| Python entry to factory (primarily imports) | 4.04 s | no new construction |
| App factory | 320 ms | no new construction |
| Readiness gate, including connection | 727 ms | no new gate |
| Driver connection inside readiness | 669 ms | no new connection in handler |

Timed server events matched the document by provider request ID; no request IDs or private payloads
are retained here. The first cold asset followed full HTML by about 6 ms. These timings are nested:
Python construction is inside provider initialization, and driver connection is inside readiness.
Neither the instrumented phases nor their naïve sum explains the 25-second document wait. The
warm document was fast but visible readiness was also unusually slow. Treat the browser pair as an
outlier: do not infer a regression, a deployment speedup, or a more specific network/provider
cause. Neon was observed idle before the first request; follow-up compute events could not be
retrieved in the same window and no wake duration is claimed.

Next: collect matched natural-idle pairs on the same deployment in a quiet browser/network
window, with an independent ordinary desktop check if the large gap recurs. Keep the protected
static-shell option separate; neither it nor prior import experiments are a demonstrated fix.
