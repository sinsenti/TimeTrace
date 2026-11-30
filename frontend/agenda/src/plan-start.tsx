import { pendingPlanOperation } from "./plan-operation";
import type { Plan } from "./plan-api";
import { useTimerWorkspace } from "./timer-workspace";

export function StartWorking({ plan, blocked, refresh, onAccepted, onUnconfirmed }: {
  plan: Plan; blocked: boolean; refresh: () => void;
  onAccepted?: () => void; onUnconfirmed?: () => void;
}) {
  const { state, control, quick } = useTimerWorkspace();
  return <button type="button" disabled={!plan.task_id || blocked || quick.pending || !canStartTaskFromTimerState(state)}
    title={!plan.task_id ? "Assign a task before linking a plan timer. Unassigned timers are available above." : undefined}
    onKeyDown={event => { if (event.repeat || event.nativeEvent.isComposing) event.preventDefault(); }}
    onClick={async () => {
      if (!plan.task_id || blocked || quick.pending || !canStartTaskFromTimerState(control.snapshot())) return;
      try { if (pendingPlanOperation()) return; } catch { return; }
      const accepted = await control.start({
        task_id: plan.task_id, scheduled_session_id: plan.id, tags: plan.tags ?? "", notes: plan.notes ?? "",
        ...(plan.is_virtual ? { expected_projection_revision: plan.projection_revision } : { expected_plan_revision: plan.revision }),
      }, null, { preservePage: true });
      // A definite rejection can mean a plan changed elsewhere. Refresh only;
      // another Start must be explicit. Receipt recovery stays in Active timers.
      if (accepted) onAccepted?.();
      else if (control.snapshot().receipt) onUnconfirmed?.();
      else refresh();
    }}>Start working</button>;
}
