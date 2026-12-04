import { useCallback, useEffect, useState } from "react";
import { canAutoRemoveDroppedPlan } from "./calendar/drop-removal";
import { previewRemoval, removalActions, removePlan, type Plan, type PlanRemovalAction, type RemovalPreview } from "./plan-api";
import { usePlanConfirmation, PlanConfirmationResult } from "./plan-confirmation";
import type { PlanOperation, PlanOperationResult } from "./plan-operation";
import { PlanDialog, usePlanDepartureGuard } from "./plan-shared";
import { planInterval } from "./plan-times";
import { useRead } from "./use-read";

const labels = {
  remove_schedule: "Remove schedule only — keep recorded work",
  delete_everything: "Delete everything",
  squeeze: "Fit schedule to recorded work",
};

// The existing manifest contains raw database timestamps as well as offset-qualified projections.
function manifestUtc(value: string) {
  return /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`;
}

function manifestInterval(start: string, end: string) {
  return planInterval(manifestUtc(start), manifestUtc(end));
}

export function PlanRemoval({ plan, title, launcher, close, acknowledge, refresh, onlySchedule = false, autoFailure, targetGuard, fallbackFocus }: {
  plan: Plan; title: string; launcher: HTMLElement; close: () => void; acknowledge: (result: PlanOperationResult) => void; refresh: () => void;
  onlySchedule?: boolean; autoFailure?: (message: string) => void;
  targetGuard?: { validate: (preview?: RemovalPreview) => string | undefined; reject: (message: string) => void };
  fallbackFocus?: () => HTMLElement | null;
}) {
  const load = useCallback((_: string, signal: AbortSignal) => previewRemoval(plan, signal), [plan]);
  const { read, retry } = useRead(load, plan.id);
  const confirmation = usePlanConfirmation(acknowledge);
  const [requireReview, setRequireReview] = useState(false);
  const invalidTarget = !confirmation.attempted && targetGuard?.validate(read.status === "ready" ? read.data : undefined);
  const automatic = Boolean(autoFailure && !requireReview && read.status === "ready" && canAutoRemoveDroppedPlan(plan, read.data));
  usePlanDepartureGuard(Boolean(autoFailure && (read.status === "loading" || confirmation.pending)));
  function cancel() {
    if (confirmation.lock.current) return;
    if (confirmation.attempted && !confirmation.result) refresh();
    close();
  }

  function apply(action: PlanRemovalAction) {
    if (read.status !== "ready" || targetGuard?.validate(read.data) ||
        (onlySchedule && action !== "remove_schedule") || read.data.blocked[action].length) return;
    const payload = { action, consent_token: read.data.consent_token, operation_id: crypto.randomUUID() };
    const operation: PlanOperation = { kind: "remove", plan_id: plan.id, ...payload };
    void confirmation.apply(operation, () => removePlan(plan.id, payload));
  }

  useEffect(() => {
    if (invalidTarget) { targetGuard?.reject(invalidTarget); return; }
    if (!automatic) return;
    if (confirmation.result) close();
    else if (confirmation.error) autoFailure?.(confirmation.error);
    else if (!confirmation.attempted) apply("remove_schedule");
  });

  if (invalidTarget) return null;
  if (automatic || (autoFailure && read.status === "loading" && !requireReview)) {
    return <p role="status">{automatic ? "Removing scheduled time…" : "Checking scheduled time…"}</p>;
  }
  const manifest = read.status === "ready" ? read.data.manifest : null;
  const hasLinkedWork = Boolean(manifest?.work.length);
  return <PlanDialog title={onlySchedule ? "Remove scheduled time?" : "Review scheduled session actions"} launcher={launcher} cancel={cancel} fallbackFocus={fallbackFocus}>
    {confirmation.result ? <PlanConfirmationResult result={confirmation.result} close={close} /> : <>
      {read.status === "loading" && <p role="status">Loading exact affected records…</p>}
      {read.status === "failed" && <>
        <p role="alert">Could not read the exact ownership preview. No action was sent.</p>
        <button type="button" onClick={() => { setRequireReview(true); retry(); }}>Retry ownership preview</button>
      </>}
      {read.status === "ready" && manifest && <>
        <h3>{title}</h3>
        <dl>
          <dt>{plan.is_virtual ? "Original plan (provisional)" : "Original plan"}</dt>
          <dd>{manifestInterval(manifest.plan.original_start, manifest.plan.original_end)}</dd>
          <dt>Current schedule</dt>
          <dd>{manifestInterval(manifest.plan.start_time, manifest.plan.end_time)}</dd>
        </dl>
        {(plan.is_virtual || (onlySchedule && plan.series_task_id)) &&
          <p>Removing the schedule skips only this occurrence. The rest of the series stays unchanged.</p>}
        {!plan.is_virtual && <>
          {hasLinkedWork
            ? <p><strong>Remove schedule only</strong> detaches the linked entries below without deleting them or changing task status.</p>
            : <p>This removes the scheduled time without changing the task.</p>}
          {!onlySchedule && hasLinkedWork && <>
            <p><strong>Delete everything</strong> removes the plan and each whole linked entry, including time outside the schedule. This cannot be undone.</p>
            <p><strong>Fit schedule to recorded work</strong> changes only the current schedule to the outer bounds of linked entries, including any gaps. Original plan and work stay unchanged.</p>
            <p>Same-task overlap alone does not link or remove work.</p>
          </>}
        </>}
        {read.data.google_effect && <p><strong>Google Plans · {read.data.google_effect.calendar_name}:</strong> {read.data.google_effect.action === "remove_linked_plans_copy"
          ? "Removing the schedule also queues removal of the linked Google copy." : "The Google copy is kept."}</p>}
        {hasLinkedWork && <>
          <h3 className="plan-manifest-title">Whole explicitly linked recorded entries ({manifest.work.length})</h3>
          <ul className="plan-manifest-work">{manifest.work.map(work => <li key={work.id}>
            <strong>{work.id}</strong><br />
            {work.end_time ? manifestInterval(work.start_time, work.end_time) : `${work.start_time} UTC · End unknown`}
            {work.notes && <div className="notes">{work.notes}</div>}
          </li>)}</ul>
        </>}
        <details className="plan-manifest-details">
          <summary>Exact manifest and dependencies (UTC)</summary>
          <pre>{JSON.stringify(manifest, null, 2)}</pre>
        </details>
        <p>{onlySchedule ? "Confirm to remove this scheduled time, or cancel." : "Choose an action to confirm this exact review, or cancel."}</p>
        <ul className="plan-manifest-actions">{removalActions.filter(action => !onlySchedule || action === "remove_schedule").map(action => <li key={action}>
          <button type="button" disabled={confirmation.attempted || !!read.data.blocked[action].length} onClick={() => apply(action)}>
            {action === "remove_schedule" && !hasLinkedWork ? "Remove scheduled time" : labels[action]}
          </button>
          {!!read.data.blocked[action].length && <p>{read.data.blocked[action].join(" ")}</p>}
        </li>)}</ul>
      </>}
      {confirmation.pending && <p role="status">{confirmation.held ? "Checking receipt…" : "Applying approved plan action…"}</p>}
      {confirmation.error && <p role="alert">{confirmation.error}</p>}
      <div className="plan-actions">
        {confirmation.held && <button type="button" disabled={confirmation.pending} onClick={confirmation.check}>Check operation (read only)</button>}
        <button type="button" disabled={confirmation.pending} onClick={cancel}>{confirmation.attempted ? "Close" : "Cancel"}</button>
      </div>
    </>}
  </PlanDialog>;
}
