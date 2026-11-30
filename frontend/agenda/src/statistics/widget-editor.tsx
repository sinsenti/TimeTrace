import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { legacyUiEnabled, previewRoutes } from "../preview-routes";
import { useRead } from "../use-read";
import { runReport, type WidgetResult, type Widget, type getContext } from "./data";
import { readCapabilities, readSqlSchema, type Capabilities, type ReportInput, type Sql } from "./report-api";
import { ReportDialog } from "./report-dialog";
import { buildQuery, options, performedPreset, Picker, structuredDraft, StructuredFields } from "./structured-builder";

type Props = {
  widget?: Widget; preset?: boolean; context: ReturnType<typeof getContext>; launcher: HTMLElement;
  close: () => void; busy: boolean; blocked: boolean; status: ReactNode;
  save: (input: ReportInput) => void; onDirty: (dirty: boolean) => void;
};
export function WidgetEditor(props: Props) {
  const { read, retry } = useRead(readCapabilities, "");
  const [dirty, setDirty] = useState(false);
  const { widget, onDirty } = props;
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  return <ReportDialog title={widget ? "Edit widget" : "Add widget"} launcher={props.launcher} close={props.close} busy={props.busy} dirty={dirty}>
    {cancel => read.status === "ready" ? <Editor {...props} caps={read.data} cancel={cancel} setDirty={setDirty} /> : <>
      <div className="statistics-editor-body">
        {read.status === "loading" && <p role="status">Loading widget capabilities…</p>}
        {read.status === "failed" && <p role="alert">Could not load widget capabilities. <button onClick={retry}>Retry capabilities</button></p>}
      </div>
      <div className="report-actions statistics-editor-footer"><button onClick={cancel}>Cancel</button></div>
    </>}
  </ReportDialog>;
}

