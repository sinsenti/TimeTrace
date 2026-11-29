import { useState, type FormEvent } from "react";
import { useRead } from "../use-read";
import { taskDetailHref } from "../task-detail/context";
import { SessionRow } from "./day";
import { readTask, readTasks, writes, type Session, type TaskStats, type TaskWrite } from "./data";
import { confirm, handleSave, HistoricalRatings, RatingFields, saveShortcut, useReview } from "./editor";

export function TaskPicker({ select, task }: { select: (id: string) => void; task: string | null }) {
  const state = useRead(readTasks, "task-registry");
  const [query, setQuery] = useState("");
  const matched = state.read.status === "ready" ? state.read.data.filter(row => row.title.toLowerCase().includes(query.trim().toLowerCase())) : [];
  function submit(event: FormEvent) { event.preventDefault(); if (matched[0]) select(matched[0].id); }
  return <section className="panel"><h2>Task Inspector</h2>
    <form onSubmit={submit}><label>Search tasks<input type="search" value={query} onChange={e => setQuery(e.currentTarget.value)} /></label></form>
    <div className="revision-line"><strong>{query.trim() ? "Matching tasks" : "Quick select task"}</strong>
      <button type="button" onClick={state.retry}>Refresh task list</button></div>
    {state.read.status !== "ready" && <p role="status">{state.read.status === "loading" ? "Loading tasks…" : "Task list unavailable. Refresh to retry."}</p>}
    <div className="revision-line">{matched.map(row => <button key={row.id} type="button" aria-pressed={task === row.id} onClick={() => select(row.id)}>{row.title} · {row.id.slice(-8)}</button>)}</div>
    {!matched.length && state.read.status === "ready" && <p>No matching tasks.</p>}
  </section>;
}

const initial = (value: TaskStats): TaskWrite => ({ task_id: value.task.id, difficulty: value.task_review?.difficulty ?? 3,
  what_went_well: value.task_review?.what_went_well ?? "", blockers: value.task_review?.blockers ?? "", key_takeaways: value.task_review?.key_takeaways ?? "" });
export function TaskEditor({ id, active, open, returnTo }: {
  id: string; active: boolean; open: (row: Session) => void; returnTo: string;
}) {
  const editor = useReview(id, readTask, initial);
  const data = editor.value, fields = editor.fields;
  const balance = (value: number | null) => value == null ? "Unbounded" : `${value}h`;
  return <article className="panel" hidden={!active} aria-label="Task post-mortem"><div className="revision-line">
    <h2>{data?.task.title ?? "Selected task"}</h2>
    <button type="button" disabled={editor.busy || editor.loading} onClick={() => void editor.refresh()}>Refresh task evidence</button>
    {data && <a href={taskDetailHref(data.task.id, returnTo)} target="_blank" rel="noopener">Open exact Task details (new tab)</a>}
  </div><p role="status">{editor.message}</p>
  {data && fields && <div className="revision-columns"><section aria-label="Task evidence">
    <p>{data.task.status} · {data.task.description || "No description provided"}</p>
    <p>This task only. Descendant sessions are not included.</p>
    <dl className="revision-metrics">{[
      ["Logged", `${data.logged_hours}h`], ["Scheduled", `${data.scheduled_hours}h`], [data.task.is_recurring ? "Estimate per occurrence" : "Estimated", `${data.estimated_hours}h`],
      ["Logged / estimate", data.progress_pct == null ? "N/A" : `${data.progress_pct}%`], ["Remaining", balance(data.remaining_hours)], ["Unscheduled", balance(data.unscheduled_hours)],
    ].map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    <details><summary>How task time is counted</summary><p>Logged and scheduled use closed rows relative to one measurement instant. Open or straddling rows, timers, and projections are excluded. Remaining subtracts logged; unscheduled also subtracts scheduled. Estimates for recurring tasks are per occurrence.</p></details>
    <h3>Own sessions</h3><div className="revision-list">{data.sessions.map(row => <SessionRow key={row.id} row={row} open={open} />)}</div>
    {!data.sessions.length && <p>No sessions linked directly to this task.</p>}
  </section><form onSubmit={handleSave(() => editor.save({ type: "task", id }, fields, writes.task))} onKeyDown={saveShortcut}>
    <h3>Task post-mortem</h3><p>Saving a review does not change completion or schedule.</p>
    <label>Difficulty<select value={fields.difficulty ?? 3} onChange={e => editor.setFields({ ...fields, difficulty: Number(e.currentTarget.value) })}>
      {[1, 2, 3, 4, 5].map(score => <option key={score} value={score}>{score} / 5</option>)}
    </select></label>
    {([ ["what_went_well", "What went well"], ["blockers", "Blockers"], ["key_takeaways", "Key takeaways"] ] as const).map(([key, label]) =>
      <label key={key}>{label}<textarea rows={3} value={fields[key] ?? ""} onChange={e => editor.setFields({ ...fields, [key]: e.currentTarget.value })} /></label>)}
    <HistoricalRatings entries={editor.historical} />
        <RatingFields drafts={editor.ratings} update={editor.setRatings} disabled={false} />
    <div className="revision-line"><button type="submit" disabled={!editor.ready || editor.busy || editor.loading}>Save post-mortem</button>
      <button type="button" disabled={editor.busy || editor.loading} onClick={async () => {
        if (!editor.dirty || await confirm("Reload saved review?", "Discard unsaved task review changes and reload the saved review?", "Discard changes")) await editor.refresh(true, "Saved review reloaded.");
      }}>Reload saved review</button></div>
  </form></div>}
  </article>;
}
