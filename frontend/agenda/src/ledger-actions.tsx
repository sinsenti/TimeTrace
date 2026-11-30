import { useState } from "react";
import type { AgendaItem } from "./ledger";
import { taskDetailHref } from "./task-detail/context";
import { useTimerWorkspace, type TimerState } from "./timer-workspace";

declare global {
  function canStartTaskFromTimerState(state: TimerState): boolean;
}

function StartAgain({ taskId, available }: { taskId: string | null; available: boolean }) {
  const { state, control, quick } = useTimerWorkspace();
  const [status, setStatus] = useState("");
  const blocked = quick.pending || !canStartTaskFromTimerState(state);
  return <>
    <button type="button" disabled={!available || blocked}
      onKeyDown={event => { if (event.repeat || event.nativeEvent.isComposing) event.preventDefault(); }}
      onClick={() => {
        if (!available || quick.pending || !canStartTaskFromTimerState(control.snapshot())) return;
        setStatus("");
        // The existing controller owns recovery and selection. Only the task is historical;
        // the server checks that it still exists and chooses the normal new-timer defaults.
        void control.start({ task_id: taskId }, result => setStatus(result.selected_existing
          ? "Existing timer unchanged. See Active timers."
          : "Timer ready in Active timers."), { preservePage: true });
      }}>Start again</button>
    {status && <span role="status">{status}</span>}
  </>;
}

export function LedgerActions({ row, taskAvailable, returnTo }: { row: AgendaItem; taskAvailable: boolean; returnTo: string }) {
  const id = row.task_id ?? null;
  const taskLink = id && taskAvailable;
  if (row.kind === "scheduled_session" && !taskLink) return null;
  return <div className="ledger-actions">
    {taskLink && <a href={taskDetailHref(id, returnTo)} target="_blank" rel="noopener">Task details</a>}
    {row.kind !== "scheduled_session" && <StartAgain key={row.id} taskId={id} available={!id || taskAvailable} />}
  </div>;
}
