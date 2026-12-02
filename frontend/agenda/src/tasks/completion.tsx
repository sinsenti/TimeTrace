import { useRef, useState } from "react";
import { clearSchedule, uncertain, writeError, type Policy } from "./api";
import { TaskDialog } from "./dialog";

export function CompletionDialog({ policy, finish }: { policy: Policy; finish: (notice: string) => void }) {
  const [selected, setSelected] = useState(() => new Set(policy.scheduled_sessions.filter(row => row.kind !== "scheduled_session").map(row => row.id)));
  const [subtasks, setSubtasks] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const protectedSubtree = policy.subtask_protected_plan_count > 0;
  const close = () => { if (!lock.current) finish(blocked ? "Check the current schedule to verify the clear." : "Task status saved. Schedule kept."); };
  async function clear() {
    if (lock.current || blocked || (!selected.size && !subtasks)) return;
    lock.current = true;
    setBusy(true); setError("");
    try {
      const result = await clearSchedule(policy.task_id, { include_subtasks: subtasks, session_ids: [...selected] }, policy.workspaceRevision);
      finish(`Task status saved. Cleared ${result.deleted_count} scheduled sessions.`);
    } catch (e) { setBlocked(uncertain(e)); setError(writeError(e)); }
    finally { lock.current = false; setBusy(false); }
  }
  return <TaskDialog title={policy.reason === "left_scheduled" ? "Task status changed" : "Task completed"} onClose={close} busy={busy}>
    <p><strong>{policy.task_title}</strong> still has upcoming sessions. Its status has already been saved.</p>
    <fieldset disabled={busy || blocked} className="tasks-fields">
      <legend>Own sessions</legend>
      {!policy.scheduled_sessions.length && <p>No upcoming sessions on this task.</p>}
      {policy.scheduled_sessions.map(row => {
        const protectedPlan = row.kind === "scheduled_session";
        return <label key={row.id} className="tasks-check">
          <input type="checkbox" checked={selected.has(row.id)} disabled={protectedPlan} onChange={event => {
            const next = new Set(selected);
            if (event.target.checked) next.add(row.id); else next.delete(row.id);
            setSelected(next);
          }} />
          <span>{new Date(row.start_time).toLocaleString()}{row.end_time && ` – ${new Date(row.end_time).toLocaleString()}`}
            {protectedPlan && " · Plan (clear unavailable)"}{row.notes && <><br />{row.notes}</>}</span>
        </label>;
      })}
      {policy.subtask_scheduled_count > 0 && <label className="tasks-check">
        <input type="checkbox" checked={subtasks} disabled={protectedSubtree} onChange={event => setSubtasks(event.target.checked)} />
        <span>Also clear {policy.subtask_scheduled_count} scheduled sessions on subtasks
          {protectedSubtree && " (contains plans that cannot be cleared)"}</span>
      </label>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <div className="tasks-actions">
      <button data-task-initial disabled={busy} onClick={close}>{blocked ? "Close and verify" : "Keep them"}</button>
      <button disabled={busy || blocked || (!selected.size && !subtasks)} onClick={() => void clear()}>
        {busy ? "Clearing…" : "Clear selected schedules"}</button>
    </div>
  </TaskDialog>;
}
