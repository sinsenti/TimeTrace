# Statistics viewing preview (#114)

Build the [React UI](react-agenda-preview.md#build-and-run-locally) and open `/stats-preview`.
The old `/stats` URL redirects here with its query intact. To link to a
specific dashboard, use `?dashboard=<full dashboard ID>`. The exact selection survives reload and
Back/Forward; the unqualified view uses the existing last-dashboard preference. An optional `date`
from another preview is for onward navigation only. It **does not** override a saved report range.

| Viewing workflow | Preview behavior |
| --- | --- |
| Overview and named dashboards | List and read the existing persisted IDs, names, widget order and widths. Missing explicit dashboard IDs are reported instead of silently showing a different dashboard. A valid empty dashboard shows an empty state. |
| Refresh and per-card recovery | Refresh rereads the dashboard list and exact selection before running one new set of saved report queries in the latest reporting context. While metadata is pending, the current cards stay visible in their previous context; failure leaves those results unchanged and offers a retry for the current selection only. Switching dashboards dismisses that read error and ignores late Refresh detail or errors from the previous selection. Unconfirmed writes still require verification even after switching dashboards. A failed report can be retried independently. Refresh and Retry do not send timer or dashboard mutations. |
| Structured charts | Tiles, tables, bar, line, doughnut and two-dimension stacked bar present server output. The stacked renderer pivots authoritative cells, keeps missing values empty, and falls back to separate rows when group keys collide. |
| Filters, context and attribution | Open **Saved query and context** for filters, independent ranges, effective timezone/week start and tag attribution. See warnings and truncation beside each result. The seeded **Stored session duration** and **Stored sessions** tiles include explicit recorded intervals and legacy rows (including future legacy rows where in scope), not typed schedules, projections, or live timers. Elapsed clock coverage, per-task union, and unassigned sums remain distinct. No grouped values are summed into a scalar in the browser. |
| Baselines | Tiles show the saved baseline/delta, supported charts overlay a ghost series, and **View data** shows the same named baseline and changes without requiring chart hover. No ghost ring over doughnuts. |
| Canvas and narrow reports | Desktop keeps dashboard actions, quiet saved-dashboard tabs, compact tile values and a four-track grid. At 767px and below, a labeled **Dashboard** picker and tap-to-expand **Actions** control form the pocket dashboard (#134). All saved widgets stack one per row in their existing order, without changing their persisted widths or definitions. Edit and Move earlier/later remain directly available on each card. The mixed stored-duration tile is marked **Stored**, not **Recorded**; explicitly recorded-work widgets retain their accounting labels. View data exposes chart values/baselines, and wide tables scroll within their own keyboard-focusable region. |
| Seeded chart drill-down | Activate a supported chart point, or use the row link in **View data**. It opens the exact widget/row inspector in React. Evidence uses the shipped local day summary, all-time tag text match, or all-time estimation buckets; the chart retains its own saved filters, range and units. Missing widgets and unavailable groups are reported without switching to another group. |
| SQL saved reports | Use the existing read-only endpoint and configured enablement/limits. Display a chart when saved columns support one, otherwise the SQL table. Errors and warnings stay on the affected card. |
| Management and legacy import | Create, edit, move, reset and delete saved reports in the preview ([#115](https://github.com/sinsenti/TimeTrace/issues/115)). The widget editor scrolls independently of its action footer, and the card retains explicit Move earlier/later buttons. The old importer for widgets stored only in the browser has been retired. Server-saved reports are unaffected. |

The view lazily loads its own Chart.js bundle. `frontend/agenda/src/statistics/data.ts` owns the
same-origin, generated-client adapter; the independent structured and SQL POSTs are query reads.
No analytics rule, SQL sandbox, timer writer, or schema has changed.

## Verify with synthetic data

Start a loopback daemon with an absolute, private `TIMETRACE_DB_FILE` before imports. On a named
dashboard save a scalar comparison, a grouped report with distinct elapsed/task-credit totals,
a multi-tag pair with fan-out/split, and a dense chart comparing two fixed ranges. Include a
limited result, a supported seeded drill-down and an empty dashboard; enable SQL only on the
scratch daemon if checking saved SQL output. Seed through the public API. Exercise desktop keyboard and
390px disclosures, independent Retry, selection/Back, local week preference, and aliases. The width check does not stand in for
physical iPhone/Android, screen-reader or release validation.

### Pocket dashboard regression checks (#134)

After `npm run check` and `npm run build` in `frontend/agenda`, run:

```bash
PW=/absolute/path/to/playwright CHROME=/path/to/chrome \
  node --test tests/browser_react_statistics_mobile_134.cjs
```

This dedicated public-page probe serves the built shell/static assets on isolated loopback port
**18406**, with synthetic intercepted HTTP responses. It starts no daemon and imports no application
or database; all unexpected requests and page errors fail the checks. It covers 320/390/767px,
light/dark presentation, picker/Back/reload/empty/missing selections, exact report requests and order,
comparison/table/warning access, independent report Retry, disabled saved SQL, tap-accessible editing
and explicit reorder, and unchanged 1440px desktop layout with draft retention across resizing.
Only the explicit reorder test acknowledges a fixture mutation. This checks browser presentation
and request contracts, not server analytics semantics or physical mobile/screen-reader acceptance.
