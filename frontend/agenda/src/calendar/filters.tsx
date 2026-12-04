import { useRef } from "react";
import { calendarTags, type CalendarFilter } from "./context";
import type { CalendarEntry, CalendarTitles } from "./data";

export function CalendarFilters({ rows, titles, filter, change }: {
  rows: CalendarEntry[]; titles: CalendarTitles; filter: CalendarFilter | null; change: (filter: CalendarFilter | null) => void;
}) {
  const tags = [...new Set(rows.flatMap(row => calendarTags(row.tags)))].sort();
  const tasks = new Map(rows.map(row => {
    const id = row.task_id || "__none__";
    return [id, row.task_id ? titles?.[id] ?? `Task unavailable · ${id.slice(-8)}` : "Direct Session Log"] as const;
  }));
  if (filter?.type === "task" && !tasks.has(filter.value)) {
    tasks.set(filter.value, filter.value === "__none__" ? "Direct Session Log" : `Task · ${filter.value.slice(-8)}`);
  }
  if (filter?.type === "tag" && !tags.includes(filter.value)) tags.unshift(filter.value);
  const tagField = useRef<HTMLSelectElement>(null), taskField = useRef<HTMLSelectElement>(null);
  const changeTo = (type: CalendarFilter["type"], value: string) => change(value ? { type, value } : null);
  return <div className="calendar-filters" role="group" aria-label="Filter schedule">
    <label>Tag<select ref={tagField} value={filter?.type === "tag" ? filter.value : ""} onChange={e => changeTo("tag", e.currentTarget.value)}>
      <option value="">All tags</option>
      {tags.map(tag => <option key={tag}>{tag}</option>)}
    </select></label>
    <label>Task<select ref={taskField} value={filter?.type === "task" ? filter.value : ""} onChange={e => changeTo("task", e.currentTarget.value)}>
      <option value="">All tasks</option>
      {[...tasks].sort((a, b) => a[1].localeCompare(b[1])).map(([id, title]) => <option value={id} key={id}>{title}</option>)}
    </select></label>
    {filter && <button type="button" onClick={() => {
      (filter.type === "tag" ? tagField : taskField).current?.focus();
      change(null);
    }}>Clear filter</button>}
  </div>;
}
