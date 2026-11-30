import { useState, type FormEvent } from "react";
import type { PlanMetadataPatch, SavedPlan } from "../plan-api";
import { usePlanDepartureGuard } from "../plan-shared";
import { CalendarTaskPicker } from "./task-picker";

export function PlanDetailsEditor({ plan, taskTitle, blocked, busy, save }: {
  plan: SavedPlan; taskTitle: string; blocked: boolean; busy: boolean;
  save: (patch: PlanMetadataPatch) => Promise<boolean>;
}) {
  const [mode, setMode] = useState<"task" | "description">();
  const description = plan.notes ?? "";
  const [notes, setNotes] = useState(description);
  const [task, setTask] = useState({ id: plan.task_id ?? null, title: taskTitle });
  const [error, setError] = useState("");
  const dirty = mode === "description" ? notes !== description : mode === "task" && task.id !== (plan.task_id ?? null);
  usePlanDepartureGuard(dirty || busy);

  function edit(next: typeof mode) {
    setError("");
    setNotes(description);
    setTask({ id: plan.task_id ?? null, title: taskTitle });
    setMode(next);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!dirty || blocked || busy || !mode) return;
    setError("");
    try {
      if (await save(mode === "description" ? { notes } : { task_id: task.id })) setMode(undefined);
    } catch (reason) { setError((reason as Error).message); }
  }

  return <section className="calendar-plan-details-editor" aria-label="Session details">
    {mode ? <form onSubmit={submit}>
      <fieldset disabled={blocked || busy}>
        {mode === "description" ? <label>Session description<textarea autoFocus rows={2} value={notes}
          onChange={event => setNotes(event.currentTarget.value)} /></label> : <>
          <p>Task: <strong>{task.title}</strong></p>
          <CalendarTaskPicker autoFocus choose={(id, title) => setTask({ id, title })} />
        </>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="plan-actions">
        <button type="submit" disabled={!dirty || blocked || busy}>{busy ? "Saving…" : mode === "task" ? "Save task" : "Save description"}</button>
        <button type="button" disabled={busy} onClick={() => edit(undefined)}>Cancel details edit</button>
      </div>
    </form> : <>
      {description && <p className="notes calendar-plan-description">{description}</p>}
      <div className="plan-actions">
        {!plan.series_task_id && <button type="button" disabled={blocked || busy} onClick={() => edit("task")}>{plan.task_id ? "Change task" : "Choose task"}</button>}
        <button type="button" disabled={blocked || busy} onClick={() => edit("description")}>{description ? "Edit description" : "Add description"}</button>
      </div>
    </>}
  </section>;
}
