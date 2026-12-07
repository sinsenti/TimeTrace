import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { previewRoutes } from "../preview-routes";
import { canInspectGroup, inspectionHref, inspectionKind, ReportInspection, type ReportGroup } from "./inspection";
import { useRead } from "../use-read";
import { hostedWorkspace } from "../hosted-workspace";
import { client } from "../reads";
import { apiMessage } from "./report-api";
import { measureUnit, ReportChart } from "./chart";
import { getContext, runReport, type SqlResult, type StructuredResult, type Widget } from "./data";
import { formatReportCell, formatTileValue } from "./format";

export function widgetTitle(widget: Widget) {
  if (widget.seed_key === "total_time" && ["Total Time Logged", "Recorded session time"].includes(widget.title)) return "Stored session duration";
  if (widget.seed_key === "total_sessions" && ["Logged Sessions", "Recorded sessions"].includes(widget.title)) return "Stored sessions";
  return widget.title;
}

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const exportLimitNote = "Complete current and baseline results; up to 2000 rows per period. Oversized exports are refused, not clipped.";

export function DashboardWidgets({ widgets, context, refreshVersion, controls, inspection, day }: { widgets: Widget[]; context: ReturnType<typeof getContext>;
  refreshVersion: number; controls: (widget: Widget, index: number, count: number) => ReactNode;
  inspection?: { widget: string | null; target: string | null }; day: string | null;
}) {
  const [siblingTotals, setSiblingTotals] = useState<{ version: number; values: Record<string, number | null> }>();
  const siblings = siblingTotals?.version === refreshVersion ? siblingTotals.values : {};
  const onSibling = useCallback((key: string, total: number | null) => {
    setSiblingTotals(old => {
      const values = old?.version === refreshVersion ? old.values : {};
      return values[key] === total ? old : { version: refreshVersion, values: { ...values, [key]: total } };
    });
  }, [refreshVersion]);
  const tracked = widgets.some(widget => widget.seed_key === "total_time") ? siblings.total_time : undefined;
  const estimated = widgets.some(widget => widget.seed_key === "est_total_hours") ? siblings.est_total_hours : undefined;
  const subtitle = tracked != null || estimated != null ? `Stored sessions: ${formatTileValue(tracked, "hours")} / Est: ${formatTileValue(estimated, "hours")}` : null;
  const missing = inspection && (!inspection.target || !widgets.some(widget => widget.id === inspection.widget));
  return <>
    {missing && <p role="status">The exact report widget or group is no longer available for inspection.</p>}
    {!widgets.length && <p>This dashboard has no saved widgets.</p>}
    <div className="statistics-grid" aria-label="Dashboard widgets">
    {widgets.map((widget, index) => <WidgetCard key={widget.id} widget={widget} context={context} refreshVersion={refreshVersion} day={day}
      target={inspection?.widget === widget.id ? inspection.target : null}
      controls={controls(widget, index, widgets.length)} onSibling={onSibling} subtitle={widget.seed_key === "estimation_score" ? subtitle : null} />)}
    </div>
  </>;
}

