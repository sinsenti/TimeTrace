import { aiData } from "./api";
import { client } from "../reads";
import { useRead } from "../use-read";

type Stat = { rows?: { keys?: string[]; labels?: string[]; value?: number }[]; total?: number; meta?: { totals_overlap?: boolean } };
type Report = Record<string, Stat | undefined>;
const weekly = (_: string, signal: AbortSignal) => {
  const day = getUserSettings().firstDayOfWeek;
  return aiData(client.GET("/api/ai/insights/weekly-review/current", { signal, cache: "no-store",
    params: { query: { firstDayOfWeek: Number.isInteger(day) && day >= 0 && day <= 6 ? day : 1 } } })).then(data => data as Report);
};
const summaries = [["logged_total", "Logged time", "h"], ["scheduled_total", "Future scheduled time", "h"],
  ["average_session_length", "Average session length", "min"], ["session_count", "Logged sessions", ""]] as const;
const breakdowns = [["logged_by_day", "Logged time by day", "h"], ["scheduled_by_day", "Future scheduled time by day", "h"],
  ["logged_by_tag", "Top tags", "h"], ["logged_by_task", "Top tasks", "h"], ["tasks_created_by_status", "Tasks created by status", ""]] as const;
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function AssistantInsights() {
  const { read, retry } = useRead(weekly, "week");
  return <section aria-label="Assistant insights">
    <h3>Current week</h3>
    <p className="muted">This report uses local data without calling an AI provider.</p>
    <button onClick={retry}>Refresh insights</button>
    {read.status === "loading" ? <p role="status">Loading weekly insights…</p> : read.status === "failed" ?
      <p role="alert">Could not load weekly insights.</p> : <>
      <dl className="assistant-summary">{summaries.map(([key, label, unit]) => {
        const value = read.data[key]?.total ?? read.data[key]?.rows?.[0]?.value;
        return <div key={key}><dt>{label}</dt><dd>{typeof value === "number" ? `${number.format(value)} ${unit}`.trim() : "—"}</dd></div>;
      })}</dl>
      {breakdowns.map(([key, label, unit]) => <details key={key}><summary>{label}</summary>
        {read.data[key]?.meta?.totals_overlap && <p>Tag totals can overlap.</p>}
        <ul>{(read.data[key]?.rows ?? []).slice(0, 8).map((row, i) => <li key={i}>
          {(row.labels?.length ? row.labels : (row.keys ?? [])).map(item => item === "__none__" ? "Unassigned" : item).join(" · ") || "Unlabeled"}:
          {typeof row.value === "number" ? ` ${number.format(row.value)} ${unit}` : " —"}</li>)}</ul>
        {!read.data[key]?.rows?.length && <p>No rows this week.</p>}
      </details>)}
    </>}
  </section>;
}
