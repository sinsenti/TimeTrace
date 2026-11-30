import { useState } from "react";
import { localDay } from "./local-day";
import { isSavedPlan, type SavedPlan } from "./plan-api";
import { PlanExtension } from "./plan-extension";
import { pendingPlanOperation } from "./plan-operation";
import { planInterval } from "./plan-times";
import { legacyUiEnabled, pageHref, previewRoutes } from "./preview-routes";
import { useTimerWorkspace, type TimerState } from "./timer-workspace";

function selectedPlan(state: TimerState) {
  const selected = state.timers.find(timer => timer.id === state.selectedTimerId);
  const read = state.planContext;
  return state.fresh && !state.pending && !state.receipt && read.status === "ready" &&
    read.timer_id === selected?.id && read.scheduled_session_id === selected.scheduled_session_id &&
    isSavedPlan(read.plan) ? read.plan : undefined;
}

export function TimerPlanContext({ blocked, onChanged }: { blocked: boolean; onChanged: () => void }) {
  const { state, control } = useTimerWorkspace();
  const [extension, setExtension] = useState<{ plan: SavedPlan; title: string; launcher: HTMLButtonElement }>();
  const current = state.timers.find(timer => timer.id === state.selectedTimerId);
  const plan = selectedPlan(state);
  const fresh = state.fresh && !state.pending && !state.receipt;
  const title = current?.task_title ?? "Task title unavailable";
  const refresh = () => { void control.refresh(); onChanged(); };

  return <>
    {current && <div className="timer-plan-context" role="group" aria-label="Selected timer plan">
      <p className="muted">{!current.scheduled_session_id ? `No linked plan${fresh ? "" : " · last known"}` :
        plan ? `Linked plan · ${title} · Current schedule: ${planInterval(plan.start_time, plan.end_time)}` :
          !fresh ? "Linked plan · details last known. Refresh timers to check the current schedule." :
            state.planContext.status === "loading" ? "Linked plan · loading current schedule…" :
              "Linked plan · details unavailable. Refresh timers to retry."}</p>
      {current.scheduled_session_id && <div className="timer-actions">
        {plan && <a href={pageHref(legacyUiEnabled() ? previewRoutes.agenda.current : previewRoutes.agenda.preview, { date: localDay(new Date(plan.start_time)), entry: plan.id })}
          target="_blank" rel="noopener" aria-describedby="timer-plan-destination">Open linked plan</a>}
        <button type="button" disabled={blocked || !plan} onClick={event => {
          const snapshot = control.snapshot();
          const captured = selectedPlan(snapshot);
          if (blocked || !plan || snapshot.selectedTimerId !== current.id || captured?.id !== plan.id || captured.revision !== plan.revision) return;
          try { if (pendingPlanOperation()) return; } catch { return; }
          setExtension({ plan: captured, title, launcher: event.currentTarget });
        }}>Extend current schedule</button>
      </div>}
      {plan && <p id="timer-plan-destination" className="muted">The linked plan opens in {legacyUiEnabled() ? "the current Agenda" : "Agenda"} in a new tab.</p>}
    </div>}
    {extension && <PlanExtension {...extension} close={() => setExtension(undefined)} acknowledge={refresh} refresh={refresh} />}
  </>;
}
