import { useState } from "react";
import { PlanDialog, usePlanDepartureGuard } from "../plan-shared";
import { planInterval } from "../plan-times";
import type { Policy } from "./data";

export function Completion({ policy, launcher, pending, keep, clear }: {
  policy: Policy; launcher: HTMLButtonElement; pending: boolean; keep: () => void;
  clear: (ids: string[], includeDescendants: boolean) => Promise<{ error: string; uncertain: boolean } | undefined>;
}) {
  const [own, setOwn] = useState(() => new Set(policy.scheduled_sessions.filter(s => s.kind === "legacy_uncertain").map(s => s.id)));
  const [descendants, setDescendants] = useState(false);
  const [failure, setFailure] = useState<{ error: string; uncertain: boolean }>();
  usePlanDepartureGuard(true);
  return <PlanDialog launcher={launcher} title={policy.reason === "left_scheduled" ? "Task status changed" : "Task completed"}
    cancel={() => { if (!pending) keep(); }}>
    <p><strong>{policy.task_title}</strong> was already saved. Choose whether to keep or clear future schedules. Recorded work is not removed.</p>
    <fieldset disabled={pending || failure?.uncertain}>
      {policy.scheduled_sessions.length > 0 ? <>
        <legend>This task’s future sessions</legend>
        {policy.scheduled_sessions.map(session => {
          const isPlan = session.kind === "scheduled_session";
          return <label className="td-check" key={session.id}>
            <input type="checkbox" disabled={isPlan} checked={own.has(session.id)} onChange={e => {
              const checked = e.target.checked;
              setOwn(old => { const next = new Set(old); if (checked) next.add(session.id); else next.delete(session.id); return next; });
            }} />
            <span>{session.end_time ? planInterval(session.start_time, session.end_time) : new Date(session.start_time).toLocaleString()}
              {session.notes && ` · ${session.notes}`}{isPlan && " · Plan (clear unavailable)"}</span>
          </label>;
        })}
      </> : <p>No future sessions on this task.</p>}
      {policy.subtask_scheduled_count > 0 && <label className="td-check">
        <input type="checkbox" checked={descendants} disabled={Boolean(policy.subtask_protected_plan_count)}
          onChange={e => setDescendants(e.target.checked)} />
        <span>Also clear {policy.subtask_scheduled_count} scheduled {policy.subtask_scheduled_count === 1 ? "session" : "sessions"} on descendants
          {Boolean(policy.subtask_protected_plan_count) ? " (contains protected plans; subtree clear unavailable)" : " (whole subtree when applied)"}</span>
      </label>}
    </fieldset>
    {failure && <p role="alert">{failure.error}</p>}
    <div className="plan-actions">
      <button type="button" disabled={pending} onClick={keep}>{failure?.uncertain ? "Close without retrying" : "Keep schedules"}</button>
      <button type="button" disabled={pending || failure?.uncertain || (!own.size && !descendants)} onClick={async () => {
        setFailure(undefined);
        setFailure(await clear([...own], descendants));
      }}>Clear selected schedules</button>
    </div>
  </PlanDialog>;
}
