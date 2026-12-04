import { useRef, useState, type FormEvent } from "react";
import { PlanRequestError, readPlan, unconfirmed, type Plan, type SavedPlan } from "./plan-api";
import { updateSchedule } from "./calendar/mutations";
import { PlanDialog, PlanSaved, PlanTimeField, usePlanDepartureGuard } from "./plan-shared";
import { planEndpoint, planInputTime, planInterval } from "./plan-times";

export type PlanEditProposal = { start: string; end: string; requireResizeScope: boolean };

export function PlanEdit({ plan, title, launcher, close, acknowledge, proposal, fallbackFocus }: {
  plan: Plan; title: string; launcher: HTMLElement; close: () => void; acknowledge: (saved?: Plan) => void;
  proposal?: PlanEditProposal; fallbackFocus?: () => HTMLElement | null;
}) {
  const [start, setStart] = useState(planInputTime(proposal?.start ?? plan.start_time));
  const [end, setEnd] = useState(planInputTime(proposal?.end ?? plan.end_time));
  const defaultScope = proposal?.requireResizeScope ? undefined : "only_this";
  const [scope, setScope] = useState<"only_this" | "all_future" | undefined>(defaultScope);
  const [discard, setDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [latest, setLatest] = useState<Plan>();
  const [saved, setSaved] = useState<SavedPlan>();
  const lock = useRef(false);
  const at = (value: string) => value.length === 16 ? `${value}:00` : value;
  // Keep the exact gesture instant (e.g. the second copy of a repeated local hour).
  const seed = (input: string, proposed: string | undefined, stored: string) =>
    proposed && at(input) === planInputTime(proposed) ? proposed : stored;
  const startSeed = seed(start, proposal?.start, plan.start_time);
  const endSeed = seed(end, proposal?.end, plan.end_time);
  const startChanged = at(start) !== planInputTime(plan.start_time) || startSeed !== plan.start_time;
  const endChanged = at(end) !== planInputTime(plan.end_time) || endSeed !== plan.end_time;
  const series = plan.is_virtual || Boolean(plan.series_task_id && plan.series_task_id === plan.task_id);
  const seriesResize = series && !startChanged;
  usePlanDepartureGuard(pending || (!saved && (startChanged || endChanged)));

  function cancel() {
    if (lock.current) return;
    if (discard) setDiscard(false);
    else if (!saved && (startChanged || endChanged)) setDiscard(true);
    else close();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (lock.current || blocked || saved || discard || (!startChanged && !endChanged)) return;
    const selectedScope = seriesResize ? scope : "only_this";
    if (!selectedScope) return;
    let from: string, to: string;
    try {
      from = planEndpoint(start, startSeed);
      to = planEndpoint(end, endSeed);
      if (Date.parse(to) <= Date.parse(from)) throw Error("End must be after Start.");
    } catch (failure) { setError((failure as Error).message); return; }
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const accepted = await updateSchedule(plan, from, to, selectedScope);
      setSaved(accepted);
      acknowledge(accepted);
    } catch (failure) {
      const unknown = unconfirmed(failure);
      const stale = failure instanceof PlanRequestError && [404, 409].includes(failure.status);
      setBlocked(unknown || stale);
      setError(unknown ? "Save not confirmed. Check the saved schedule; this write will not be repeated."
        : stale ? `${failure.message} Check the current schedule before editing again.` : (failure as Error).message);
    } finally { lock.current = false; setPending(false); }
  }

  async function check() {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setLatest(undefined);
    try { setLatest(await readPlan(plan)); }
    catch (failure) { setError(`Could not read this plan: ${(failure as Error).message}. Close and refresh the day.`); }
    finally { lock.current = false; setPending(false); }
  }

  return <PlanDialog title="Edit current schedule" launcher={launcher} cancel={cancel} fallbackFocus={fallbackFocus}>
    {saved ? <PlanSaved saved={saved} message="Schedule saved." close={close} /> : discard ? <>
      <p>Discard unsaved schedule edits?</p>
      <div className="plan-actions">
        <button type="button" autoFocus onClick={() => setDiscard(false)}>Keep editing</button>
        <button type="button" onClick={() => { if (blocked) acknowledge(latest); close(); }}>Discard changes</button>
      </div>
    </> : <>
      <h3>{title}</h3>
      <p>{plan.is_virtual ? "Original plan (provisional)" : "Original plan"}: {planInterval(plan.original_start, plan.original_end)}.</p>
      <p>Editing the current schedule leaves the original plan and recorded work unchanged.</p>
      <form onSubmit={save}>
        <fieldset disabled={pending || blocked}>
          <div className="plan-times">
            <PlanTimeField label="Start" value={start} change={value => { setStart(value); setScope(defaultScope); }} />
            <PlanTimeField label="End" value={end} change={setEnd} />
          </div>
          {seriesResize && <fieldset className="plan-scope">
            <legend>Duration change scope</legend>
            <label><input type="radio" name="duration-scope" checked={scope === "only_this"} onChange={() => setScope("only_this")} />This occurrence</label>
            <label><input type="radio" name="duration-scope" checked={scope === "all_future"} onChange={() => setScope("all_future")} />All future occurrences</label>
            {scope === "all_future" && <p>Change the series duration and this occurrence, not other saved overrides.</p>}
          </fieldset>}
          {series && startChanged && <p>Moving the start changes this occurrence only.</p>}
        </fieldset>
        <div className="plan-actions">
          {!blocked && <button type="submit" disabled={pending || (!startChanged && !endChanged) || (seriesResize && !scope)}>Save current schedule</button>}
          {blocked && <button type="button" disabled={pending} onClick={check}>Check saved schedule (read only)</button>}
          <button type="button" disabled={pending} onClick={cancel}>{blocked ? "Close" : "Cancel"}</button>
        </div>
      </form>
      {latest && <p role="status">Latest saved schedule: {planInterval(latest.start_time, latest.end_time)}. Your input has not been reapplied.</p>}
      {error && <p role="alert">{error}</p>}
      {pending && <p role="status">{blocked ? "Checking saved schedule…" : "Saving schedule…"}</p>}
    </>}
  </PlanDialog>;
}
