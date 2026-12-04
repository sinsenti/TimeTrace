import { useEffect, useRef, useState } from "react";
import { ActiveTimers } from "../active-timers";
import { AgendaAssignment } from "../agenda-assignment";
import { AgendaFocus } from "../agenda-focus";
import { TaskToTime } from "../task-to-time";
import { useTimerWorkspace } from "../timer-workspace";

export function CalendarTimers({ holdPlanActions, changed, openRequest = 0, hosted = false }: {
  holdPlanActions: boolean; changed: () => void; openRequest?: number; hosted?: boolean;
}) {
  const { state } = useTimerWorkspace();
  const idle = useRef(!hosted);
  const [open, setOpen] = useState(false);
  const [assignmentNeedsReview, setAssignmentNeedsReview] = useState(false);
  const summary = useRef<HTMLElement>(null);
  const needsReview = Boolean(state.receipt || state.timers.some(timer => timer.idle_gaps.some(gap => !gap.decision)));
  useEffect(() => { if (needsReview) setOpen(true); }, [needsReview]);
  useEffect(() => {
    if (openRequest) { setOpen(true); summary.current?.focus({ preventScroll: true }); }
  }, [openRequest]);
  return <div className="calendar-timers">
    <details className="calendar-timer-panel" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary ref={summary}>Timers{state.fresh && state.timers.length > 0 && ` (${state.timers.length})`}
        {needsReview && " · Review needed"}{assignmentNeedsReview && " · Assignment needs review"}</summary>
      <ActiveTimers shortcuts={null} holdPlanActions={holdPlanActions} onTimerPlanChanged={changed} />
      <TaskToTime shortcuts={null} idleValue={idle} />
      {!hosted && <AgendaAssignment onRecoveryChange={setAssignmentNeedsReview} />}
    </details>
    {!hosted && <AgendaFocus />}
  </div>;
}
