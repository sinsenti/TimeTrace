import { useState } from "react";
import { findPlanTasks } from "../plan-api";
import { useRead } from "../use-read";

export function CalendarTaskPicker({ choose }: { choose: (id: string | null, title: string) => void }) {
  const [query, setQuery] = useState("");
  return <div className="calendar-task-picker">
    <label>Find a task<input type="search" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} /></label>
    <button type="button" onClick={() => choose(null, "No task")}>Clear task association</button>
    <CalendarTaskChoices query={query} choose={choose} />
  </div>;
}

export function CalendarTaskChoices({ query, choose }: { query: string; choose: (id: string, title: string) => void }) {
  const { read, retry } = useRead(findPlanTasks, query.trim(), 200);
  return <>
    {read.status === "loading" && <p role="status">Loading tasks…</p>}
    {read.status === "failed" && <p role="alert">Could not load tasks. <button type="button" onClick={retry}>Retry tasks</button></p>}
    {read.status === "ready" && (read.data.suggestions.length === 0 ? <p role="status">No matching tasks.</p> :
      <ul aria-label="Task choices">{read.data.suggestions.map(task => <li key={task.id}>
      <button type="button" onClick={() => choose(task.id, task.title)}>{task.title}{task.parent_title && ` · ${task.parent_title}`} · {task.id.slice(-8)}</button>
    </li>)}</ul>)}
  </>;
}