const emptySql: Sql = { sql: "", chart: "table", limit: 200 };
function Editor({ widget, preset, context, caps, cancel, busy, blocked, status, save, setDirty }: Props & {
  caps: Capabilities; cancel: () => void; setDirty: (dirty: boolean) => void;
}) {
  const spec = widget?.spec ?? (preset ? performedPreset.spec : undefined);
  const [form, setForm] = useState(() => ({
    title: widget?.title ?? (preset ? performedPreset.title : ""),
    width: widget?.width ?? (preset ? performedPreset.width : "half") as ReportInput["width"],
    mode: spec?.mode ?? "structured" as ReportInput["spec"]["mode"],
    structured: structuredDraft(caps, spec?.mode === "structured" ? spec.query : undefined),
    sql: spec?.mode === "sql" ? spec.sql : emptySql,
    sqlLimit: String(spec?.mode === "sql" ? spec.sql.limit : 200),
  }));
  const initial = useRef(JSON.stringify(form));
  const [error, setError] = useState("");
  const [request, setRequest] = useState<{ identity: string; sequence: number; spec: ReportInput["spec"]; context: Props["context"] }>();
  const [sqlColumns, setSqlColumns] = useState<{ identity: string; columns: string[] }>();
  const sqlInput = useRef<HTMLTextAreaElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const unreadable = !!widget && !widget.spec;
  const sqlOff = form.mode === "sql" && !caps.sql_enabled;
  const locked = unreadable || sqlOff;
  const identity = form.mode === "sql" ? JSON.stringify([form.sql.sql, form.sqlLimit, form.sql.chart]) : JSON.stringify([context, form.structured]);
  const preview = request?.identity === identity ? request : undefined;
  useEffect(() => { if (!locked) titleInput.current?.focus(); }, [locked]);
  function patch(fields: Partial<typeof form>) {
    const next = { ...form, ...fields };
    setForm(next);
    setDirty(JSON.stringify(next) !== initial.current);
    setError("");
    if (fields.structured || fields.mode || fields.sqlLimit !== undefined || (fields.sql &&
      (fields.sql.sql !== form.sql.sql || fields.sql.chart !== form.sql.chart))) {
      setRequest(undefined);
      setSqlColumns(undefined);
    }
  }
  function definition(): ReportInput["spec"] {
    if (form.mode === "structured") return { mode: "structured", query: buildQuery(form.structured, caps) };
    if (!form.sql.sql.trim()) throw new Error("Write a SELECT query first.");
    const limit = form.sqlLimit.trim() === "" ? 200 : Number(form.sqlLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 10000) throw new Error("SQL row limit must be a whole number from 1 to 10000; server limits still apply.");
    const sql = { ...form.sql, limit };
    if (sql.chart === "table") { delete sql.label_column; delete sql.value_column; }
    return { mode: "sql", sql };
  }
  function run() {
    if (busy || locked) return;
    try { setRequest({ identity, sequence: ++sequence.current, spec: definition(), context }); setError(""); }
    catch (error) { setRequest(undefined); setError(String((error as Error).message)); }
  }
  function submit() {
    if (busy || blocked || locked) return;
    try {
      const title = form.title.trim() || (form.mode === "sql" ? "SQL Widget" : "Custom Widget");
      setError("");
      save({ title, width: form.width, spec: definition() });
    } catch (error) { setError(String((error as Error).message)); }
  }
  const sqlChoices = [{ value: "", label: "None" }, ...(sqlColumns?.identity === identity ? sqlColumns.columns : []).map(column => ({ value: column, label: column }))];
  return <form noValidate onSubmit={event => { event.preventDefault(); submit(); }} onKeyDown={event => {
    if (event.key !== "Enter") return;
    if (!event.ctrlKey) {
      // A filter/title input is not a save intent. Buttons still support native Enter,
      // and the SQL textarea retains ordinary multiline editing.
      if (event.target instanceof HTMLInputElement && event.target.type !== "checkbox") event.preventDefault();
      return;
    }
    event.preventDefault();
    if (!event.repeat) {
      if (event.target === sqlInput.current) run(); else submit();
    }
  }}>
    <div className="statistics-editor-body">
      {unreadable && <p role="alert">This widget’s saved definition could not be read. It has not been changed.</p>}
      {sqlOff && <p role="alert">This saved SQL widget is retained, but SQL widgets are disabled on this daemon.</p>}
      <fieldset disabled={busy || locked}>
        <legend>Widget definition</legend>
        <div className="report-fields">
          <label>Title<input ref={titleInput} value={form.title} maxLength={200} onChange={event => patch({ title: event.target.value })} /></label>
          <Picker label="Card width" value={form.width} choices={options({ half: "Half", full: "Full" })} change={width => patch({ width })} />
        </div>
        {!locked && caps.sql_enabled && <div className="report-actions" aria-label="Definition mode" role="group">
          <button type="button" aria-pressed={form.mode === "structured"} onClick={() => patch({ mode: "structured" })}>Builder</button>
          <button type="button" aria-pressed={form.mode === "sql"} onClick={() => patch({ mode: "sql" })}>SQL</button>
        </div>}
        {!locked && form.mode === "structured" && <>
          <StructuredFields draft={form.structured} change={structured => patch({ structured })} caps={caps} />
          <p>Requested timezone: {context.timezone}. Week starts {context.first_day_of_week === 0 ? "Sunday" : "Monday"}. Buckets use local session start dates; preview shows effective context.</p>
          <button type="button" onClick={run}>Run query preview</button>
        </>}
        {!locked && form.mode === "sql" && <>
          <label>SQL query<textarea ref={sqlInput} rows={7} spellCheck={false} value={form.sql.sql}
            onChange={event => patch({ sql: { ...form.sql, sql: event.target.value } })} /></label>
          <p>Read-only, single SELECT statement; no parameters. SQL owns date filters and bucketing; stored timestamps are UTC. Enter inserts a newline; Ctrl+Enter here runs preview, not Save. Server row, length and time limits still apply.</p>
          <div className="report-fields">
            <label>SQL row limit<input inputMode="numeric" value={form.sqlLimit} onChange={event => patch({ sqlLimit: event.target.value })} /></label>
            <Picker label="SQL chart" value={form.sql.chart} choices={options({ table: "Table", bar: "Bar", line: "Line", doughnut: "Doughnut" })}
              change={chart => patch({ sql: { ...form.sql, chart } })} />
            {form.sql.chart !== "table" && (sqlChoices.length > 1 || form.sql.label_column || form.sql.value_column) && <>
              <Picker label="Label column" value={form.sql.label_column ?? ""} choices={sqlChoices} change={value => patch({ sql: { ...form.sql, label_column: value || null } })} />
              <Picker label="Value column" value={form.sql.value_column ?? ""} choices={sqlChoices} change={value => patch({ sql: { ...form.sql, value_column: value || null } })} />
            </>}
          </div>
          <button type="button" onClick={run}>Run SQL preview</button>
          <SqlSchema />
          {legacyUiEnabled() && <p><a href={previewRoutes.preferences.current} target="_blank" rel="noopener">Current Settings (new tab)</a></p>}
        </>}
        {preview && <WidgetPreview key={preview.sequence} request={preview} onColumns={columns => setSqlColumns({ identity: preview.identity, columns })} />}
        {error && <p role="alert">{error}</p>}
      </fieldset>
      {status}
    </div>
    <div className="report-actions statistics-editor-footer">
      <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
      <button type="submit" className="statistics-primary" disabled={busy || blocked || locked}>{widget ? "Save widget" : "Add widget"}</button>
    </div>
  </form>;
}

