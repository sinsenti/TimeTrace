import { useEffect, useRef, useState } from "react";
import { bindAgendaShortcuts, type LauncherShortcuts, type TimerShortcuts } from "../agenda-keyboard";
import { hostedWorkspace } from "../hosted-workspace";
import { PlanRecovery, usePlanSafetyHold } from "../plan-confirmation";
import { ActiveTimers } from "../active-timers";
import { AgendaAssignment } from "../agenda-assignment";
import { AgendaFocus } from "../agenda-focus";
import { TaskToTime } from "../task-to-time";
import { useTimerWorkspace } from "../timer-workspace";

import "./timers.css";

type TimerEntryOptions = {
  changed?: () => void;
  openRequest?: number;
  keyboard?: boolean;
  onSelectTimer?: (id: string) => void;
  focusNotices?: boolean;
};

const unchanged = () => {};

// Ordinary destinations own no plan editor. Observe the existing hold and offer
// its read-only recovery here; Calendar supplies its own contextual plan safety.
export function PageTimers(options: TimerEntryOptions) {
  const hold = usePlanSafetyHold();
  const { control } = useTimerWorkspace();
  return <CalendarTimers {...options} holdPlanActions={Boolean(hold.operation || hold.error)}
    planRecovery={<PlanRecovery {...hold} acknowledge={() => {
      void control.refresh();
      options.changed?.();
    }} />} />;
}

export function CalendarTimers({ holdPlanActions, changed = unchanged, openRequest = 0, keyboard = false,
  onSelectTimer, planRecovery, focusNotices = !hostedWorkspace }: TimerEntryOptions & {
    holdPlanActions: boolean;
    planRecovery?: React.ReactNode;
  }) {
  const { state } = useTimerWorkspace();
  const idle = useRef(!hostedWorkspace);
  const details = useRef<HTMLDetailsElement>(null);
  const timerShortcuts = useRef<TimerShortcuts>(null);
  const launcherShortcuts = useRef<LauncherShortcuts>(null);
  const [assignmentNeedsReview, setAssignmentNeedsReview] = useState(false);
  const summary = useRef<HTMLElement>(null);
  const needsReview = Boolean(state.receipt || state.timers.some(timer =>
    timer.idle_gaps.some(gap => !gap.decision) || timer.stop_review?.timer_revision === timer.revision));
  const planNeedsReview = Boolean(planRecovery && holdPlanActions);
  useEffect(() => {
    if (details.current && (needsReview || planNeedsReview)) details.current.open = true;
  }, [needsReview, planNeedsReview]);
  useEffect(() => {
    if (!details.current || !openRequest) return;
    details.current.open = true;
    summary.current?.focus({ preventScroll: true });
  }, [openRequest]);
  useEffect(() => {
    if (!keyboard) return;
    const reveal = () => { if (details.current) details.current.open = true; };
    // These are explicit Focus commands. Reveal the target before invoking
    // the same guarded controls the user could click in the open panel.
    return bindAgendaShortcuts(document, {
      select: index => { reveal(); timerShortcuts.current?.select(index); },
      toggle: () => { reveal(); timerShortcuts.current?.toggle(); },
      stop: () => { reveal(); timerShortcuts.current?.stop(); },
      search: () => { reveal(); launcherShortcuts.current?.search(); },
      start: () => { if (details.current?.open) launcherShortcuts.current?.start(); },
    });
  }, [keyboard]);
  return <div className="calendar-timers">
    <details className="calendar-timer-panel" ref={details}>
      <summary ref={summary}>
        <svg className="calendar-timer-cue" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
          <circle cx="10" cy="11" r="6.25" />
          <path d="M8 2h4m-2 6v3l2 1.5" />
        </svg>
        <span className="calendar-timer-label">
          Timers{state.fresh && state.timers.length > 0 && <span>{` (${state.timers.length})`}</span>}
          {(needsReview || planNeedsReview) && <span> · Review needed</span>}
          {assignmentNeedsReview && <span> · Assignment needs review</span>}
        </span>
        <svg className="calendar-timer-chevron" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </summary>
      <ActiveTimers shortcuts={timerShortcuts} holdPlanActions={holdPlanActions} onTimerPlanChanged={changed}
        onSelectTimer={onSelectTimer} />
      {planRecovery}
      <TaskToTime shortcuts={launcherShortcuts} idleValue={idle} />
      {!hostedWorkspace && <AgendaAssignment onRecoveryChange={setAssignmentNeedsReview} />}
    </details>
    {focusNotices && <AgendaFocus />}
  </div>;
}
