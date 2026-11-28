# React Agenda preview

[#87](https://github.com/sinsenti/TimeTrace/issues/87) adds a **read-only opt-in** preview at
`/agenda-preview`. The current Agenda at `/agenda-view` and all existing entry points remain
unchanged except for a link to the preview. Use that Agenda for anything that writes.

## Build and run locally

The default daemon still needs only Python. The preview build uses Node **22.18+** and npm, runs
without a Node server, and writes ignored assets to `src/timetrace/interfaces/api/static/react-agenda/`.
Use an editable source checkout (`uv sync`); a Python-only install may not have this optional build.
Without the build the preview shows build instructions and a link back; the main app is unaffected.

```bash
uv sync
cd frontend/agenda
npm ci
npm run generate -- --check  # compare tracked types to the actual root-daemon schema
npm run check               # TypeScript
npm test                    # local-day/DST cases
npm run build               # Vite output served by the daemon
cd ../..
```

After intentionally changing an API contract, run `npm run generate` from `frontend/agenda/` and
commit the regenerated `src/api.generated.ts`. The generator runs the app's OpenAPI exporter with
isolated temporary DB and timer paths, does not start a daemon, and includes only the preview's GET
operations and their referenced schemas. `openapi-fetch` uses those generated types. There is no
second API server, cross-origin proxy, frontend persistence, or production deploy step.

Use the [isolated development recipe](development.md#isolated-development), not your personal DB:

```bash
scratch_dir="$(mktemp -d -t timetrace-react-agenda-XXXXXX)"
export TIMETRACE_DB_FILE="$scratch_dir/demo.db"
export TIMETRACE_TIMER_STATE_FILE="$scratch_dir/active_timer.json"
export TIMETRACE_HOST=127.0.0.1 TIMETRACE_PORT=18187
export TIMETRACE_IDLE_DETECTION_ENABLED=false TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED=false
uv run timetrace daemon
```

Use an unused non-8002 port. In a second shell with the **same exports**, check `/health` on that
port, then seed the scratch daemon with a historical date and the browser's IANA timezone:

```bash
uv run python -P frontend/agenda/scripts/seed-preview.py --day 2026-10-25 --timezone Europe/Warsaw --dense
```

Choose another elapsed day if needed. The script guards against the default port and a non-scratch DB,
seeds real API records, and prints the separate future day with a projected occurrence. Omit `--dense`
for the small fixture. Browse `http://127.0.0.1:18187/agenda-view`, follow the preview link, pick the
fixture day, and inspect the moved plan, carry-in work and uncertain legacy row. Try the printed future
date, search `Writing`, and inspect the active running and paused timers. The timer clock is a snapshot
from the daemon, not an estimated or live browser clock; **Refresh timers** takes another snapshot.

For a repeatable Orca browser read/race/Retry probe, start on Today in the preview and run:

```bash
orca eval --page <page-id> --expression "$(< tests/browser_react_agenda_87.js); probeReactAgenda('2026-10-25', '<projection-day>')" --json
```

It delays real responses and injects HTTP failures at the browser fetch boundary; the backing data and
successful Retry reads use the real daemon. Repeat with `orca viewport --page <page-id> --width 390
--height 844 --mobile --json` after a reload and check focus, target sizes, scrolling and the stacked
inspector. Width emulation is not physical iPhone Safari or Android Chrome validation.

## Read boundaries

- `GET /agenda?start=…&end=…&include_task_titles=true`: browser local midnight through *next local
  midnight*, as UTC instants, with the default overlap cohort. The response provides full intervals,
  not clipped fragments. The optional title map resolves only task IDs in those rows, in the same
  read snapshot; no unbounded Tasks list or per-row requests. Calendar/default callers are unchanged.
  Plan originals, current schedules and virtual projections are shown as plans; legacy rows do not
  become recorded work. The UI does not calculate totals from the ledger.
- `GET /api/tasks/launcher?view=priority&limit=20&q=…`: use the existing bounded discovery and its
  configured completion, ranking and timezone behavior. Search is filter-only and independent of the
  date/timers. No selected result or schedule hint becomes timer intent.
- `GET /timers`: display unfinished timer state and measured elapsed time as of `observed_at`, including
  unresolved idle review where present. The response types document the preview fields while preserving
  existing timer/gap fields for the shared workspace. No selection or mutation state is persisted here.

Mutations, pins, full history grouping/filtering and correction details, shared keyboard/launcher
behavior, parity and cutover are later work, not disabled controls in this preview. Future Start work
must reuse the existing captured-task/idle preference, receipt/recovery and selection ownership
contracts; a discovery hint does not link a plan, and choosing an existing paused/frozen timer must not
resume it. Busy mutation timing, broader accessibility and physical device validation, fallback at
cutover, offline support, hosting and production rollout are not proven or implemented by this slice.