function SqlSchema() {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}><summary>Schema reference</summary>{open && <SchemaRows />}</details>;
}
function SchemaRows() {
  const { read, retry } = useRead(readSqlSchema, "");
  if (read.status === "loading") return <p role="status">Loading schema reference…</p>;
  if (read.status === "failed") return <p role="alert">Could not load schema reference. <button type="button" onClick={retry}>Retry schema</button></p>;
  return <ul>{read.data.tables.map(table => <li key={table.name}>{table.name} ({table.columns.map(column => column.name).join(", ")})</li>)}</ul>;
}

function WidgetPreview({ request, onColumns }: { request: { spec: ReportInput["spec"]; context: Props["context"] }; onColumns: (columns: string[]) => void }) {
  const onReady = useRef(onColumns);
  const [state, setState] = useState<WidgetResult | string>();
  useEffect(() => {
    const abort = new AbortController();
    void runReport(request.spec, request.context, abort.signal).then(result => {
      if (abort.signal.aborted) return;
      if (result.mode === "sql") onReady.current(result.data.columns);
      setState(result);
    }, error => { if (!abort.signal.aborted) setState(error instanceof Error ? error.message : "Could not load preview."); });
    return () => abort.abort();
  }, [request]);
  if (typeof state === "string") return <p role="alert">Preview unavailable: {state} Your inputs are retained; run preview again to retry.</p>;
  if (!state) return <p role="status">Loading preview…</p>;
  let headings: string[], rows: unknown[][], warnings: string[], summary: ReactNode;
  if (state.mode === "sql") {
    const { data } = state;
    headings = data.columns; rows = data.rows;
    warnings = [...data.warnings, ...(data.truncated ? ["The server truncated this result at the row limit."] : [])];
    summary = `${data.row_count} row(s) in ${data.elapsed_ms}ms`;
  } else {
    const { data } = state;
    const { meta, comparison } = data;
    headings = [...data.columns.map(column => column.label), ...(comparison ? [comparison.label, "Change"] : [])];
    rows = data.rows.map(row => [...row.labels, row.value, ...(comparison ? [row.comparison_value, row.delta] : [])]);
    warnings = [...meta.warnings, ...(meta.truncated ? ["Results truncated at the row limit."] : []), ...(meta.totals_overlap ? ["Grouped totals overlap; the full-range scalar is independent."] : [])];
    summary = <>{data.row_count} rows · {meta.timezone} · week starts {meta.first_day_of_week} · {meta.range_start_utc || "all time"} → {meta.range_end_utc || "unbounded"}
      {meta.basis && <> · {meta.basis}: {meta.cohort}</>}
      {meta.physical_cohort_seconds != null && <> · Attributed {meta.attributed_total_seconds} seconds; {meta.basis === "unassigned_recorded_sum" ? "matching record durations" : "physical cohort"} {meta.physical_cohort_seconds} seconds ({meta.cohort_count} records).</>}
      {data.total != null && <> · Full-range total {data.total}</>}{data.comparison_total != null && <> · Baseline total {data.comparison_total}</>}</>;
  }
  return <section aria-label="Query preview">
    <p role="status">{summary}</p>
    {warnings.map((warning, i) => <p key={i}>{warning}</p>)}
    <div className="statistics-table" tabIndex={0} role="region" aria-label="Preview rows"><table>
      <thead><tr>{headings.map((heading, i) => <th key={i} scope="col">{heading}</th>)}</tr></thead>
      <tbody>{rows.slice(0, 20).map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell == null ? state.mode === "sql" ? "" : "—" : String(cell)}</td>)}</tr>)}</tbody>
    </table></div>
    {rows.length > 20 && <p>Showing the first 20 preview rows.</p>}
  </section>;
}
