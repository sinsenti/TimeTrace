# React web preview

The opt-in [React web preview](https://github.com/sinsenti/TimeTrace/issues/109) uses one
FastAPI daemon, one database and one timer authority. `/dashboard` (Calendar) and `/agenda-view`
remain the default pages. Start at `/agenda-preview` or `/calendar-preview`; links between previews
open ordinary tabs so the originating page's selection or unsaved inputs stay where they are.
Destinations not yet ported open their current pages. The header on each preview also links directly
to its current counterpart. No Python-only installation needs to build the preview.

## Adding a page

Use the existing [optional build and generated API workflow](react-agenda-preview.md#build-and-run-locally)
in `frontend/agenda/`. The folder and `/static/react-agenda/` asset path retain their existing names.
Add an explicit `*-preview` route in `interfaces/api/routers/web.py` using `serve_preview` and the
current counterpart as its unbuilt fallback; don't add a wildcard that captures daemon resources or
replace a default route. Register the path and label in `frontend/agenda/src/preview-routes.ts`, and
add the page's lazy entry to `src/main.tsx`. These files are routing, not owners of page workflows.
Use `PreviewNavigation` and preserve the page's deep-link parameters in the fallback URL. Use
`previewLinks` for standard destinations with page-specific context overrides when needed.

The generated same-origin client is in `src/reads.ts`; build on root-daemon response types, not a
parallel browser model of domain rules. For bounded reads see `src/use-read.ts` and Calendar's
keyed range boundary; keep state owned by the route or the captured request. Timer controls must
reuse the [Agenda timer workspace and operation recovery](react-agenda-preview.md#timer-write-boundary),
not create a new writer or use navigation to start, resume or replay an operation. Calendar does not
mount a timer workspace.

## Calendar read slice ([#110](https://github.com/sinsenti/TimeTrace/issues/110))

- URL context is `date` (browser local calendar date), `view` (`timeGridDay`, `timeGridThreeDay`,
  `timeGridWeek`, `dayGridMonth`), `tag` **or** `task` (including `__none__`), and optional exact
  `entry` (UUID or `virt:` occurrence ID). Current `/dashboard` understands date, view and filter;
  selecting an exact entry by URL is preview-only. Inspector links open the exact entry on its
  local start day in the other preview when that entry belongs to the destination's day cohort.
  For an imported zero-duration entry exactly at local midnight, Calendar offers an Agenda **day**
  link, not a broken exact link: Agenda uses overlap, and the legacy exact GET lacks a typed kind.
  The Agenda plan inspector also offers a labeled current Calendar link with the same day and task
  filter. Browser settings supply starting/remembered view and Sunday or Monday week start.
  Back/Forward restores the preview URL context.
- Day is one local date. Like current Calendar, 3 Day shows the chosen date and the next two dates,
  stepping one day at a time. Week uses the
  configured week start, and Month shows the six-week grid including adjacent dates. The desktop
  grid offers an equivalent list layout; narrower screens use the list without horizontal panning.
  Dense overlapping entries remain reachable via the grid overflow or the list disclosures.
- One typed `GET /agenda` per range/retry uses local midnight boundaries converted to UTC with
  `legacy_cohort=start&include_task_titles=true`. As in current Calendar, plans and live
  projections overlap the range while recorded and uncertain legacy rows are selected by start.
  This differs intentionally from Agenda's overlap read and is not a totals or reporting cohort.
  Filtering uses exact entry tags (including the `#general` default) or task IDs from that bounded
  snapshot. No unbounded task registry, per-row fetches, totals reconstruction or read-side
  materialization. The inspector presents full saved intervals, not screen-clipped fragments.
- `src/calendar/context.ts` owns navigation and the bounded window; `data.ts` owns the read adapter;
  `schedule.tsx` owns the grid/list display; `page.tsx` owns filters and the inspector. Session
  editing and recurrence-scope actions belong to [#111](https://github.com/sinsenti/TimeTrace/issues/111).
  Task planning controls, timer overlays, report totals and other legacy workflows are not shown
  as disabled placeholders; use the current Calendar for them. Uncertain history is never labeled
  recorded work, and a projection's original plan is provisional.

### Verification recipe

Build the preview and start the real root FastAPI app at `127.0.0.1:18221` with an absolute,
private scratch `TIMETRACE_DB_FILE` set before imports. Seed through the API. Use a day with a
moved persisted plan, a separately recorded interval, an uncertain legacy row, a cross-midnight
plan and a cross-midnight record that started before the day; also seed a future projection and a
busy day with many overlapping entries. Inspect original/current endpoints and compare the same
filtered date via the explicit current Calendar fallback. Follow the Agenda link and check the
entry identity. Repeat with 390px Orca mobile emulation and exercise the collapsed busy list.

`tests/browser_react_calendar_110.js` is a manual Orca `eval` probe, not a generic fixture loader.
Its fixed fixture uses browser zone `Europe/Warsaw`, historical normal day `2026-10-25`, one
additional plan on `2026-10-26`, a midnight zero-duration Markdown import and separate plan on
`2026-10-27`, 110 plans and 110 recorded intervals on `2026-10-28`, and empty day `2026-10-29`.
Seed an entry confined to `2026-10-24` to check exclusion from the anchor-first three-day view.
The probe specifies the fixture's exact labels, tags and IDs.
It deliberately holds one real range response and substitutes one failing HTTP response at the
browser fetch boundary. Physical devices, other engines, screen reader and release validation
are separate from width emulation and the scoped tests.
