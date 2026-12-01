# Revision preview parity ([#117](https://github.com/sinsenti/TimeTrace/issues/117))

Use `/revision-preview` from the shared [React web preview](react-web-preview.md), from the current Revision's **React preview** link, or from an Agenda recorded-work inspector. `/revision` remains the default. The preview reads and writes the current daemon's review and rating records; it doesn't run a timer controller or calculate review totals itself.

| Workflow | Current behavior carried into the preview |
| --- | --- |
| Day and history | `date=YYYY-MM-DD` is a local calendar label. Today, saved/absent/dismissed badges, five grade bands, matching other days, and Reviewed/Missed/Dismissed history filters use the existing summary and history reads. A history editor can become the main day without duplicating its draft; selecting another date does not submit either draft. |
| Retrospective | Same 1–5 overall rating, highlights, friction and notes. Save and Ctrl+Enter submit the selected date; confirmed dismissal saves its review fields without saving its custom rating drafts. Confirmed discard reads the saved data for that editor; cancellation is nonmutating. Partial saves retain independent field/rating acknowledgements in that editor. |
| Day evidence | Totals, starts, created-then-done count and task/tag attribution come from `/revision/day-summary`. Selecting a breakdown row filters the evidence list, not aggregate totals; Calendar opens the same date and tag or task (`__none__` for unassigned). Tag fan-out can exceed the day total. |
| Session list and legacy sessions | The optional list follows the Browser setting. Search by note, tag or linked title; All/Reviewed/Missed/Exempt use exact saved rating and exemption metadata. A review can be rated and exempt simultaneously. Legacy uncertain sessions support notes/tags, exemption (including a quick Exempt action), rating Save, confirmed reset and confirmed delete through the existing endpoints. Legacy metadata does not classify typed correction lineage; open the exact interval to inspect lineage. |
| Explicit recorded work | Exact typed work is read through `/recorded-work/{id}`. Inspect saved interval, note, tags, linked task/plan and ratings. Agenda retains authority for recorded-work notes, correction and deletion, and the existing daemon does not allow changing typed work's session exemption. A corrected fragment is read-only for ratings and points to its original UUID. Edit or remove ratings on that original, not on the fragment; if the original is unavailable, historical entries remain read only. |
| Task Inspector | Search/select exact task, see its own evidence and existing accounting, open a linked interval or exact React Task details with a return link to this selected day and task, save difficulty/text/ratings and reload the saved review. No completion, schedule, descendant or time mutation. Task management itself remains a separate page. |
| Custom ratings | List/create/edit/delete by exact scale ID, including negative/zero whole-number bounds and contexts (`day`, `session`, `task`, or existing imported context). Required scales allow explicit dismissal as today. Context/range edits do not rewrite previous entries; historical entries outside a context are read only. Confirmed deletion removes attached entries; read-only checks separate uncertain scale writes from another attempt. |
| Handoffs | `date`, `tab` (`day`, `overview`, `sessions`, `tasks`, `ratings`), exact `session`, and exact `task` are URL context. The built preview accepts the old hash aliases. Generated handoffs use query parameters so the unbuilt page can pass context to current Revision. Opening from a linked interval uses the interval's local start day. Task details from an interval returns to that exact session context. The current exact typed-work fallback shows the same saved note, links and original ratings read-only; for an uncertain legacy session it opens the existing editor. No route or DB cutover. |
| Mobile and accessibility | Plain links, labelled fields, native modal focus, explicit buttons and single-column flow at narrow widths. Phones use a **Section** picker in place of the desktop navigation links. Physical iPhone/Android, assistive technology, and perf gates are separate. |

The Day workspace toolbar keeps the exact selected date next to Today. On desktop, the
retrospective and recorded evidence share a divided editor; below 900px they stack. At phone widths
(up to 44rem), the selected date and daily reflection lead a notebook layout. **Show evidence** opens
recorded activity below the reflection; **Hide evidence** folds it away. Both the reflection and
evidence remain mounted: toggling retains text, overall/custom ratings, grouping and filters without
saving or discarding. Each retained date owns its own disclosure. Above 44rem evidence stays visible,
including after resizing from a closed phone disclosure. Save day review, dismissal, session/rating
saves and cross-page handoffs retain their existing independent boundaries. Other Revision modes and
the desktop split are unchanged.

Midnight uses a dark overall-rating field with graded text and the existing focus ring. The older
`layout` phase of `browser_react_revision_117.js` predates the phone disclosure; for phone evidence
controls use the dedicated regression below.

## Phone notebook regression ([#134](https://github.com/sinsenti/TimeTrace/issues/134))

Build with `npm ci --prefix frontend/agenda`, `npm --prefix frontend/agenda run check` and
`npm --prefix frontend/agenda run build`. Start a fresh daemon on `127.0.0.1:18405` with an absolute
`TIMETRACE_DB_FILE=/tmp/timetrace-revision-notebook.XXXXXX/test.db` from
`mktemp -d /tmp/timetrace-revision-notebook.XXXXXX`, set **before imports**. Disable idle detection
and native notifications (`TIMETRACE_IDLE_DETECTION_ENABLED=false` and
`TIMETRACE_NATIVE_NOTIFICATIONS_ENABLED=false`). Never use the personal daemon/database.

Run `node --test tests/browser_react_revision_notebook_134.cjs` with Playwright available (`PW` and
`CHROME` can select an external module/executable), passing the same `TIMETRACE_DB_FILE`. Finish the
build before the probe and do not rebuild while it runs (Vite empties its output directory). The probe
seeds synthetic tasks, exact work, a legacy session, two day reviews and a day scale through public
APIs. Use a fresh database for each invocation. It checks 320/390/704/705/800/1280px, keyboard evidence
disclosure, retained DOM/drafts/filter/rating state across hiding, date Back, mode changes and resize,
exact interval seconds and handoff URLs, no navigation autosaves, optional Session Review, separate
session/day writes, and retry after one explicitly faked rating rejection. All other API calls use
the real daemon. No timer mutations, providers or native/idle actions are exercised. Physical touch, screen
readers and other browser engines remain separate acceptance checks.

## Real-daemon check

Use the optional build in `frontend/agenda`, loopback port `18237`, `TZ=Europe/Warsaw`, and a fresh absolute `TIMETRACE_DB_FILE` in a private temp directory from `mktemp -d -t tt-rev117.XXXXXX` (filename `revision.db`). Set the environment before all TimeTrace imports. Do not use personal data or disable unrelated safeguards. Confirm `/health` matches the isolated path. In Orca open `/revision-preview?date=2000-10-29&tab=overview`, then evaluate `tests/browser_react_revision_117.js` inside an async function: call `revisionFixture()` once, reload, and call `revisionProbe('days')`. The fixture spans the Warsaw autumn transition. The day probe briefly substitutes one 503 at the rating POST boundary; it checks exact server reads and confirms that retry does not replay acknowledged requests.

Open `/agenda-preview?date=2000-10-29&entry=<fragment>` and actually follow **Review this interval and its ratings**. Run `revisionProbe('fragment')`, open the exact current counterpart and compare its note, selected UUID and original rating UUID, then open the original and run `revisionProbe('original')`. Reload and confirm the updated score and linked plan. Use `/revision-preview?date=2000-10-29&tab=sessions&session=<legacy>`, `tab=ratings`, and `tab=tasks&task=<task UUID>` for the `legacy`, `scales`, and `task` phases. Repeat essential entry/save/navigation checks at 390px with `pointer: coarse`. `tests/test_react_revision_preview.py`, `tests/test_rating_administration.py`, and `tests/test_saved_corrections.py` cover HTTP behavior without relying on browser layout.
