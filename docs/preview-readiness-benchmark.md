# Measure private Preview readiness ([#191](https://github.com/sinsenti/TimeTrace/issues/191))

Use this opt-in benchmark for [the ten-page baseline](https://github.com/sinsenti/TimeTrace/issues/183),
not as a load test or timing gate. It runs the built app, not an API-only surrogate. Start with two
same-shape runs. Keep local, Frankfurt, desktop, emulated layout and each navigation phase separate.
No deployment, Preview settings changes, personal data, auth bypass, or paid operation is needed.

## Local: built React → packaged ASGI → disposable PostgreSQL

From the reviewed checkout, with Python 3.14, Node 24, Docker and `postgres:17` available:

```bash
umask 077
scratch=$(mktemp -d "${TMPDIR:-/tmp}/tt-readiness.XXXXXX")
export TIMETRACE_DB_FILE="$scratch/unused.sqlite" LANGSMITH_TRACING=false
sha=$(git rev-parse HEAD)  # or the exact reviewed application commit being measured
uv sync --frozen --extra hosted
uv pip install --python .venv/bin/python playwright
.venv/bin/python -P -m playwright install chromium
./scripts/prepare-vercel-preview.sh --full "$scratch/stage" "$sha"
(cd "$scratch/stage" && uv sync --frozen --no-dev --extra hosted --no-install-project &&
  bash scripts/build-vercel-workspace.sh)

# Fresh container with a loopback-only random port. Never point these commands at a real DB.
cid=$(docker run --rm -d -p 127.0.0.1::5432 -e POSTGRES_USER=tt_test \
  -e POSTGRES_DB=tt_spike -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17)
trap 'docker rm -f "$cid" >/dev/null' EXIT
until docker exec "$cid" pg_isready -h 127.0.0.1 -U tt_test -d tt_spike; do sleep 1; done
port=$(docker port "$cid" 5432/tcp | cut -d: -f2)
export TIMETRACE_SPIKE_POSTGRES_URL="postgresql+psycopg://tt_test@127.0.0.1:$port/tt_spike"
TIMETRACE_HOSTED_MIGRATION_URL="$TIMETRACE_SPIKE_POSTGRES_URL" \
  .venv/bin/python -P -m timetrace.db.hosted_migrate
export TIMETRACE_READINESS_DAY=2026-12-05   # choose a recent historical anchor to reproduce the shape
.venv/bin/python -P -m timetrace.preview_seed --busy --timezone America/Los_Angeles --day "$TIMETRACE_READINESS_DAY"
docker exec "$cid" psql -v ON_ERROR_STOP=1 -U tt_test -d tt_spike -c '
  CREATE ROLE tt_bench LOGIN;
  GRANT CONNECT ON DATABASE tt_spike TO tt_bench;
  GRANT USAGE ON SCHEMA public TO tt_bench;
  GRANT SELECT ON ALL TABLES IN SCHEMA public TO tt_bench;
  GRANT UPDATE (id) ON hosted_timer_state TO tt_bench;'
export TIMETRACE_READINESS_DATABASE_URL="postgresql+psycopg://tt_bench@127.0.0.1:$port/tt_spike"
task=$(docker exec "$cid" psql -U tt_test -d tt_spike -Atc \
  "SELECT id FROM task WHERE title='Outline the dunes chapter'")

for width in 1440 390; do
  for run in 1 2; do
    .venv/bin/python -P scripts/preview-readiness/run.py --stage "$scratch/stage" \
      --sha "$sha" --day "$TIMETRACE_READINESS_DAY" --task "$task" --width "$width" --run "$run" \
      > "$scratch/local-$width-$run.jsonl"
  done
done
node scripts/preview-readiness/summarize.cjs "$scratch"/local-*.jsonl > "$scratch/local-distributions.jsonl"
```

The `UPDATE (id)` grant is only on this disposable DB: PostgreSQL requires some update privilege
for Focus's `SELECT … FOR UPDATE`. That role cannot write the timer state column or insert receipts.
The initial document is not preceded by a health request. Each invocation gets its own loopback
process and Chromium context. Default phases are one initial visit to each page in sequence, then
five warm navigations per page; add `--warm-reloads` on **both** runs to add a different phase of five
warm reloads per page. `--tasks-view outline` selects Outline instead of the default Kanban; compare
like for like. Device timezone defaults to the seed timezone locally; 390 CSS pixels with touch
emulation is not a physical phone. Network is unshaped loopback. `TIMETRACE_TEST_CHROME` optionally
selects a specific Chromium executable.

The busy fixture has 40 synthetic tasks, 33 recorded intervals, nine stored plans (eight upcoming,
one historical), four upcoming recurring projections, one date-only event, three habits with 42
logs, five day reviews and four starter dashboards. Anchor the survey to a busy date with recorded
and planned evidence. Record the browser/zone, dates, page variation (including dashboard when
selecting a nondefault one), app SHA, fixture counts, and the known environment separately from
contents, IDs and URLs. The built-in harness selects the default dashboard.

## Frankfurt: read-only, existing normal owner session

Only use the exact protected synthetic Frankfurt deploy verified to match the supplied Git SHA.
Confirm the fixture and **no unfinished timers** before a survey. Do not start a timer or touch the
owner's tab. The app's GET for notices can evaluate existing timers; with the blank seeded timer
state it rolls back without changing data. A Statistics `POST /analytics/query` computes a read-only
report. The benchmark does not click editing controls, call a health route, extract cookies,
copy a storage profile, collect headers, or automate login. No staging, migration or seeding is part
of the hosted procedure.

In an Orca-managed checkout, set `PREVIEW_ORIGIN`, `PREVIEW_SHA`, `BUSY_DAY` and `BUSY_TASK` locally
from the already verified deployment and busy fixture. `BUSY_TASK` is a synthetic exact task UUID;
it is never included in the sampling output. Use the same values for both rounds:

```bash
umask 077
scratch=$(mktemp -d "${TMPDIR:-/tmp}/tt-hosted-readiness.XXXXXX")
for run in 1 2; do
  python3 -P scripts/preview-readiness/run.py --origin "$PREVIEW_ORIGIN" --sha "$PREVIEW_SHA" \
    --day "$BUSY_DAY" --task "$BUSY_TASK" --run "$run" > "$scratch/frankfurt-$run.jsonl"
done
node scripts/preview-readiness/summarize.cjs "$scratch"/frankfurt-*.jsonl > "$scratch/frankfurt-distributions.jsonl"
```

The runner creates, targets and closes its **own** tab. If normal authentication is missing, stop;
mark the uncovered cases UNRUN. The origin and SHA are operator assertions, not provider attestations.
Orca's current desktop command installs the observer *after* navigation; if the DOM is already
ready, the observation is an **upper bound**, not the paint/commit time. Every such sample reports
observer start and actual viewport. Navigation TTFB, FCP and Resource Timing are independently
relative to document start. Orca's viewport emulation resets on navigation; `--width 390` in hosted
mode reports UNRUN rather than mislabeling a desktop startup or resizing midway through it. An
owner-signed-in browser with viewport emulation and a predocument script, or explicit owner acceptance
on a real device, is a separate measurement. No device/cold result is implied by the local run.

## What counts as ready

All ten require an actual workspace surface and completed successful capabilities and Preferences
reads; neither the static HTML nor a loader is enough. Selectors are intentionally scoped to the
busy, full Preview workflows, not meant to declare an arbitrary empty workspace broken.

| Page | Witness |
| --- | --- |
| Agenda | Loaded History & Plans / Day timeline rows and actionable timer launcher after timer and launcher reads |
| Calendar | Grid with rendered entries from the selected range |
| Tasks | Populated board or Outline after the saved task read; failed refresh does not count |
| Task Details | Exact task stats read and rendered saved details, editor (or saved properties) and own history |
| Statistics | First successful, in-viewport widget and, separately, successful results for every widget on the selected dashboard |
| Habits | Loaded habit cards after the habit read, not the toolbar alone |
| Revision | Loaded day status and enabled review editor |
| Focus & Goals | Goal controls plus successful goal, context, timer, notice capability, notice and defaults reads |
| Preferences | Saved workspace form rendered with a valid timezone field and controls enabled |
| Weekly Review | Loaded evidence totals and daily comparison rows |

A success mark is independent of incidental requests. `/timers` and the notice/defaults families
include the first read; later occurrences of those periodic families are listed as observed polls
or refreshes, never added to readiness/chain. No wait for network idle or arbitrary quiet window.
`throughReady` collects **completed** known requests through the readiness mark, not a claim that
each is causal. `throughFirstWidget` gives the earlier Statistics window. `untilCutoff` is diagnostic
only for an unfinished sample. Unknown/network-provider calls are counted without names. Late and
in-flight work may be absent if not finished by collection. `chain` reports the longest measured
span along known source edges (capabilities → Preferences → workflow reads, plus known serialized
route subchains such as dashboard list → dashboard → widget). It includes intervening gaps and does
not assign them to the server or infer dependencies from overlapping timings. Asset entries count
built React JS/CSS; `transferBytes` includes protocol overhead and may be zero with cache reuse,
while `bodyBytes` is encoded body size. Common non-React scripts are not in those asset totals.

Output is a fixed projection: safe route names, synthetic fixture labels, bounded browser metadata,
boolean/enum readiness, numeric statuses/counts/times. It never contains document text, URLs,
queries, IDs, response bodies, headers, raw console, credentials, or HARs. Summary reports count,
minimum, median and maximum by route/phase/viewport/run, not p95 from five samples. Initial means
first measured visit to **that route in this invocation**, not first auth, verified cold function,
Neon wake or isolated first visit to every page. Provider state, CPU and region attribution require
independent provider telemetry matching the actual run; prior last-API samples cannot supply it.
Keep the receipts outside Git and summarize the findings and unresolved questions for the map
without replacing its decision graph.

## Checks

```bash
node --test tests/test_preview_readiness.cjs
TIMETRACE_TASK_BROWSER=1 TIMETRACE_READINESS_STAGE="$scratch/stage" \
  TIMETRACE_TEST_CHROME=/path/to/chromium \
  .venv/bin/python -P -m pytest -q tests/test_preview_readiness_browser.py
```

The opt-in browser regressions hold real loopback requests without altering PostgreSQL responses:
visible Agenda while History is held, ready Agenda before a background timer poll finishes, and the
first useful Statistics widget before a second report settles. They assert ordering, not speed.
Only the loopback test helper probes health as fixture startup, outside any timing receipt. The
benchmark timeout bounds a hung case; no test asserts a user latency budget.
