import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPlan, findPlanTasks, PlanRequestError, type PlanDraft, type SavedPlan } from "./plan-api";
import { PlanPublicationNotice } from "./google/plan-notice";
import { PlanDialog, PlanSaved, PlanTimeField, usePlanDepartureGuard } from "./plan-shared";
import { planEndpoint, planInputTime, planInterval } from "./plan-times";
import { localDay } from "./local-day";
import { readDay } from "./reads";
import { useRead } from "./use-read";
import { CalendarTagsField, CalendarTimeControls, readCalendarTaskTags, submitCalendarDraft } from "./calendar/draft-fields";
import { CalendarTimeField } from "./calendar/time-field";
import { findCalendarDraftTasks } from "./calendar/draft-task-suggestions";

type CreateAttempt = {
  raw: string;
  intent: { start_time: string; end_time: string; task_id: string | null };
};

// Loaded on both Agenda pages, before their respective editors.
declare const planCreateSafety: {
  read(): CreateAttempt | null;
  begin(fields: PlanDraft): CreateAttempt;
  pending(attempt?: CreateAttempt): boolean;
  settle(attempt: CreateAttempt): void;
  clear(attempt: CreateAttempt): void;
  acknowledges(saved: unknown, attempt: CreateAttempt): boolean;
  rejected(status: number): boolean;
  possibleMatches(rows: Awaited<ReturnType<typeof readDay>>["items"], attempt: CreateAttempt): SavedPlan[];
  verificationMessage(matches: SavedPlan[]): string;
};

export function planCreatePending() { return planCreateSafety.pending(); }

function TaskPicker({ select, suggest = false, popup = false }: {
  select: (task: { id: string; title: string }) => void; suggest?: boolean; popup?: boolean;
}) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const { read, retry } = useRead(suggest ? findCalendarDraftTasks : findPlanTasks, query.trim(), 200);
  return <div className="plan-picker">
    <label>Find a task<input data-draft-task-search ref={search} type="search" value={query} maxLength={200}
      placeholder={popup ? "Search by task title" : undefined} onChange={e => setQuery(e.target.value)} /></label>
    {read.status === "loading" && <p role="status">Loading tasks…</p>}
    {read.status === "failed" && <p role="alert">Could not load tasks. <button type="button" onClick={event => {
      // Move focus before Retry disappears; the response does not own focus.
      if (document.activeElement === event.currentTarget) search.current?.focus();
      retry();
    }}>Retry tasks</button></p>}
    {read.status === "ready" && (read.data.suggestions.length === 0 ? <p>No matching tasks.</p> :
      <>
        {popup && !query.trim() && <p className="plan-task-suggestions-label">Suggested tasks</p>}
        <ul aria-label={suggest && !query.trim() ? "Suggested tasks" : "Tasks for this plan"}>{read.data.suggestions.map(task => <li key={task.id}>
          <button type="button" onClick={() => select(task)}>
            {popup ? <><span><strong>{task.title}</strong>{task.parent_title && <small>{task.parent_title}</small>}</span>
              <span aria-hidden="true">›</span></> : <>{task.title}{task.parent_title && ` · ${task.parent_title}`} · {task.id.slice(-8)}</>}
          </button>
        </li>)}</ul>
      </>)}
  </div>;
}

type PlanTask = { id: string; title: string };
export type CreateDraftTask = (launcher: HTMLButtonElement, attach: (task: PlanTask) => void) => void;
export type PlanAttachment = {
  task?: PlanTask;
  start: string;
  end: string;
  attach: (task?: PlanTask, fields?: { tags?: string; end?: string }) => void;
};

type CreateOptions = {
  title: string;
  seed: { start: string; end: string; tags: string; task: PlanTask };
  attachment: (draft: PlanAttachment) => ReactNode;
};