function WidgetCard({ widget, context, refreshVersion, onSibling, subtitle, controls, target, day }: {
  widget: Widget; context: ReturnType<typeof getContext>; refreshVersion: number;
  onSibling: (key: string, total: number | null) => void; subtitle: string | null; controls: ReactNode;
  target: string | null; day: string | null;
}) {
  const article = useRef<HTMLElement>(null);
  const { spec } = widget;
  const load = useCallback(async (_id: string, signal: AbortSignal) => {
    if (!spec) return { error: "This widget's saved definition could not be read." };
    try {
      return { result: await runReport(spec, context, signal) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : "Could not load this widget." };
    }
  }, [spec, context]);
  // Equal saved specs still need new results once authoritative detail is refreshed.
  const { read, retry } = useRead(load, JSON.stringify([refreshVersion, spec ?? null]));
  const result = read.status === "ready" ? read.data.result : undefined;
  const total = result?.mode === "structured" ? result.data.total : null;
  useEffect(() => {
    if (widget.seed_key === "total_time" || widget.seed_key === "est_total_hours") onSibling(widget.seed_key, total);
  }, [widget.seed_key, total, onSibling]);
  const error = read.status === "ready" ? read.data.error : read.status === "failed" ? "Could not load this widget." : null;
  const tile = spec?.mode === "structured" && spec.query.chart === "tile";
  const span = widget.width === "full" ? 4 : tile ? 1 : 2;
  const title = widgetTitle(widget);
  const tileResult = tile && result?.mode === "structured" ? result.data : undefined;
  const tileUnit = tileResult && measureUnit(tileResult);
  const completeExport = useCompleteExport(widget, context);
  return <article ref={article} id={`widget_${widget.id}`} tabIndex={-1} aria-labelledby={`report_${widget.id}`}
    aria-busy={read.status === "loading"} className={`statistics-widget statistics-span-${span}`}>
    <header className="statistics-widget-header">
      <h3 id={`report_${widget.id}`}>{title}</h3>
      <details className="statistics-widget-menu" onKeyDown={event => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.preventDefault();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }}>
        <summary aria-label={`More actions for ${title}`}>More</summary>
        <div className="statistics-widget-actions" role="group" aria-label={`Manage ${title}`}>
          {completeExport.button}
          {controls}
        </div>
      </details>
    </header>
    {tileResult && <p className="statistics-value">{formatTileValue(tileResult.total, tileUnit)}</p>}
    {read.status === "loading" && <p role="status">Loading report…</p>}
    {completeExport.error && <p role="alert">{completeExport.error}</p>}
    {error && <>
      <div><p role="alert">{error}</p><button aria-label={`Retry ${title}`} onClick={() => { article.current?.focus(); retry(); }}>Retry</button></div>
      {spec?.mode === "structured" && <ReportDetails><StructuredDefinition query={spec.query} /></ReportDetails>}
    </>}
    {result?.mode === "structured" && <StructuredReport widget={widget} result={result.data} subtitle={subtitle} title={title} day={day} />}
    {result?.mode === "sql" && <SqlReport widget={widget} result={result.data} title={title} />}
    {target && read.status !== "loading" && <ReportInspection widget={widget} rows={result?.mode === "structured" ? result.data.rows : undefined}
      timezone={result?.mode === "structured" ? result.data.meta.timezone : context.timezone ?? "UTC"} {...{ target, day }} />}
  </article>;
}

