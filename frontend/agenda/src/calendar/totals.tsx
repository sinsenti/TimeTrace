import { useEffect, useState } from "react";
import { hostedNativePlanning } from "../hosted-workspace";
import { readSessionRows } from "../legacy-session-rows";
import { client } from "../reads";
import { dayWindow } from "../local-day";
import { useRead } from "../use-read";
import { calendarTags, viewLabels, type CalendarContext, type CalendarFilter } from "./context";
import { type CalendarTitles } from "./data";

async function readTotals(key: string, signal: AbortSignal) {
  const [first, next] = JSON.parse(key) as [string, string];
  const start = dayWindow(first).start, end = dayWindow(next).start;
  const rows = hostedNativePlanning
    ? await readHostedCompatibilityRows(signal, start, end)
    : await readSessionRows(signal, { start, end });
  let total = 0;
  const tags = new Map<string, number>();
  const tasks = new Map<string, number>();
  const sum = (group: Map<string, number>, key: string, seconds: number) => group.set(key, (group.get(key) ?? 0) + seconds);
  for (const row of rows) {
    const seconds = row.duration_seconds || 0;
    total += seconds;
    sum(tasks, row.task_id || "__none__", seconds);
    for (const tag of calendarTags(row.tags || "")) sum(tags, tag, seconds);
  }
  return { total, tags, tasks };
}
async function readHostedCompatibilityRows(signal: AbortSignal, start: string, end: string) {
  const { data, response } = await client.GET("/calendar/compatibility-rows", {
    signal, cache: "no-store", params: { query: { start, end } },
  });
  if (!response.ok || !Array.isArray(data)) throw Error("Calendar compatibility read unavailable.");
  return data;
}

const hours = (seconds: number) => `${(seconds / 3600).toFixed(1)}h`;
const accounting = "Current Calendar accounting · full durations of compatibility rows that start in this range, including uncertain legacy rows and projected occurrences returned by this read. Not performed-work-only. The schedule filter does not change totals. Typed schedules and unsaved live time are not added to this total.";

export function CalendarTotals({ readKey, context, titles, change, visible, visibilityChanged }: {
  visibilityChanged: (visible: boolean) => void;
  visible: boolean; readKey: string; context: CalendarContext; titles: CalendarTitles; change: (filter: CalendarFilter | null) => void;
}) {
  const { read, retry } = useRead(readTotals, readKey);
  const [open, setOpen] = useState(visible);
  useEffect(() => setOpen(visible), [visible]);
  const label = `${viewLabels[context.view]} total`;
  if (read.status === "loading") return <p role="status">Loading {label.toLowerCase()}…</p>;
  if (read.status === "failed") return <p role="alert">{label} unavailable. <button type="button" onClick={retry}>Retry totals</button></p>;
  const { total, tags, tasks } = read.data;
  const breakdown = (type: CalendarFilter["type"], group: Map<string, number>) => <ul className="calendar-breakdown">{
    [...group.entries()].sort((a, b) => b[1] - a[1]).map(([value, seconds]) => {
      const active = context.filter?.type === type && value === context.filter.value;
      const name = type === "tag" ? value : value === "__none__" ? "Direct Session Log"
        : titles?.[value] ?? `Task unavailable · ${value.slice(-8)}`;
      return <li key={value}><button type="button" aria-pressed={active} onClick={() => change(active ? null : { type, value })}>
        <span className="calendar-breakdown-name">{name}</span>{" "}
        <span className="calendar-breakdown-value"><strong>{hours(seconds)}</strong>{type === "tag" &&
          <span className="calendar-breakdown-percent"> ({(total > 0 ? 100 * seconds / total : 0).toFixed(1)}%)</span>}</span>
      </button></li>;
    })
  }</ul>;
  return <details id="calendar-totals" className="calendar-totals" open={open} onToggle={event => {
    if (event.target !== event.currentTarget) return;
    const next = event.currentTarget.open;
    if (next === open) return;
    setOpen(next);
    visibilityChanged(next);
    const current = getUserSettings();
    try {
      saveUserSettings({ ...current, totalsVisible: next, hideRightSidebar: "auto", lastHideRightSidebar: !next });
    } catch { /* Visibility still changes for this tab. */ }
  }}>
    <summary><span className="calendar-totals-label">{label}<span className="calendar-totals-colon">:</span></span>{" "}
      <strong>{hours(total)}</strong></summary>
    <p className="calendar-totals-full-note">{accounting}</p>
    <p className="calendar-totals-scope">Includes more than recorded work. Schedule filters do not change totals.</p>
    <div className="calendar-totals-columns">
      <section aria-label="Tag breakdown"><h3>By tag</h3>{tags.size ? <>{breakdown("tag", tags)}
        <p>Multi-tag rows count in full under each tag; totals overlap.</p></> : <p>No activities in this range.</p>}</section>
      <section aria-label="Task breakdown"><h3>By task</h3>{tasks.size ? breakdown("task", tasks) : <p>No tracked tasks in this range.</p>}</section>
    </div>
    <details className="calendar-totals-method"><summary>How totals are counted</summary><p>{accounting}</p></details>
  </details>;
}
