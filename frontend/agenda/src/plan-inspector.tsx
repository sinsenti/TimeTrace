import { useState } from "react";
import { localDay } from "./local-day";
import type { Plan } from "./plan-api";
import type { PlanOperationResult } from "./plan-operation";
import { PlanEdit } from "./plan-edit";
import { PlanExtension } from "./plan-extension";
import { PlanRemoval } from "./plan-removal";

export type PlanLedgerChange = Pick<PlanOperationResult, "removedId"> & { saved?: Plan };
type Action = "edit" | "extend" | "remove";

export function PlanInspectorActions({ plan, title, blocked, acknowledge }: {
  plan?: Plan; title: string; blocked: boolean; acknowledge: (change: PlanLedgerChange) => void;
}) {
  const [intent, setIntent] = useState<{ action: Action; plan: Plan; title: string; launcher: HTMLButtonElement }>();
  const close = () => setIntent(undefined);
  const refresh = () => acknowledge({});
  function button(action: Action, label: string) {
    return <button type="button" disabled={blocked} onClick={event => {
      if (plan) setIntent({ action, plan, title, launcher: event.currentTarget });
    }}>{label}</button>;
  }
  return <>
    {plan && <>
      <p><a href={`/dashboard?${new URLSearchParams({ date: localDay(new Date(plan.start_time)), view: "timeGridDay",
        ...(plan.task_id ? { task: plan.task_id } : {}) })}`}>Open this day in Calendar</a></p>
      <div className="plan-actions">
        {button("edit", "Edit current schedule")}
        {button("extend", "Extend current schedule")}
        {button("remove", "Remove, delete or fit schedule")}
      </div>
    </>}
    {intent?.action === "edit" && <PlanEdit {...intent} close={close} acknowledge={saved => acknowledge({ saved })} />}
    {intent?.action === "extend" && <PlanExtension {...intent} close={close} acknowledge={acknowledge} refresh={refresh} />}
    {intent?.action === "remove" && <PlanRemoval {...intent} close={close} acknowledge={acknowledge} refresh={refresh} />}
  </>;
}
