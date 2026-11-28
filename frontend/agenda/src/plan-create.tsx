import { useRef, useState, type FormEvent } from "react";
import { createPlan, findPlanTasks, unconfirmed, type PlanDraft, type SavedPlan } from "./plan-api";
import { PlanDialog, PlanSaved, PlanTimeField, usePlanDepartureGuard } from "./plan-shared";
import { planEndpoint, planInterval } from "./plan-times";
import { localDay } from "./local-day";
import { readDay } from "./reads";
import { useRead } from "./use-read";

const createKey = "timetrace_react_plan_create_attempt";
type CreateAttempt = Pick<PlanDraft, "start_time" | "end_time" | "task_id">;

function TaskPicker({ select }: { select: (task: { id: string; title: string }) => void }) {
  const [query, setQuery] = useState("");
  const { read, retry } = useRead(findPlanTasks, query.trim(), 200);
  return <div className="plan-picker">
    <label>Find a task<input type="search" value={query} maxLength={200} onChange={e => setQuery(e.target.value)} /></label>
    {read.status === "loading" && <p role="status">Loading tasks…</p>}
    {read.status === "failed" && <p role="alert">Could not load tasks. <button type="button" onClick={retry}>Retry tasks</button></p>}
    {read.status === "ready" && (read.data.suggestions.length === 0 ? <p>No matching tasks.</p> :
      <ul aria-label="Tasks for this plan">{read.data.suggestions.map(task => <li key={task.id}>
        <button type="button" onClick={() => select(task)}>
          {task.title}{task.parent_title && ` · ${task.parent_title}`} · {task.id.slice(-8)}
        </button>
      </li>)}</ul>)}
  </div>;
}

