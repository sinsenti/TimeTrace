import { useState, type FormEvent } from "react";
import { extendPlan, type Plan } from "./plan-api";
import { CalendarTimeField } from "./calendar/time-field";
import { pendingPlanOperation, type PlanOperation, type PlanOperationResult } from "./plan-operation";
import { usePlanConfirmation, PlanConfirmationResult } from "./plan-confirmation";
import { PlanDialog, PlanTimeField } from "./plan-shared";
import { planEndpoint, planInputTime, planInterval } from "./plan-times";

export function PlanExtension({ plan, title, launcher, close, acknowledge, refresh, calendar = false }: {
  plan: Plan; title: string; launcher: HTMLButtonElement; close: () => void; acknowledge: (result: PlanOperationResult) => void; refresh: () => void; calendar?: boolean;
}) {
  const [end, setEnd] = useState(planInputTime(new Date(Math.max(Date.now(), Date.parse(plan.end_time) + 60_000)).toISOString()));
  const [preview, setPreview] = useState("");
  const [validation, setValidation] = useState("");
  const confirmation = usePlanConfirmation(result => {
    acknowledge(result);
    if (calendar) close();
  });
  function cancel() {
    if (confirmation.lock.current) return;
    if (confirmation.attempted && !confirmation.result) refresh();
    close();
  }
  function prepare(event: FormEvent) {
    event.preventDefault();
    try {
      if (pendingPlanOperation()) throw Error("Check the earlier plan operation first.");
      const to = planEndpoint(end);
      if (Date.parse(to) <= Date.parse(plan.end_time)) throw Error("Choose an end after the current scheduled end.");
      setValidation("");
      if (calendar) apply(to);
      else setPreview(to);
    } catch (error) { setValidation((error as Error).message); }
  }

  function apply(to: string) {
    const operation: PlanOperation = { kind: "extend", operation_id: crypto.randomUUID(), plan_id: plan.id, end: to };
    void confirmation.apply(operation, () => extendPlan(plan, to, operation.operation_id));
  }

  return <PlanDialog title="Extend current schedule" launcher={launcher} cancel={cancel}>
    {confirmation.result ? <PlanConfirmationResult result={confirmation.result} close={close} /> : <>
      <h3>{title}</h3>
      <p>Current schedule: {planInterval(plan.start_time, plan.end_time)}.</p>
      <p>Extend only this schedule. The original plan and recorded work stay unchanged.</p>
      <form onSubmit={prepare}>
        <fieldset disabled={Boolean(preview) || confirmation.attempted}>
          {calendar ? <CalendarTimeField label="Proposed current scheduled end" value={end} change={setEnd} />
            : <PlanTimeField label="Proposed current scheduled end" value={end} change={setEnd} />}
          <div className="plan-actions"><button type="submit">{calendar ? "Save extension" : "Preview extension"}</button></div>
        </fieldset>
      </form>
      {preview && <p role="status">Proposed current schedule: {planInterval(plan.start_time, preview)}.</p>}
      <div className="plan-actions">
        {preview && !confirmation.attempted && <>
          <button type="button" onClick={() => apply(preview)}>Apply extension</button>
          <button type="button" onClick={() => setPreview("")}>Change proposed end</button>
        </>}
        {confirmation.held && <button type="button" disabled={confirmation.pending} onClick={confirmation.check}>Check operation (read only)</button>}
        <button type="button" disabled={confirmation.pending} onClick={cancel}>
          {confirmation.attempted ? "Close" : "Cancel"}
        </button>
      </div>
      {confirmation.pending && <p role="status">{confirmation.held ? "Checking receipt…" : "Applying extension…"}</p>}
      {(confirmation.error || validation) && <p role="alert">{confirmation.error || validation}</p>}
    </>}
  </PlanDialog>;
}
