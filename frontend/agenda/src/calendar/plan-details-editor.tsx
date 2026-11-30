import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { PlanMetadataPatch, SavedPlan } from "../plan-api";
import { usePlanDepartureGuard } from "../plan-shared";
import { obtainTask } from "../tasks/api";
import { duration } from "../tasks/model";
import { useRead } from "../use-read";
import { CalendarTaskChoices } from "./task-picker";

export function PlanDetailsEditor({ plan, taskTitle, taskLink, blocked, busy, save, children }: {
  plan: SavedPlan; taskTitle: string; taskLink: ReactNode; blocked: boolean; busy: boolean;
  save: (patch: PlanMetadataPatch) => Promise<boolean>; children: ReactNode;
}) {
  const description = plan.notes ?? "";
  const [notes, setNotes] = useState(description);
  const [chosen, setChosen] = useState<{ id: string; title: string }>();
  const [query, setQuery] = useState<string>();
  const [error, setError] = useState("");
  const taskHint = useId();
  const taskInputId = useId();
  const taskField = useRef<HTMLInputElement>(null);
  const current = chosen ?? { id: plan.task_id ?? null, title: plan.task_id ? taskTitle : "" };
  const taskId = query?.trim() === "" ? null : current.id;
  const search = query?.trim();
  const needsChoice = Boolean(search);
  const dirty = notes !== description || taskId !== (plan.task_id ?? null) || needsChoice;
  const { read } = useRead(obtainTask, query === undefined ? current.id ?? "" : "");
  const info = read.status === "ready" ? read.data : null;
  const tokens = info ? [info.estimated_minutes ? duration(info.estimated_minutes) : "", info.tags,
    info.priority && !["-", "none"].includes(info.priority) ? `!${info.priority}` : ""].filter(Boolean).join(" · ") : "";
  usePlanDepartureGuard(dirty || busy);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!dirty || needsChoice || blocked || busy) return;
    setError("");
    try {
      await save({
        ...(notes !== description ? { notes } : {}),
        ...(taskId !== (plan.task_id ?? null) ? { task_id: taskId } : {}),
      });
    } catch (reason) { setError((reason as Error).message); }
  }

  return <form className="calendar-plan-details-editor" aria-label="Session details" onSubmit={submit}>
    <fieldset disabled={blocked || busy}>
      <div className="calendar-task-picker">
        <div className="calendar-task-field-heading"><label htmlFor={taskInputId}>Task</label>{taskLink}</div>
        <input id={taskInputId} ref={taskField} type="text" autoComplete="off" placeholder="Find a task" aria-describedby={taskHint}
          value={query ?? current.title} readOnly={Boolean(plan.series_task_id)} onChange={event => {
            const value = event.currentTarget.value;
            setQuery(value === current.title ? undefined : value);
            setError("");
          }} onKeyDown={event => {
            if (event.key !== "ArrowDown" || !needsChoice) return;
            const first = event.currentTarget.closest(".calendar-task-picker")?.querySelector<HTMLButtonElement>("ul button");
            if (first) { event.preventDefault(); first.focus(); }
          }} />
        <small className="calendar-task-hint" id={taskHint}>{needsChoice ? "Choose a task from the results."
          : query !== undefined ? "This session will be unassigned."
          : tokens || (plan.series_task_id ? "Task belongs to this series." : "Type a name to find an existing task.")}</small>
        {search && <CalendarTaskChoices query={search} choose={(id, title) => {
          setChosen({ id, title });
          setQuery(undefined);
          taskField.current?.focus({ preventScroll: true });
        }} />}
      </div>
      {children}
      <label>Session description<textarea rows={1} placeholder="Add notes for this session…" value={notes}
        onChange={event => { setNotes(event.currentTarget.value); setError(""); }} /></label>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {(dirty || busy) && <div className="plan-actions">
      <button type="submit" disabled={needsChoice || blocked || busy}>{busy ? "Saving…" : "Save details"}</button>
    </div>}
  </form>;
}
