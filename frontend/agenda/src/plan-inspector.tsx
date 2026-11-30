import { legacyUiEnabled } from "./preview-routes";
import { useState } from "react";
import { calendarPlanHandoff } from "./calendar/handoff";
import type { Plan } from "./plan-api";
import type { PlanOperationResult } from "./plan-operation";
import { PlanEdit } from "./plan-edit";
import { PlanExtension } from "./plan-extension";
import { PlanRemoval } from "./plan-removal";
import { useLinkedPlan } from "./google/plan-controls";

export type PlanLedgerChange = Pick<PlanOperationResult, "removedId"> & { saved?: Plan };
type Action = "edit" | "extend" | "remove";

export function PlanInspectorActions({ plan, title, blocked, acknowledge }: {
  plan?: Plan; title: string; blocked: boolean; acknowledge: (change: PlanLedgerChange) => void;
}) {
  const [intent, setIntent] = useState<{ action: Action; plan: Plan; title: string; launcher: HTMLButtonElement }>();
  const close = () => setIntent(undefined);
  const refresh = () => acknowledge({});
  const calendar = plan && calendarPlanHandoff(plan);
  const { publication, series, checking } = useLinkedPlan(plan);
  function button(action: Action, label: string) {
    return <button type="button" disabled={blocked} onClick={event => {
      if (plan) setIntent({ action, plan, title, launcher: event.currentTarget });
    }}>{label}</button>;
  }
  return <>
    {calendar && <>
      <p><a href={calendar.preview} target="_blank" rel="noopener">Open this plan in Calendar preview (new tab)</a></p>
      {legacyUiEnabled() && <p><a href={calendar.current} target="_blank" rel="noopener">Open this day in current Calendar (new tab)</a></p>}
      <div className="plan-actions">
        {!publication && !series && !checking && <>{button("edit", "Edit current schedule")}
          {button("extend", "Extend current schedule")}</>}
        {button("remove", "Remove, delete or fit schedule")}
      </div>
    </>}
    {intent?.action === "edit" && <PlanEdit {...intent} close={close} acknowledge={saved => acknowledge({ saved })} />}
    {intent?.action === "extend" && <PlanExtension {...intent} close={close} acknowledge={acknowledge} refresh={refresh} />}
    {intent?.action === "remove" && <PlanRemoval {...intent} close={close} acknowledge={acknowledge} refresh={refresh} />}
  </>;
}
