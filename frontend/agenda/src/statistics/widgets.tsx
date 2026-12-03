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

// Presentation roles from the current canvas, not saved widget properties.
const seededTiles: Record<string, { label: string; tone: string }> = {
  total_time: { label: "Stored", tone: "recorded" },
  total_sessions: { label: "Sessions", tone: "sessions" },
  total_tasks: { label: "Tasks", tone: "tasks" },
  estimation_score: { label: "Accuracy", tone: "estimate" },
  est_total_hours: { label: "Estimate", tone: "estimate" },
};

export function DashboardWidgets({ widgets, context, controls, inspection, day }: { widgets: Widget[]; context: ReturnType<typeof getContext>;
  controls: (widget: Widget, index: number, count: number) => ReactNode;
  inspection?: { widget: string | null; target: string | null }; day: string | null;
}) {
  const [siblings, setSiblings] = useState<Record<string, number | null>>({});
  const onSibling = useCallback((key: string, total: number | null) => {
    setSiblings(old => old[key] === total ? old : { ...old, [key]: total });
  }, []);
  const tracked = widgets.some(widget => widget.seed_key === "total_time") ? siblings.total_time : undefined;
  const estimated = widgets.some(widget => widget.seed_key === "est_total_hours") ? siblings.est_total_hours : undefined;
  const subtitle = tracked != null || estimated != null ? `Stored sessions: ${formatTileValue(tracked, "hours")} / Est: ${formatTileValue(estimated, "hours")}` : null;
  const missing = inspection && (!inspection.target || !widgets.some(widget => widget.id === inspection.widget));
  return <>
    {missing && <p role="status">The exact report widget or group is no longer available for inspection.</p>}
    {!widgets.length && <p>This dashboard has no saved widgets.</p>}
    <div className="statistics-grid" aria-label="Dashboard widgets">
    {widgets.map((widget, index) => <WidgetCard key={widget.id} widget={widget} context={context} day={day}
      target={inspection?.widget === widget.id ? inspection.target : null}
      controls={controls(widget, index, widgets.length)} onSibling={onSibling} subtitle={widget.seed_key === "estimation_score" ? subtitle : null} />)}
    </div>
  </>;
}