function useCompleteExport(widget: Widget, context: ReturnType<typeof getContext>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  async function download() {
    if (pending.current || widget.spec?.mode !== "structured") return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const { data, error, response } = await client.POST("/analytics/query/export", { body: { ...context, query: widget.spec.query } });
      if (!response.ok || !data) throw new Error(apiMessage(error, "Complete export unavailable. No file was downloaded."));
      if (data.result.meta.truncated || data.baseline?.meta.truncated) throw new Error("Incomplete export refused. Narrow the report range or grouping.");
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `timetrace-report-${widget.id}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    } catch (error) { setError(error instanceof Error ? error.message : "Complete export failed."); }
    finally { pending.current = false; setBusy(false); }
  }
  return { error, button: hostedWorkspace && widget.spec?.mode === "structured" &&
    <button type="button" aria-disabled={busy} aria-label={`Export complete ${widgetTitle(widget)}`} onClick={() => void download()}>
      {busy ? "Preparing complete export…" : "Export complete JSON"}
    </button> };
}

function StructuredReport({ widget, result, title, subtitle, day }: {
  widget: Widget; result: StructuredResult; title: string; subtitle: string | null; day: string | null;
}) {
  const inspectHref = useCallback((row: ReportGroup) => inspectionHref(previewRoutes.statistics.preview, widget, row, day), [widget, day]);
  const inspect = useCallback((row: ReportGroup) => { if (canInspectGroup(widget, row)) location.assign(inspectHref(row)); }, [widget, inspectHref]);
  if (widget.spec?.mode !== "structured") return null;
  const query = widget.spec.query;
  const { meta, comparison } = result;
  const unit = measureUnit(result);
  const dimensions = result.columns.filter(column => column.kind === "dimension");
  const tile = query.chart === "tile";
  const canInspect = Boolean(inspectionKind(widget));
  const hasPercentChange = result.rows.some(row => row.delta_pct != null);
  const summaryRow = result.rows[0]; // Tile comparisons use the server's scalar row, never a sum of groups.
  const tileDelta = formatTileValue(summaryRow?.delta, unit, true);
  const tileChange = formatTileValue(summaryRow?.delta_pct, "percent", true);
  const comparisonName = comparison?.label.split(" (")[0];
  const ended = query.filters?.some(filter => filter.field === "session_time_relative" &&
    !!filter.values?.length && filter.values.every(value => value === "past"));
  const warnings = [...meta.warnings];
  if (!tile && meta.totals_overlap) warnings.unshift("Totals overlap. The full-range scalar is independent of overlapping groups.");
  if (comparison && comparison.dropped_keys > 0) warnings.push(`${comparison.dropped_keys} baseline-only groups are not plotted.`);
  if (query.source === "sessions") warnings.unshift(ended
    ? "Ended stored sessions may include uncertain legacy history; not recorded work only."
    : "Stored sessions may include uncertain or future legacy rows; not recorded work only.");
  if (meta.basis === "unassigned_recorded_sum" || meta.basis === "summed_recorded_work") {
    warnings.unshift("Sums count overlapping intervals in full.");
  }
  const table = <ReportData title={title} headings={[...dimensions.map(column => column.label), result.columns.at(-1)?.label ?? "Value",
    ...(comparison ? [comparison.label, "Change", ...(hasPercentChange ? ["Change %"] : [])] : []), "Contributing count",
    ...(canInspect ? ["Inspect"] : [])]} numericStart={dimensions.length} hasInspection={canInspect}
    rows={result.rows.map(row => [...row.labels, formatReportCell(row.value),
      ...(comparison ? [formatReportCell(row.comparison_value), formatReportCell(row.delta, "delta"),
        ...(hasPercentChange ? [formatReportCell(row.delta_pct, "percent")] : [])] : []), formatReportCell(row.count),
      ...(canInspect ? [canInspectGroup(widget, row) ? <a href={inspectHref(row)}>Inspect {row.labels.join(" / ")}</a> : "Unavailable"] : [])])} />;
  return <>
    <p className="statistics-note statistics-report-context">
      {compactRange(meta.range_start_utc, meta.range_end_utc, meta.timezone)}
      {!tile && result.total != null && <> · Full-range total: <strong>{formatTileValue(result.total, unit)}</strong></>}
      {comparison && <> · {tile && (tileDelta === "n/a" ? "No baseline " : `${tileDelta}${tileChange === "n/a" ? "" : ` (${tileChange})`} `)}
        vs {comparisonName} · {compactRange(comparison.range_start_utc, comparison.range_end_utc, meta.timezone)}</>}
    </p>
    {!tile && (query.chart === "table" ? table : <ReportChart rows={result.rows} title={title} kind={query.chart}
      baseline={comparison?.label} twoDimensions={dimensions.length === 2} inspect={canInspect ? inspect : undefined} />)}
    <Warnings warnings={warnings} truncated={meta.truncated} count={result.row_count} />
    <ReportDetails>
      <h4>Accounting &amp; cohort</h4>
      <AccountingNote result={result} query={query} />
      {subtitle && <p className="statistics-note">{subtitle}</p>}
      <p className="statistics-note">{result.row_count} result {result.row_count === 1 ? "row" : "rows"} returned.</p>
      {result.comparison_total != null && <p className="statistics-note">Baseline total: {formatTileValue(result.comparison_total, unit)}</p>}
      {query.chart !== "table" && table}
      {hostedWorkspace && <p className="statistics-note">{exportLimitNote}</p>}
      <StructuredDefinition query={query} result={result} />
    </ReportDetails>
  </>;
}

type SavedQuery = Extract<Widget["spec"], { mode: "structured" }>["query"];

function StructuredDefinition({ query, result }: { query: SavedQuery; result?: StructuredResult }) {
  const { meta, comparison } = result ?? {};
  const usesTags = query.group_by?.includes("tag") || query.filters?.some(filter => filter.field === "tag");
  return <SavedDefinition>
    <dl className="statistics-definition">
      <dt>Source / measure</dt><dd>{query.source} / {query.measure}</dd>
      <dt>Grouping</dt><dd>{query.group_by?.join(", ") || "None"}</dd>
      <dt>Saved range</dt><dd>{query.date_range?.preset ?? "all_time"}{query.date_range?.start_date && ` · ${query.date_range.start_date} to ${query.date_range.end_date}`}</dd>
      <dt>Filters</dt><dd>{query.filters?.length ? <ul>{query.filters.map((filter, i) => <li key={i}>{filter.field} {filter.op} {JSON.stringify(filter.values ?? [])}</li>)}</ul> : "None"}</dd>
      {usesTags && <><dt>Tag attribution</dt><dd>{(meta?.tag_attribution ?? query.tag_attribution) === "split_evenly" ? "Split evenly" : "Fan-out (full credit to each tag)"}</dd></>}
      <dt>Saved row limit</dt><dd>{query.limit ?? 200}</dd>
      {meta && <>
        <dt>Effective context</dt><dd>{meta.timezone}; week starts {weekdays[meta.first_day_of_week]}</dd>
        <dt>Resolved range (UTC, end exclusive)</dt><dd>{windowRange(meta.range_start_utc, meta.range_end_utc)}</dd>
      </>}
      {comparison && <><dt>Baseline range (UTC, end exclusive)</dt><dd>{windowRange(comparison.range_start_utc, comparison.range_end_utc)} · {comparison.alignment}</dd></>}
    </dl>
  </SavedDefinition>;
}

function ReportDetails({ children }: { children: ReactNode }) {
  return <details className="statistics-report-details"><summary>Details</summary>
    <div className="statistics-report-evidence">{children}</div>
  </details>;
}

function SavedDefinition({ children }: { children: ReactNode }) {
  return <details className="statistics-saved-definition"><summary>Saved definition</summary>{children}</details>;
}

function compactRange(start: string | null, end: string | null, timezone: string) {
  if (!start || !end) return start || end ? windowRange(start, end) : "All time";
  const parseUtc = (value: string) => Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? value : `${value}Z`);
  const first = parseUtc(start);
  const last = parseUtc(end) - 1; // An exclusive midnight belongs to the next local date.
  if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return windowRange(start, end);
  const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: timezone });
  return date.formatRange(first, last);
}

function windowRange(start: string | null, end: string | null) {
  return start || end ? `${start ?? "Unbounded"} → ${end ?? "Unbounded"}` : "Unbounded";
}

function AccountingNote({ result: { meta }, query }: { result: StructuredResult; query: SavedQuery }) {
  if (!meta.basis) return query.source === "sessions" ? <p className="statistics-note">Legacy-inclusive stored sessions can include both explicit recorded intervals and uncertain legacy rows.</p> : null;
  const unassigned = meta.basis === "unassigned_recorded_sum";
  const basis = unassigned ? "Unassigned recorded time sum (overlaps count in full)"
    : meta.basis === "original" ? "Original plan"
    : meta.basis === "current" ? "Current schedule"
    : meta.basis === "summed_recorded_work" ? "Summed recorded time (overlaps count in full)"
    : query.measure === "elapsed_recorded_time" ? "Elapsed recorded time (clock coverage)"
    : query.measure === "recorded_task_time" ? "Recorded task time (union per task)" : "Recorded work union";
  return <div className="statistics-note">
    <p>{basis}. Values in hours. {meta.cohort}</p>
    {meta.totals_overlap && !!query.group_by?.length && <p>{unassigned ? "Non-additive fan-out tag totals may overlap; the full-range scalar counts each matching record once." : "Non-additive grouped/day/plan totals may overlap; the full-range scalar is independent. Plan fills have no additive scalar."}</p>}
    {meta.physical_cohort_seconds != null && <p>Attributed {meta.attributed_total_seconds} seconds; {unassigned ? "matching record durations" : "physical cohort"} {meta.physical_cohort_seconds} seconds; {meta.cohort_count} records. {unassigned ? "Unassigned sums are not elapsed clock coverage or task credit." : "Taskless/unassigned work is not task credit."}</p>}
  </div>;
}

function Warnings({ warnings, truncated, count }: { warnings?: string[]; truncated: boolean; count: number }) {
  const notes = [...(warnings ?? []), ...(truncated ? [`Showing the first ${count} rows.`] : [])];
  return notes.length > 0 && <ul className="statistics-warning">{notes.map((warning, index) => <li key={index}>{warning}</li>)}</ul>;
}

function SqlReport({ widget, result, title }: { widget: Widget; result: SqlResult; title: string }) {
  if (widget.spec?.mode !== "sql") return null;
  const { label_column, value_column, chart, sql } = widget.spec.sql;
  const label = result.columns.indexOf(label_column ?? "");
  const value = result.columns.indexOf(value_column ?? "");
  const hasChart = chart !== "table" && label >= 0 && value >= 0;
  const table = <ReportData title={title} headings={result.columns}
    rows={result.rows.map(row => row.map(cell => cell == null ? "" : String(cell)))} />;
  return <>
    <p className="statistics-note">SQL · Read-only</p>
    {hasChart && <ReportChart title={title} kind={chart} rows={result.rows.map(row => ({
      keys: [String(row[label])], labels: [String(row[label] ?? "")], value: Number(row[value]) || 0,
    }))} />}
    <Warnings warnings={result.warnings} truncated={result.truncated} count={result.row_count} />
    {!hasChart && table}
    <ReportDetails>
      <p className="statistics-note">{result.row_count} result {result.row_count === 1 ? "row" : "rows"} returned.</p>
      {hasChart && table}
      <SavedDefinition><pre className="statistics-sql-definition">{sql}</pre></SavedDefinition>
    </ReportDetails>
  </>;
}

function ReportData({ title, headings, rows, numericStart, hasInspection }: {
  title: string; headings: string[]; rows: ReactNode[][]; numericStart?: number; hasInspection?: boolean;
}) {
  const alignment = (i: number) => numericStart !== undefined && i >= numericStart && !(hasInspection && i === headings.length - 1)
    ? "statistics-number" : undefined;
  return rows.length ? <div className="statistics-table" tabIndex={0} role="region" aria-label={`${title} values`}>
    <table aria-label={`${title} data`}><thead><tr>{headings.map((label, i) => <th key={i} scope="col" className={alignment(i)}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j} className={alignment(j)}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div> : <p>No data</p>;
}
