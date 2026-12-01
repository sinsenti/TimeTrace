import { useEffect, useMemo, useRef, type Ref } from "react";
import type { components } from "./api.generated";
import { localDay } from "./local-day";
import { chronologicalAgendaItems } from "./agenda-day-planner";
import "./ledger.css";

export type AgendaItem = components["schemas"]["AgendaRead"]["items"][number];
type HistoryItem = Exclude<AgendaItem, { kind: "scheduled_session" }>;
export type HistoryFilters = { title: string; tag: string; note: string };
type TaskTitles = Record<string, string> | null | undefined;
type HistoryGroup = { day: string; taskId: string | null; kind: HistoryItem["kind"]; rows: HistoryItem[] };

// Current Agenda and the preview share exactly the same matching and grouping rules.
declare global {
  function groupWorkspaceHistory(rows: AgendaItem[]): HistoryGroup[];
  function workspaceHistoryMatches(row: AgendaItem, title: string, filters: HistoryFilters): boolean;
}

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const fullTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const preciseTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset",
});

export function interval(start: string, end: string | null, day?: string) {
  const format = (value: string) => {
    const date = new Date(value);
    if (!day) return preciseTime.format(date);
    return day === localDay(date) ? time.format(date) : fullTime.format(date);
  };
  return `${format(start)} – ${end ? format(end) : "End unknown"}`;
}

export function kindLabel(row: AgendaItem) {
  if ("provider_backed" in row) return `Google Plans · Recurring${row.stale ? " · Stale" : ""}`;
  if (row.kind === "scheduled_session") return row.is_virtual ? "Projected occurrence" : "Scheduled plan";
  return row.kind === "recorded_work" ? "Recorded work" : "Uncertain legacy";
}

export function rowTitle(row: AgendaItem, titles: TaskTitles) {
  if (row.kind === "scheduled_session" && row.title) return row.title;
  return row.task_id ? titles?.[row.task_id] ?? `Task unavailable · ${row.task_id.slice(-8)}` : "Unassigned";
}

export function HistoryFilterFields({ filters, change }: {
  filters: HistoryFilters; change: (filters: HistoryFilters) => void;
}) {
  return <fieldset className="ledger-filters">
    <legend>Filter history &amp; plans</legend>
    <label>History task title<input type="search" value={filters.title} maxLength={200}
      onChange={e => change({ ...filters, title: e.target.value })} /></label>
    <label>Task tag<input id="agenda-task-tag" type="search" maxLength={200} value={filters.tag}
      aria-describedby="agenda-task-tag-help" onChange={e => change({ ...filters, tag: e.target.value })} />
      <small id="agenda-task-tag-help">Matches entry or plan tags here; task tags in priority activities.</small></label>
    <label>Entry or plan note<input type="search" value={filters.note}
      onChange={e => change({ ...filters, note: e.target.value })} /></label>
  </fieldset>;
}

function Group({ group, titles, day, selection, entry }: {
  group: HistoryGroup; titles: TaskTitles; day: string; selection: string | null;
  entry: (item: AgendaItem) => React.ReactNode;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const containsSelection = selection !== null && group.rows.some(row => row.id === selection);
  useEffect(() => {
    if (containsSelection && details.current) details.current.open = true;
  }, [containsSelection]);
  return <li><details className="ledger-group" ref={details}>
    <summary>{group.day} · {group.taskId ? rowTitle(group.rows[0], titles) : "Unassigned"}
      {" · "}{kindLabel(group.rows[0])} · {group.rows.length} {group.rows.length === 1 ? "interval" : "intervals"}
      {group.day < day && <> · <span className="carry-in">Carry-in</span></>}
    </summary>
    <ul>{group.rows.map(row => <li key={row.id}>{entry(row)}</li>)}</ul>
  </details></li>;
}

export function LedgerEntries({ items, titles, day, selection, filters, selectedButton, onSelect, chronological = false }: {
  items: AgendaItem[]; titles: TaskTitles; day: string; selection: string | null; filters: HistoryFilters;
  selectedButton: Ref<HTMLButtonElement>; onSelect: (id: string) => void; chronological?: boolean;
}) {
  const { visible, groups } = useMemo(() => {
    const query = { title: filters.title.trim(), tag: filters.tag.trim(), note: filters.note.trim() };
    const visible = items.filter(row => workspaceHistoryMatches(row,
      row.task_id ? titles?.[row.task_id] || "Task unavailable" : "No task", query));
    return { visible, groups: groupWorkspaceHistory(visible) };
  }, [items, titles, filters]);
  if (!items.length) return <p role="status">No history or plans for this day.</p>;
  if (!visible.length) return <p role="status">No history or plans match these filters.</p>;

  const entryButton = (row: AgendaItem, children: React.ReactNode) =>
    <button type="button" aria-pressed={row.id === selection} aria-controls="entry-details"
      ref={row.id === selection ? selectedButton : undefined} onClick={() => onSelect(row.id)}>{children}</button>;

  const entry = (row: AgendaItem) => entryButton(row, <>
    <span className="agenda-ledger-time">{interval(row.start_time, row.end_time, day)}
      {localDay(new Date(row.start_time)) < day && <> · <span className="carry-in">Carry-in</span></>}
    </span>
    <span className="agenda-ledger-label">
      <span className="kind" data-kind={row.kind} data-projected={row.is_virtual}>{kindLabel(row)}</span>
      <strong>{rowTitle(row, titles)}</strong>
    </span>
  </>);

  if (chronological) return <>
    <p className="muted agenda-timeline-scope">Local time · Plans are not recorded work</p>
    <ol className="agenda-day-timeline" aria-label="Day timeline">
      {chronologicalAgendaItems(visible).map(row => <li key={row.id} data-kind={row.kind}>
        {entryButton(row, <>
          <time dateTime={row.start_time} className="agenda-timeline-start">{time.format(new Date(row.start_time))}</time>
          <span className="agenda-timeline-card">
            <span className="kind">{kindLabel(row)}</span>
            <strong>{rowTitle(row, titles)}</strong>
            <span>{interval(row.start_time, row.end_time, day)}</span>
            {localDay(new Date(row.start_time)) < day && <span className="carry-in">Carry-in · Started before this day</span>}
          </span>
        </>)}
      </li>)}
    </ol>
  </>;

  return <>
    <p className="muted">{visible.length}{visible.length < items.length ? ` of ${items.length}` : ""}{" "}
      {items.length === 1 ? "entry" : "entries"}</p>
    <ul className="ledger" aria-label="Day entries">
      {groups.map(group => <Group key={JSON.stringify([group.day, group.taskId, group.kind])} {...{
        group, titles, day, selection, entry,
      }} />)}
      {visible.filter(row => row.kind === "scheduled_session").map(row => <li key={row.id}>{entry(row)}</li>)}
    </ul>
  </>;
}
