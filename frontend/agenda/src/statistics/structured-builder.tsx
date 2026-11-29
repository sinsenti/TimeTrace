import type { ReactNode } from "react";
import type { components } from "../api.generated";
import type { Capabilities, Query, ReportInput } from "./report-api";

type Schemas = components["schemas"];
type Choice = { value: string; label: string; disabled?: boolean };
type Filter = Schemas["QueryFilter"];
type FilterDraft = { field: Filter["field"] | ""; op: Filter["op"]; text: string };
export type StructuredDraft = {
  query: Query; first: Schemas["Dimension"] | ""; second: Schemas["Dimension"] | "";
  limit: string; filters: FilterDraft[]; planIds: string; initialComparison?: Query["comparison"];
};

// The existing Add performed time shortcut, matching core/dashboard_seeds.py.
export const performedPreset: ReportInput = {
  title: "Performed time by day", width: "half", spec: { mode: "structured", query: {
    source: "sessions", measure: "sum_duration", group_by: ["day"], chart: "line", sort: "dimension_asc",
    fill_gaps: true, limit: 200, date_range: { preset: "last_14_days" }, tag_attribution: "fan_out",
    filters: [{ field: "session_time_relative", op: "eq", values: ["past"] }], comparison: { mode: "previous_period" },
  } },
};
const emptyFilter: FilterDraft = { field: "", op: "eq", text: "" };
const calendarGroups = ["day", "week", "month"];
const charts = { tile: "Tile (single number)", bar: "Bar", line: "Line", doughnut: "Doughnut", stacked_bar: "Stacked bar", table: "Table" };
const sorts = { value_desc: "Value: high to low", value_asc: "Value: low to high", dimension_asc: "Dimension: ascending", dimension_desc: "Dimension: descending" };
const ranges = { all_time: "All time", today: "Today", yesterday: "Yesterday", last_7_days: "Last 7 days", last_14_days: "Last 14 days",
  last_30_days: "Last 30 days", this_week: "This week", this_month: "This month", custom: "Custom range" };
