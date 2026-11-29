import { useRef, useState } from "react";
import { readDay } from "../reads";
import { localDay } from "../local-day";
import { createPlan, PlanRequestError, type PlanDraft, type SavedPlan } from "../plan-api";
import { PlanDialog, PlanSaved, PlanTimeField, usePlanDepartureGuard } from "../plan-shared";
import { planEndpoint, planInterval } from "../plan-times";
import type { Task } from "./data";

type Attempt = { intent: { start_time: string; end_time: string; task_id: string | null }; raw: string };
// Use Agenda's existing same-tab creation hold; verification reads never repeat the POST.
declare const planCreateSafety: {
  read(): Attempt | null; begin(draft: PlanDraft): Attempt;
  pending(attempt?: Attempt): boolean; settle(attempt: Attempt): void; clear(attempt: Attempt): void;
  acknowledges(saved: SavedPlan, attempt: Attempt): boolean; rejected(status: number): boolean;
  possibleMatches(rows: Awaited<ReturnType<typeof readDay>>["items"], attempt: Attempt): SavedPlan[];
  verificationMessage(matches: SavedPlan[]): string;
};

function wallTime(date: Date) {
  return `${localDay(date)}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function Schedule({ task, launcher, close, refresh }: {
  task: Task; launcher: HTMLButtonElement; close: () => void; refresh: () => void;
}) {
  const [defaults] = useState(() => {
    const now = new Date();
    const minutes = task.estimated_minutes && task.estimated_minutes > 0 ? task.estimated_minutes : 30;
    return { start: wallTime(now), end: wallTime(new Date(now.getTime() + minutes * 60000)) };
  });
  const [start, setStart] = useState(defaults.start);
  const [end, setEnd] = useState(defaults.end);
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");
  const [initial] = useState(() => {
    try { return { hold: planCreateSafety.read(), unavailable: false }; }
    catch { return { hold: null, unavailable: true }; }
  });
  const [hold, setHold] = useState(initial.hold);
  const [saved, setSaved] = useState<SavedPlan>();
  const [error, setError] = useState("");
  const [checked, setChecked] = useState<SavedPlan[]>();
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const dirty = Boolean(notes || tags || start !== defaults.start || end !== defaults.end);
  usePlanDepartureGuard(pending || (dirty && !hold && !saved));

  function cancel() {
    if (!lock.current && (hold || saved || !dirty || window.confirm("Discard unsaved schedule?"))) close();
  }
  return <PlanDialog title="Schedule session" launcher={launcher} cancel={cancel}>
    {error && <p role="alert">{error}</p>}
    {initial.unavailable ? <p role="alert">Plan safety storage is unavailable. No plan can be saved.</p>
      : saved ? <PlanSaved saved={saved} message="Schedule saved." close={close} />
      : hold ? <>
        <p>An earlier schedule save was not confirmed. Check the scheduled day before creating another plan.</p>
        <button type="button" disabled={pending} onClick={async () => {
          if (lock.current || planCreateSafety.pending(hold)) return;
          lock.current = true; setPending(true); setError(""); setChecked(undefined);
          try {
            const data = await readDay(localDay(new Date(hold.intent.start_time)), new AbortController().signal);
            setChecked(planCreateSafety.possibleMatches(data.items, hold));
          } catch { setError("Could not check the day. No write was sent."); }
          finally { lock.current = false; setPending(false); }
        }}>Check scheduled day (read only)</button>
        {checked && <div>
          <p role="status">{planCreateSafety.verificationMessage(checked)}</p>
          <ul>{checked.map(row => <li key={row.id}>{row.id} · {planInterval(row.start_time, row.end_time)}</li>)}</ul>
          <button type="button" disabled={pending} onClick={() => {
            if (lock.current || planCreateSafety.pending(hold)) return;
            try { planCreateSafety.clear(hold); refresh(); close(); }
            catch { setError("Could not clear this safety hold. Close and reopen to check the latest state."); }
          }}>Close and allow a new plan, not a retry</button>
        </div>}
      </> : <form onSubmit={async event => {
        event.preventDefault();
        if (lock.current || planCreateSafety.pending()) return;
        setError("");
        let draft: PlanDraft;
        try {
          draft = { start_time: planEndpoint(start), end_time: planEndpoint(end), task_id: task.id, notes, tags };
          if (Date.parse(draft.end_time) <= Date.parse(draft.start_time)) throw Error("End must be after Start.");
        } catch (failure) { setError((failure as Error).message); return; }
        let attempt: Attempt;
        try { attempt = planCreateSafety.begin(draft); }
        catch {
          try { setHold(planCreateSafety.read()); } catch { /* Storage may be unavailable. */ }
          setError("Could not start a new schedule safely. No write was sent."); return;
        }
        lock.current = true; setPending(true);
        try {
          let result: SavedPlan;
          try { result = await createPlan(draft); }
          finally { planCreateSafety.settle(attempt); }
          if (!planCreateSafety.acknowledges(result, attempt)) throw Error("Unrecognized schedule response.");
          setSaved(result);
          try { planCreateSafety.clear(attempt); } catch { setError("Schedule saved, but its safety hold could not be cleared."); }
          refresh();
        } catch (failure) {
          if (failure instanceof PlanRequestError && planCreateSafety.rejected(failure.status)) {
            try { planCreateSafety.clear(attempt); } catch { setHold(attempt); }
            setError(failure.message);
          } else {
            setHold(attempt);
            setError("Save not confirmed. The write will not be repeated.");
          }
        } finally { lock.current = false; setPending(false); }
      }}>
        <p>Attached to <strong>{task.title}</strong>. Scheduling does not record work.</p>
        <fieldset disabled={pending} className="td-fields">
          <PlanTimeField label="Start" value={start} change={setStart} />
          <PlanTimeField label="End" value={end} change={setEnd} />
          <label>Notes<textarea value={notes} onChange={e => setNotes(e.target.value)} /></label>
          <label>Tags<input value={tags} onChange={e => setTags(e.target.value)} /></label>
        </fieldset>
        <button type="submit" disabled={pending}>Save schedule</button>
      </form>}
    {!saved && <button type="button" disabled={pending} onClick={cancel}>Close schedule editor</button>}
  </PlanDialog>;
}
