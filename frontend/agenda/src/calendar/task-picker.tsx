import { useState } from "react";
import { findPlanTasks } from "../plan-api";
import { useRead } from "../use-read";

export function CalendarTaskPicker({ choose, autoFocus = false }: { choose: (id: string | null, title: string) => void; autoFocus?: boolean }) {
  const [query, setQuery] = useState("");
  const { read, retry } = useRead(findPlanTasks, query.trim(), 200);
  return <div className="calendar-task-picker">
    <label>Find a task<input type="search" autoFocus={autoFocus} value={query} maxLength={200} onChange={event => setQuery(event.target.value)} /></label>
    <button type="button" onClick={() => choose(null, "No task")}>Clear task association</button>
    {read.status === "loading" && <p role="status">Loading tasks…</p>}
    {read.status === "failed" && <p role="alert">Could not load tasks. <button type="button" onClick={retry}>Retry tasks</button></p>}
    {read.status === "ready" && <ul aria-label="Task choices">{read.data.suggestions.map(task => <li key={task.id}>
      <button type="button" onClick={() => choose(task.id, task.title)}>{task.title}{task.parent_title && ` · ${task.parent_title}`} · {task.id.slice(-8)}</button>
    </li>)}</ul>}
  </div>;
}