const baselines = { none: "None", previous_period: "Previous period", same_period_last_year: "Same period last year", custom: "Custom range" };
const attribution = { fan_out: "Fan-out (full credit to each tag)", split_evenly: "Split evenly" };
const operators = { eq: "=", neq: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=", contains: "contains", in: "in", not_in: "not in", is_null: "is empty", is_not_null: "is not empty" };
export const options = (map: Record<string, string>): Choice[] => Object.entries(map).map(([value, label]) => ({ value, label }));

export function Picker<T extends string>({ label, value, choices, change }: { label: string; value: T; choices: Choice[]; change: (value: T) => void }) {
  return <label>{label}<select value={value} onChange={event => change(event.target.value as T)}>
    {!choices.some(choice => choice.value === value) && <option value={value}>{value || "None"}{value ? " (saved; unavailable)" : ""}</option>}
    {choices.map(choice => <option key={choice.value} value={choice.value} disabled={choice.disabled && choice.value !== value}>{choice.label}</option>)}
  </select></label>;
}

function validDateLabel(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  // Validate the calendar label only; the request context and daemon own local bucketing.
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function dateField(label: string, value: string | null | undefined, change: (value: string) => void): ReactNode {
  return <label>{label}<input type={value && !validDateLabel(value) ? "text" : "date"} value={value || ""} onChange={event => change(event.target.value)} /></label>;
}

export function structuredDraft(capabilities: Capabilities, saved?: Query): StructuredDraft {
  const source = capabilities.sources[0];
  const query = saved ?? { source: source?.source ?? "sessions", measure: source?.measures[0]?.value ?? "sum_duration",
    sort: "value_desc", limit: 200, fill_gaps: false, chart: "bar", tag_attribution: "fan_out", date_range: { preset: "all_time" } };
  return { query, first: query.group_by?.[0] ?? "", second: query.group_by?.[1] ?? "", limit: String(query.limit),
    filters: query.filters?.length ? query.filters.map(({ field, op, values }) => ({ field, op, text: JSON.stringify(values ?? []) })) : [{ ...emptyFilter }],
    planIds: (query.plan_ids ?? []).join(", "), initialComparison: saved?.comparison };
}

function checkDates(start: string | null | undefined, end: string | null | undefined, label: string) {
  if (!validDateLabel(start) || !validDateLabel(end)) throw new Error(`${label} needs valid start and end dates (YYYY-MM-DD).`);
  if (end < start) throw new Error(`${label} end must not be before its start.`);
}

export function buildQuery(draft: StructuredDraft, capabilities: Capabilities): Query {
  const { query, first, second, planIds } = draft;
  const limit = Number(draft.limit);
  const group_by = [first, second].filter((value): value is Schemas["Dimension"] => !!value);
  const source = capabilities.sources.find(item => item.source === query.source);
  const measure = source?.measures.find(item => item.value === query.measure);
  if (!source || !measure) throw new Error("Pick an available source and measure.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 2000) throw new Error("Row limit must be a whole number from 1 to 2000.");
  if (query.date_range?.preset === "custom") checkDates(query.date_range.start_date, query.date_range.end_date, "Custom date range");
  if (query.comparison?.mode === "custom") checkDates(query.comparison.start_date, query.comparison.end_date, "Custom comparison");
  const filters: Filter[] = draft.filters.flatMap(({ field, op, text }) => {
    if (!field) return [];
    let values: unknown;
    try { values = text.trim().startsWith("[") ? JSON.parse(text) : text.split(",").map(part => part.trim()).filter(Boolean); }
    catch { throw new Error("Filter values contain an invalid JSON array."); }
    if (!Array.isArray(values) || values.some(value => !["string", "number", "boolean"].includes(typeof value))) {
      throw new Error("Filter values must be text, numbers or booleans in a JSON array.");
    }
    return [{ field, op, values }];
  });
  return { ...query, limit, group_by, filters,
    comparison: query.comparison?.mode === "none" ? (draft.initialComparison?.mode === "none" ? draft.initialComparison : null) : query.comparison,
    ...(query.source === "recorded_work" ? {
    plan_basis: measure.capabilities?.plan_selection ? query.plan_basis : null,
    plan_ids: measure.capabilities?.plan_selection ? planIds.split(",").map(id => id.trim()).filter(Boolean) : [],
  } : {}) };
}

export function StructuredFields({ draft, change, caps }: { draft: StructuredDraft; change: (draft: StructuredDraft) => void; caps: Capabilities }) {
  const { query, first, second, filters } = draft;
  const source = caps.sources.find(item => item.source === query.source);
  const limits = source?.measures.find(item => item.value === query.measure)?.capabilities;
  const mode = query.comparison?.mode ?? "none";
  const preset = query.date_range?.preset ?? "all_time";
  const recorded = query.source === "recorded_work";
  const dimensions = [{ value: "", label: "None" }, ...source?.dimensions.map(option => ({ ...option,
    disabled: Array.isArray(limits?.dimensions) && !limits.dimensions.includes(option.value),
  })) ?? []];
  const patch = (fields: Partial<Query>) => change({ ...draft, query: { ...query, ...fields } });
  const align = (next: StructuredDraft) => {
    if (next.query.comparison?.mode && next.query.comparison.mode !== "none" && calendarGroups.includes(next.first) && !next.second) {
      next.query = { ...next.query, sort: "dimension_asc", fill_gaps: true };
    }
    change(next);
  };
  const updateFilter = (index: number, value: Partial<FilterDraft>) => change({ ...draft, filters: filters.map((filter, i) => i === index ? { ...filter, ...value } : filter) });
  const range = (value: Partial<Schemas["DateRange"]>) => ({ preset, ...query.date_range, ...value });
  const comparison = (value: Partial<Schemas["ComparisonSpec"]>) => ({ mode, ...query.comparison, ...value });
  return <>
    <fieldset><legend>Query</legend><div className="report-fields">
      <Picker label="Source" value={query.source} choices={caps.sources.map(item => ({ value: item.source, label: item.source.replaceAll("_", " ") }))} change={value => {
        const next = caps.sources.find(item => item.source === value);
        patch({ source: value, measure: next?.measures.some(item => item.value === query.measure) ? query.measure : next?.measures[0]?.value ?? query.measure });
      }} />
      <Picker label="Measure" value={query.measure} choices={source?.measures ?? []} change={measure => patch({ measure })} />
      <Picker label="Group by" value={first} choices={dimensions} change={value => align({ ...draft, first: value })} />
      <Picker label="Then by (optional)" value={second} choices={dimensions} change={value => align({ ...draft, second: value })} />
      <Picker label="Chart" value={query.chart} choices={options(charts)} change={chart => patch({ chart })} />
      <Picker label="Sort" value={query.sort} choices={options(sorts)} change={sort => patch({ sort })} />
      <label>Row limit<input inputMode="numeric" value={draft.limit} onChange={event => change({ ...draft, limit: event.target.value })} /></label>
      <label className="report-check"><input type="checkbox" checked={query.fill_gaps} onChange={event => patch({ fill_gaps: event.target.checked })} /> Fill empty buckets</label>
    </div></fieldset>
    <fieldset><legend>Range &amp; comparison · this widget only</legend><div className="report-fields">
      <Picker label="Date range" value={preset} choices={options(ranges)} change={value => align({ ...draft, query: { ...query, date_range: range({ preset: value }) } })} />
      <Picker label="Compare against" value={mode} choices={options(baselines).map(option => ({ ...option, disabled: recorded && option.value !== "none" }))}
        change={value => align({ ...draft, query: { ...query, comparison: comparison({ mode: value }) } })} />
      {preset === "custom" && <>
        {dateField("Range start (local date)", query.date_range?.start_date, value => patch({ date_range: range({ start_date: value }) }))}
        {dateField("Range end (inclusive)", query.date_range?.end_date, value => patch({ date_range: range({ end_date: value }) }))}
      </>}
      {mode === "custom" && <>
        {dateField("Baseline start (local date)", query.comparison?.start_date, value => patch({ comparison: comparison({ start_date: value }) }))}
        {dateField("Baseline end (inclusive)", query.comparison?.end_date, value => patch({ comparison: comparison({ end_date: value }) }))}
      </>}
      {Boolean(limits?.plan_selection) && <>
        <Picker label="Plan comparison basis" value={query.plan_basis ?? ""} choices={options({ "": "Select a basis", original: "Original plan", current: "Current schedule" })} change={value => patch({ plan_basis: value })} />
        <label>Matching plan IDs (comma-separated)<input value={draft.planIds} onChange={event => change({ ...draft, planIds: event.target.value })} /></label>
      </>}
    </div>
    {recorded && <p>Closed explicit recorded work only. Use a bounded local record-start range (up to 400 days); whole intervals, no clipping, no gap filling or period baselines. Group totals may overlap. Remaining and unscheduled balances keep their separate legacy basis.</p>}
    {Boolean(limits?.plan_selection) && <p>Plan fill needs explicit IDs. Inside/outside aggregates can use all matching same-task windows. Work need not be associated; overlapping plan fills are non-additive.</p>}
    {limits?.filter_operators != null && <p>Supported filters: {Object.entries(limits.filter_operators).map(([field, ops]) => `${field} (${Array.isArray(ops) ? ops.join("/") : String(ops)})`).join("; ")}. Unassigned accepts has_task=false only.</p>}
    {mode !== "none" && preset === "all_time" && <p>Pick a bounded date range: all time has no comparison period.</p>}
    {mode !== "none" && calendarGroups.includes(first) && <p>{second ? "Calendar comparison requires a single date dimension." : "Calendar comparison requires ascending date sort and filled empty buckets."}</p>}
    </fieldset>
    <fieldset><legend>Attribution</legend>
      <Picker label="Tag attribution" value={query.tag_attribution} choices={options(attribution).map(option => ({ ...option,
        disabled: Array.isArray(limits?.tag_attributions) && !limits.tag_attributions.includes(option.value),
      }))} change={tag_attribution => patch({ tag_attribution })} />
      <p>Fan-out totals overlap. Split evenly shares each session's duration between tags, or for recorded unions shares elapsed segments among active tags before filtering, without renormalizing.</p>
    </fieldset>
    <fieldset><legend>Filters · all must match</legend>
      {filters.map((filter, index) => <div className="report-fields" key={index}>
        <Picker label={`Field ${index + 1}`} value={filter.field} choices={[{ value: "", label: "No filter" }, ...source?.filter_fields ?? []]} change={field => updateFilter(index, { field })} />
        <Picker label={`Operator ${index + 1}`} value={filter.op} choices={options(operators)} change={op => updateFilter(index, { op })} />
        <label>Values {index + 1}<input value={filter.text} onChange={event => updateFilter(index, { text: event.target.value })} /></label>
        <button type="button" aria-label={`Remove filter ${index + 1}`} onClick={() => change({ ...draft, filters: filters.length === 1 ? [{ ...emptyFilter }] : filters.filter((_, i) => i !== index) })}>Remove filter</button>
      </div>)}
      <button type="button" disabled={filters.length >= 20} onClick={() => change({ ...draft, filters: [...filters, { ...emptyFilter }] })}>Add filter</button>
      <p>Up to 20 filters. Use comma-separated text or a JSON array for exact strings, numbers and booleans. Quote IDs in arrays. Empty checks need no values. Session time accepts past, future or ongoing with = or in.</p>
    </fieldset>
  </>;
}