function WidgetCard({ widget, context, onSibling, subtitle, controls, target, day }: {
  widget: Widget; context: ReturnType<typeof getContext>; onSibling: (key: string, total: number | null) => void; subtitle: string | null; controls: ReactNode;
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
  const { read, retry } = useRead(load, JSON.stringify(spec ?? null));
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
  const tileRole = (widget.seed_key && seededTiles[widget.seed_key]) || { label: tileUnit ?? "Value", tone: "estimate" };
  const heading = <h3 id={`report_${widget.id}`}>{title}</h3>;
  return <article ref={article} id={`widget_${widget.id}`} tabIndex={-1} aria-labelledby={`report_${widget.id}`}
    aria-busy={read.status === "loading"} className={`statistics-widget statistics-span-${span}`}>
    <div className={`statistics-widget-header${tile ? " statistics-tile-header" : ""}`}>
      {!tile && heading}
      {controls}
    </div>
    {tile && <div className="statistics-tile" data-tone={tileRole.tone}>
      <span className="statistics-tile-label" aria-hidden="true">{tileRole.label}</span>
      <div>{heading}{tileResult && <p className="statistics-value">{formatTileValue(tileResult.total, tileUnit)}</p>}</div>
    </div>}
    {read.status === "loading" && <p role="status">Loading report…</p>}
    {hostedWorkspace && spec?.mode === "structured" && <CompleteExport widget={widget} context={context} />}
    {error && <div><p role="alert">{error}</p><button aria-label={`Retry ${title}`} onClick={() => { article.current?.focus(); retry(); }}>Retry</button></div>}
    {result?.mode === "structured" && <StructuredReport widget={widget} result={result.data} subtitle={subtitle} title={title} day={day} />}
    {result?.mode === "sql" && <SqlReport widget={widget} result={result.data} title={title} />}
    {target && read.status !== "loading" && <ReportInspection widget={widget} rows={result?.mode === "structured" ? result.data.rows : undefined}
      timezone={result?.mode === "structured" ? result.data.meta.timezone : context.timezone ?? "UTC"} {...{ target, day }} />}
  </article>;
}

function CompleteExport({ widget, context }: { widget: Widget; context: ReturnType<typeof getContext> }) {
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
  return <div><button type="button" disabled={busy} aria-label={`Export complete ${widgetTitle(widget)}`} onClick={() => void download()}>
    {busy ? "Preparing complete export…" : "Export complete JSON"}
  </button><p className="statistics-note">Complete current and baseline results; up to 2000 rows per period. Oversized exports are refused, not clipped.</p>
    {error && <p role="alert">{error}</p>}</div>;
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
  return <>
    {!tile && <>
      {query.chart !== "table" && <ReportChart rows={result.rows} title={title} kind={query.chart}
        baseline={comparison?.label} twoDimensions={dimensions.length === 2} inspect={canInspect ? inspect : undefined} />}
      {result.total != null && <p className="statistics-note">Full-range total: <strong>{formatTileValue(result.total, unit)}</strong></p>}
    </>}
    {subtitle && <p className="statistics-note">{subtitle}</p>}
    {comparison && <div className="statistics-comparison">
      <strong>{comparison.label}</strong>
      {result.comparison_total != null && <p>Baseline total: {formatTileValue(result.comparison_total, unit)}</p>}
      {tile && <p>{tileDelta === "n/a" ? `No baseline for ${comparison.label}` :
        `${tileDelta}${tileChange === "n/a" ? "" : ` (${tileChange})`} vs ${comparison.label}`}</p>}
      {comparison.dropped_keys > 0 && <p>{comparison.dropped_keys} baseline-only groups are not plotted.</p>}
    </div>}
    {meta.totals_overlap && <p className="statistics-warning">Totals overlap. The full-range scalar is independent of overlapping groups.</p>}
    <AccountingNote result={result} query={query} />
    <Warnings warnings={meta.warnings} truncated={meta.truncated} count={result.row_count} />
    {!tile && <ReportData title={title} headings={[...dimensions.map(column => column.label), result.columns.at(-1)?.label ?? "Value",
      ...(comparison ? [comparison.label, "Change", ...(hasPercentChange ? ["Change %"] : [])] : []),
      ...(canInspect ? ["Inspect"] : [])]} expanded={query.chart === "table"} numericStart={dimensions.length} hasInspection={canInspect}
      rows={result.rows.map(row => [...row.labels, formatReportCell(row.value),
        ...(comparison ? [formatReportCell(row.comparison_value), formatReportCell(row.delta, "delta"),
          ...(hasPercentChange ? [formatReportCell(row.delta_pct, "percent")] : [])] : []),
        ...(canInspect ? [canInspectGroup(widget, row) ? <a href={inspectHref(row)}>Inspect {row.labels.join(" / ")}</a> : "Unavailable"] : [])])} />}
    <details>
      <summary>Saved query and context</summary>
      <dl className="statistics-definition">
        <dt>Source / measure</dt><dd>{query.source} / {query.measure}</dd>
        <dt>Grouping</dt><dd>{query.group_by?.join(", ") || "None"}</dd>
        <dt>Saved range</dt><dd>{query.date_range?.preset ?? "all_time"}{query.date_range?.start_date && ` · ${query.date_range.start_date} to ${query.date_range.end_date}`}</dd>
        <dt>Filters</dt><dd>{query.filters?.length ? <ul>{query.filters.map((filter, i) => <li key={i}>{filter.field} {filter.op} {JSON.stringify(filter.values ?? [])}</li>)}</ul> : "None"}</dd>
        <dt>Tag attribution</dt><dd>{meta.tag_attribution === "split_evenly" ? "Split evenly" : "Fan-out (full credit to each tag)"}</dd>
        <dt>Effective context</dt><dd>{meta.timezone}; week starts {weekdays[meta.first_day_of_week]}</dd>
        <dt>Resolved range (UTC, end exclusive)</dt><dd>{windowRange(meta.range_start_utc, meta.range_end_utc)}</dd>
        {comparison && <><dt>Baseline range (UTC, end exclusive)</dt><dd>{windowRange(comparison.range_start_utc, comparison.range_end_utc)} · {comparison.alignment}</dd></>}
      </dl>
    </details>
  </>;
}

function windowRange(start: string | null, end: string | null) {
  return start || end ? `${start ?? "Unbounded"} → ${end ?? "Unbounded"}` : "Unbounded";
}

function AccountingNote({ result: { meta }, query }: { result: StructuredResult; query: Extract<Widget["spec"], { mode: "structured" }>["query"] }) {
  if (!meta.basis) return query.source === "sessions" ? <p className="statistics-note">Legacy-inclusive stored sessions: explicit recorded intervals and uncertain legacy rows, potentially including future legacy rows if in scope. This is not a performed-work-only cohort.</p> : null;
  const unassigned = meta.basis === "unassigned_recorded_sum";
  const basis = unassigned ? "Unassigned recorded time sum (overlaps count in full)"
    : meta.basis === "original" ? "Original plan"
    : meta.basis === "current" ? "Current schedule"
    : meta.basis === "summed_recorded_work" ? "Summed recorded time (overlaps count in full)"
    : query.measure === "elapsed_recorded_time" ? "Elapsed recorded time (clock coverage)"
    : query.measure === "recorded_task_time" ? "Recorded task time (union per task)" : "Recorded work union";
  return <div className="statistics-note">
    <p>{basis}. Values in hours. {meta.cohort}</p>
    {meta.totals_overlap && <p>{unassigned ? "Non-additive fan-out tag totals may overlap; the full-range scalar counts each matching record once." : "Non-additive grouped/day/plan totals may overlap; the full-range scalar is independent. Plan fills have no additive scalar."}</p>}
    {meta.physical_cohort_seconds != null && <p>Attributed {meta.attributed_total_seconds} seconds; {unassigned ? "matching record durations" : "physical cohort"} {meta.physical_cohort_seconds} seconds; {meta.cohort_count} records. {unassigned ? "Unassigned sums are not elapsed clock coverage or task credit." : "Taskless/unassigned work is not task credit."}</p>}
  </div>;
}

function Warnings({ warnings, truncated, count }: { warnings?: string[]; truncated: boolean; count: number }) {
  const notes = [...(warnings ?? []), ...(truncated ? [`Showing the first ${count} rows.`] : [])];
  return notes.length > 0 && <ul className="statistics-warning">{notes.map((warning, index) => <li key={index}>{warning}</li>)}</ul>;
}

function SqlReport({ widget, result, title }: { widget: Widget; result: SqlResult; title: string }) {
  if (widget.spec?.mode !== "sql") return null;
  const { label_column, value_column, chart } = widget.spec.sql;
  const label = result.columns.indexOf(label_column ?? "");
  const value = result.columns.indexOf(value_column ?? "");
  const hasChart = chart !== "table" && label >= 0 && value >= 0;
  return <>
    <p className="statistics-note">SQL · Read-only</p>
    {hasChart && <ReportChart title={title} kind={chart} rows={result.rows.map(row => ({
      keys: [String(row[label])], labels: [String(row[label] ?? "")], value: Number(row[value]) || 0,
    }))} />}
    <Warnings warnings={result.warnings} truncated={result.truncated} count={result.row_count} />
    <ReportData title={title} headings={result.columns} expanded={!hasChart}
      rows={result.rows.map(row => row.map(cell => cell == null ? "" : String(cell)))} />
  </>;
}

function ReportData({ title, headings, rows, expanded, numericStart, hasInspection }: {
  title: string; headings: string[]; rows: ReactNode[][]; expanded: boolean; numericStart?: number; hasInspection?: boolean;
}) {
  const alignment = (i: number) => numericStart !== undefined && i >= numericStart && !(hasInspection && i === headings.length - 1)
    ? "statistics-number" : undefined;
  const table = rows.length ? <div className="statistics-table" tabIndex={0} role="region" aria-label={`${title} values`}>
    <table aria-label={`${title} data`}><thead><tr>{headings.map((label, i) => <th key={i} scope="col" className={alignment(i)}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j} className={alignment(j)}>{cell}</td>)}</tr>)}</tbody>
    </table>
  </div> : <p>No data</p>;
  return expanded ? table : <details className="statistics-chart-data"><summary>View data ({rows.length} rows)</summary>{table}</details>;
}
