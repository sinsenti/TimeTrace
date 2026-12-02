import { useState } from "react";
import type { components } from "./api.generated";
import { useTimerWorkspace } from "./timer-workspace";
import { workApi, type WorkRow } from "./work-api";
import { WorkDialog, WorkInterval, workError } from "./work-fields";

export function WorkAssociation({ row, onClose, onApplied }: {
  row: WorkRow; onClose: () => void; onApplied: () => void;
}) {
  const { control, state } = useTimerWorkspace();
  const [target, setTarget] = useState(row);
  const [planId, setPlanId] = useState("");
  const [detach, setDetach] = useState(false);
  const [preview, setPreview] = useState<components["schemas"]["WorkAssociationPreview"]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const held = state.pending || Boolean(state.receipt && state.receipt.outcome !== "acknowledged");
  async function review() {
    if (busy || held) return;
    setBusy(true); setPreview(undefined); setError("");
    try {
      const plan = detach ? null : await workApi.readPlan(planId.trim());
      if (plan?.is_virtual) throw new Error("Save the projected plan before attaching work.");
      setPreview(await workApi.previewAssociation(target.id, { expected_revision: target.revision,
        scheduled_session_id: plan?.id ?? null, expected_plan_revision: plan?.revision ?? null }));
    } catch (reason) { setError(workError(reason)); }
    finally { setBusy(false); }
  }
  async function apply() {
    if (busy || held || !preview) return;
    setBusy(true); setError("");
    const approval = preview; setPreview(undefined);
    try {
      if (await control.commitAssociation(`/recorded-work/${target.id}`, approval)) onApplied();
      else setError("Association not acknowledged. Check the saved operation before another write; stale choices need a fresh review.");
    } catch (reason) { setError(workError(reason)); }
    finally { setBusy(false); }
  }
  return <WorkDialog title="Change scheduled-session association" onClose={onClose} blocking={busy}
    protectDraft={Boolean(planId || detach || preview)}>
    <p>{target.id} · Revision {target.revision}</p>
    <WorkInterval start={target.start_time} end={target.end_time} />
    <p>Current scheduled session: {target.scheduled_session_id ?? "None"}. This changes only the explicit link, never task assignment, timestamps or schedules.</p>
    <fieldset disabled={busy || held} onChange={() => { setPreview(undefined); setError(""); }}>
      <label><input type="checkbox" checked={detach} onChange={event => setDetach(event.target.checked)} />Detach from scheduled session</label>
      {!detach && <label>Scheduled session ID<input value={planId} onChange={event => setPlanId(event.target.value)} /></label>}
    </fieldset>
    {preview && <section aria-label="Association review">
      <p>Reviewed work: {target.id} · Revision {preview.request.expected_revision}</p>
      <p>Before: {target.scheduled_session_id ?? "None"}</p>
      <p>After: {preview.request.scheduled_session_id ?? "None (detached)"}</p>
      {preview.plans.map(plan => <div key={String(plan.id)}>
        <p>Scheduled session: {String(plan.id)} · Revision {String(plan.revision)}</p>
        <p>Original plan: {String(plan.original_start)} – {String(plan.original_end)}</p>
        <p>Current schedule: {String(plan.start_time)} – {String(plan.end_time)}</p>
      </div>)}
      <p>The whole saved interval keeps its identity and endpoints. Original plan and current schedule remain unchanged.</p>
    </section>}
    {error && <p role="alert">{error}</p>}
    {state.message && <p role="status">{state.message}</p>}
    {held && <button type="button" disabled={busy || state.pending} onClick={() => void control.recover()}>Check saved association</button>}
    <div className="work-editor-actions">
      <button type="button" disabled={busy} onClick={onClose}>Discard draft and close</button>
      <button type="button" disabled={busy || held} onClick={async () => {
        setBusy(true); setPreview(undefined); setError("");
        try { setTarget(await workApi.readWork(row.id)); } catch (reason) { setError(workError(reason)); }
        finally { setBusy(false); }
      }}>Refresh saved interval</button>
      <button type="button" disabled={busy || held} onClick={() => void review()}>Preview association</button>
      {preview && <button type="button" disabled={busy || held} onClick={() => void apply()}>Apply reviewed association</button>}
    </div>
  </WorkDialog>;
}