export function PlanCreate({ day, launcher, close, acknowledge, options, defaultMinutes, interval, createDraftTask, fallbackFocus }: {
  day: string; launcher: HTMLButtonElement; close: () => void; acknowledge: (saved?: SavedPlan) => void;
  options?: CreateOptions;
  defaultMinutes?: number;
  interval?: { start: string; end: string };
  createDraftTask?: CreateDraftTask;
  fallbackFocus?: () => HTMLElement | null;
}) {
  const initialStart = options?.seed.start ?? (interval ? planInputTime(interval.start) : `${day}T09:00`);
  const initialEnd = options?.seed.end ?? (interval ? planInputTime(interval.end) : defaultMinutes === undefined ? `${day}T10:00`
    : planInputTime(new Date(+new Date(initialStart) + defaultMinutes * 60_000).toISOString()).slice(0, 16));
  const initialTags = options?.seed.tags ?? "";
  const initialTask = options?.seed.task;
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(initialEnd);
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState(initialTags);
  const [task, setTask] = useState(initialTask);
  // Keep the editor's native fields and task-picker owner stable if the phone rotates while editing.
  const [phone] = useState(() => matchMedia("(max-width: 44rem)").matches);
  const [chooseTask, setChooseTask] = useState(Boolean(createDraftTask) && !phone);
  const [loadingTags, setLoadingTags] = useState(false);
  const taskToggle = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<SavedPlan>();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const [initialHold] = useState(() => {
    try { return { attempt: planCreateSafety.read(), broken: false }; }
    catch { return { attempt: null, broken: true }; }
  });
  const [hold, setHold] = useState<CreateAttempt | null>(initialHold.attempt);
  const [checked, setChecked] = useState<SavedPlan[] | null>(null);
  const dirty = Boolean(notes || task?.id !== initialTask?.id || tags !== initialTags || start !== initialStart || end !== initialEnd);
  function attach(next?: PlanTask, fields?: { tags?: string; end?: string }) {
    setTask(next);
    if (fields?.tags !== undefined) setTags(fields.tags);
    if (fields?.end !== undefined) setEnd(fields.end);
  }
  usePlanDepartureGuard(pending || (dirty && !saved && !hold));

  function cancel() {
    if (lock.current) return;
    if (confirmDiscard) setConfirmDiscard(false);
    else if (dirty && !saved && !hold) setConfirmDiscard(true);
    else close();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (lock.current || loadingTags || planCreatePending() || hold || saved || confirmDiscard || initialHold.broken) return;
    let draft: PlanDraft;
    try {
      draft = { start_time: planEndpoint(start, interval?.start), end_time: planEndpoint(end, interval?.end), task_id: task?.id ?? null, notes, tags };
      if (Date.parse(draft.end_time) <= Date.parse(draft.start_time)) throw Error("End must be after Start.");
    } catch (failure) {
      setError((failure as Error).message || "Could not prepare the plan.");
      return;
    }
    let attempt: CreateAttempt;
    try { attempt = planCreateSafety.begin(draft); }
    catch { setError("Could not save the safety hold. No plan was sent. Close and reopen Plan session to check for an earlier save."); return; }
    lock.current = true;
    setPending(true);
    setError("");
    let accepted: SavedPlan;
    try {
      try {
        accepted = await createPlan(draft);
        if (!planCreateSafety.acknowledges(accepted, attempt)) throw Error("Unrecognized created plan response.");
      } finally {
        planCreateSafety.settle(attempt);
      }
    } catch (failure) {
      if (!(failure instanceof PlanRequestError) || !planCreateSafety.rejected(failure.status)) {
        setHold(attempt);
        setError("Save not confirmed. Check the scheduled day before starting another plan. The write will not be repeated.");
      } else {
        try { planCreateSafety.clear(attempt); setError(failure.message); }
        catch {
          setHold(attempt);
          setError(`${failure.message} The plan-create safety hold could not be cleared.`);
        }
      }
      return;
    } finally {
      lock.current = false;
      setPending(false);
    }
    setSaved(accepted);
    try { planCreateSafety.clear(attempt); }
    catch { setError("Schedule saved, but its safety hold could not be cleared."); }
    acknowledge(accepted);
  }

  async function check() {
    if (!hold || lock.current || planCreateSafety.pending(hold)) return;
    lock.current = true;
    setPending(true);
    setError("");
    setChecked(null);
    try {
      const day = localDay(new Date(hold.intent.start_time));
      const agenda = await readDay(day, new AbortController().signal);
      setChecked(planCreateSafety.possibleMatches(agenda.items, hold));
      acknowledge();
    } catch { setError("Could not check the day. No write was sent."); }
    finally { lock.current = false; setPending(false); }
  }

  async function pickTask(value: PlanTask) {
    if (loadingTags) return;
    if (createDraftTask && !tags.trim()) {
      setLoadingTags(true);
      try {
        const defaults = await readCalendarTaskTags(value.id);
        setTags(current => current.trim() ? current : defaults);
      } catch (failure) { setError((failure as Error).message); }
      finally { setLoadingTags(false); }
    }
    setTask(value);
    setChooseTask(false);
    if (!phone) requestAnimationFrame(() => taskToggle.current?.focus());
  }

  return <><PlanDialog title={options?.title ?? "Plan session"} launcher={launcher} cancel={cancel} fallbackFocus={fallbackFocus}
    initialFocus={createDraftTask && !options && !phone ? "[data-draft-task-search]" : undefined}>
    {initialHold.broken ? <>
      <p role="alert">Plan-create safety storage is unavailable or unreadable. No new plan can be saved.</p>
      <button type="button" onClick={close}>Close</button>
    </> : saved ? <PlanSaved saved={saved} message="Schedule saved." close={close} /> : hold ? <>
      <p>An earlier save was not confirmed. Check the day for {planInterval(hold.intent.start_time, hold.intent.end_time)}.</p>
      <div className="plan-actions">
        <button type="button" disabled={pending} onClick={check}>Check scheduled day (read only)</button>
        <button type="button" disabled={pending} onClick={close}>Close</button>
      </div>
      {checked && <>
        <p role="status">{planCreateSafety.verificationMessage(checked)}</p>
        {!!checked.length && <ul>{checked.map(row => <li key={row.id}>{row.id} · {planInterval(row.start_time, row.end_time)}{row.notes && ` · ${row.notes}`}</li>)}</ul>}
        <button type="button" disabled={pending} onClick={() => {
          if (lock.current || planCreateSafety.pending(hold)) return;
          try { planCreateSafety.clear(hold); }
          catch { setError("Could not clear this safety hold. Close and reopen Plan session to check the latest state."); return; }
          close();
        }}>Close and allow a new plan, not a retry</button>
      </>}
    </> : confirmDiscard ? <>
      <p>Discard unsaved plan changes?</p>
      <div className="plan-actions">
        <button type="button" autoFocus onClick={() => setConfirmDiscard(false)}>Keep editing</button>
        <button type="button" onClick={close}>Discard changes</button>
      </div>
    </> : <form onSubmit={save} onKeyDown={createDraftTask ? submitCalendarDraft : undefined}>
      <p>Scheduling time does not record work.</p>
      <fieldset disabled={pending || loadingTags}>
        <div className="plan-times">
          {createDraftTask && !phone ? <>
            <CalendarTimeField label="Start" value={start} change={setStart} />
            <CalendarTimeField label="End" value={end} change={setEnd} />
          </> : <>
            <PlanTimeField label="Start" value={start} change={setStart} />
            <PlanTimeField label="End" value={end} change={setEnd} />
          </>}
        </div>
        {createDraftTask && <CalendarTimeControls start={start} end={end} update={(from, to) => { setStart(from); setEnd(to); }} />}
        {options ? options.attachment({ task, start, end, attach }) : <>
          <div className="plan-actions">
            <span>Task: {task?.title ?? "No task"}</span>
            <button type="button" ref={taskToggle} aria-haspopup={phone ? "dialog" : undefined}
              aria-expanded={chooseTask} onClick={() => setChooseTask(value => !value)}>{chooseTask && !phone ? "Hide task search" : "Choose a task"}</button>
            {task && <button type="button" onClick={() => setTask(undefined)}>Use no task</button>}
            {createDraftTask && <button type="button" onClick={event => createDraftTask(event.currentTarget, value => {
              setTask(value); setChooseTask(false);
            })}>Create and attach task</button>}
          </div>
          {chooseTask && !phone && <TaskPicker suggest={Boolean(createDraftTask)} select={pickTask} />}
        </>}
        {createDraftTask ? <CalendarTagsField value={tags} change={setTags} known={initialTags.split(/\s+/).filter(Boolean)} />
          : <label>Tags<input value={tags} onChange={e => setTags(e.target.value)} /></label>}
        <label>Plan notes<textarea value={notes} onChange={e => setNotes(e.target.value)} /></label>
        <PlanPublicationNotice />
        <div className="plan-actions">
          <button type="submit">Add to schedule</button>
          <button type="button" onClick={cancel}>Cancel</button>
        </div>
      </fieldset>
    </form>}
    {loadingTags && <p role="status">Reading task defaults…</p>}
    {pending && <p role="status">{hold ? "Checking the scheduled day…" : "Saving schedule…"}</p>}
    {error && <p role="alert">{error}</p>}
  </PlanDialog>
  {phone && chooseTask && taskToggle.current && <PlanDialog title="Choose a task" className="plan-task-dialog"
    launcher={taskToggle.current} initialFocus="[data-draft-task-search]" cancel={() => { if (!loadingTags) setChooseTask(false); }}>
    <fieldset disabled={loadingTags}>
      <TaskPicker suggest popup select={pickTask} />
      <button type="button" onClick={() => setChooseTask(false)}>Cancel task selection</button>
    </fieldset>
    {loadingTags && <p role="status">Reading task defaults…</p>}
  </PlanDialog>}</>;
}