export function PlanCreate({ day, launcher, close, acknowledge }: {
  day: string; launcher: HTMLButtonElement; close: () => void; acknowledge: (saved?: SavedPlan) => void;
}) {
  const [start, setStart] = useState(`${day}T09:00`);
  const [end, setEnd] = useState(`${day}T10:00`);
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");
  const [task, setTask] = useState<{ id: string; title: string }>();
  const [chooseTask, setChooseTask] = useState(false);
  const taskToggle = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<SavedPlan>();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const [initialHold] = useState(() => {
    try {
      const raw = sessionStorage.getItem(createKey);
      if (raw === null) return { draft: null, broken: false };
      const draft = JSON.parse(raw) as CreateAttempt | null;
      if (!draft || !Number.isFinite(Date.parse(draft.start_time)) || !Number.isFinite(Date.parse(draft.end_time))) {
        throw Error("Unreadable draft");
      }
      return { draft, broken: false };
    } catch { return { draft: null, broken: true }; }
  });
  const [hold, setHold] = useState<CreateAttempt | null>(initialHold.draft);
  const [checked, setChecked] = useState<SavedPlan[] | null>(null);
  const dirty = Boolean(task || notes || tags || start !== `${day}T09:00` || end !== `${day}T10:00`);
  usePlanDepartureGuard(pending || (dirty && !saved && !hold));

  function cancel() {
    if (lock.current) return;
    if (confirmDiscard) setConfirmDiscard(false);
    else if (dirty && !saved && !hold) setConfirmDiscard(true);
    else close();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (lock.current || hold || saved || confirmDiscard || initialHold.broken) return;
    let draft: PlanDraft;
    try {
      draft = { start_time: planEndpoint(start), end_time: planEndpoint(end), task_id: task?.id ?? null, notes, tags };
      if (Date.parse(draft.end_time) <= Date.parse(draft.start_time)) throw Error("End must be after Start.");
    } catch (failure) {
      setError((failure as Error).message || "Could not prepare the plan.");
      return;
    }
    const { start_time, end_time, task_id } = draft;
    const attempt: CreateAttempt = { start_time, end_time, task_id };
    try {
      if (sessionStorage.getItem(createKey) !== null) throw Error("Existing attempt");
      sessionStorage.setItem(createKey, JSON.stringify(attempt));
    } catch { setError("Could not save the safety hold. No plan was sent."); return; }
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const accepted = await createPlan(draft);
      setSaved(accepted);
      acknowledge(accepted);
      try { sessionStorage.removeItem(createKey); }
      catch { setError("Schedule saved, but its safety hold could not be cleared."); }
    } catch (failure) {
      if (unconfirmed(failure)) {
        setHold(attempt);
        setError("Save not confirmed. Check the scheduled day before starting another plan. The write will not be repeated.");
      } else {
        try { sessionStorage.removeItem(createKey); }
        catch { setHold(attempt); }
        setError((failure as Error).message);
      }
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  async function check() {
    if (!hold || lock.current) return;
    lock.current = true;
    setPending(true);
    setError("");
    setChecked(null);
    try {
      const day = localDay(new Date(hold.start_time));
      const agenda = await readDay(day, new AbortController().signal);
      setChecked(agenda.items.filter((row): row is SavedPlan => row.kind === "scheduled_session" && !row.is_virtual &&
        Date.parse(row.original_start) === Date.parse(hold.start_time) &&
        Date.parse(row.original_end) === Date.parse(hold.end_time) && (row.task_id ?? null) === (hold.task_id ?? null)));
      acknowledge();
    } catch { setError("Could not check the day. No write was sent."); }
    finally { lock.current = false; setPending(false); }
  }

  return <PlanDialog title="Plan session" launcher={launcher} cancel={cancel}>
    {initialHold.broken ? <>
      <p role="alert">Plan-create safety storage is unavailable or unreadable. No new plan can be saved.</p>
      <button type="button" onClick={close}>Close</button>
    </> : saved ? <PlanSaved saved={saved} message="Schedule saved." close={close} /> : hold ? <>
      <p>An earlier save was not confirmed. Check the day for {planInterval(hold.start_time, hold.end_time)}.</p>
      <div className="plan-actions">
        <button type="button" disabled={pending} onClick={check}>Check scheduled day (read only)</button>
        <button type="button" disabled={pending} onClick={close}>Close</button>
      </div>
      {checked && <>
        <p role="status">{checked.length ? "Review possible matches before planning again." : "No visible plan with those original times and task was found. This does not prove the earlier save did not happen."}</p>
        {!!checked.length && <ul>{checked.map(row => <li key={row.id}>{row.id} · {planInterval(row.start_time, row.end_time)}{row.notes && ` · ${row.notes}`}</li>)}</ul>}
        <button type="button" disabled={pending} onClick={() => {
          try { sessionStorage.removeItem(createKey); }
          catch { setError("Could not clear the safety hold."); return; }
          close();
        }}>Close and allow a new plan, not a retry</button>
      </>}
    </> : confirmDiscard ? <>
      <p>Discard unsaved plan changes?</p>
      <div className="plan-actions">
        <button type="button" autoFocus onClick={() => setConfirmDiscard(false)}>Keep editing</button>
        <button type="button" onClick={close}>Discard changes</button>
      </div>
    </> : <form onSubmit={save}>
      <p>Scheduling time does not record work.</p>
      <fieldset disabled={pending}>
        <div className="plan-times">
          <PlanTimeField label="Start" value={start} change={setStart} />
          <PlanTimeField label="End" value={end} change={setEnd} />
        </div>
        <div className="plan-actions">
          <span>Task: {task?.title ?? "No task"}</span>
          <button type="button" ref={taskToggle} aria-expanded={chooseTask} onClick={() => setChooseTask(value => !value)}>{chooseTask ? "Hide task search" : "Choose a task"}</button>
          {task && <button type="button" onClick={() => setTask(undefined)}>Use no task</button>}
        </div>
        {chooseTask && <TaskPicker select={value => {
          setTask(value); setChooseTask(false); taskToggle.current?.focus();
        }} />}
        <label>Tags<input value={tags} onChange={e => setTags(e.target.value)} /></label>
        <label>Plan notes<textarea value={notes} onChange={e => setNotes(e.target.value)} /></label>
        <div className="plan-actions">
          <button type="submit">Add to schedule</button>
          <button type="button" onClick={cancel}>Cancel</button>
        </div>
      </fieldset>
    </form>}
    {pending && <p role="status">{hold ? "Checking the scheduled day…" : "Saving schedule…"}</p>}
    {error && <p role="alert">{error}</p>}
  </PlanDialog>;
}
