import { useEffect, useRef, useState, type FormEvent } from "react";
import { PlanDialog, PlanSaved, PlanTimeField, usePlanDepartureGuard } from "../plan-shared";
import { planEndpoint, planInputTime, planInterval } from "../plan-times";
import type { SavedPlan } from "../plan-api";
import { useRead } from "../use-read";
import type { CalendarContext } from "./context";
import { clearTaskHold, createPlanningTask, markScheduled, planningPlanHeld, planningStatuses, planningTasks,
  readTaskHold, saveSlotPlan, type PlanningTask } from "./planning-api";
import type { SlotRecordingSeed } from "../work-recording";

const statusKey = "timetrace_calendar_preview_planning_status";
function initialStatus() {
  try {
    const preview = localStorage.getItem(statusKey);
    if (preview) return preview;
    const legacy = localStorage.getItem("timetrace_dashboard_status_filter") || "all";
    try {
      const custom = JSON.parse(localStorage.getItem("timetrace_dashboard_custom_filter") || "null");
      return typeof custom?.status === "string" && custom.status ? custom.status : legacy;
    } catch { return legacy; }
  } catch { return "all"; }
}

type Captured = { launcher: HTMLButtonElement; owner: CalendarContext };
type Intent = Captured & ({ mode: "task" } | { mode: "slot"; task: PlanningTask });
type Dialog = { launcher: HTMLButtonElement; close: () => void };

function slotStart(day: string) {
  const now = new Date();
  now.setMinutes(Math.floor(now.getMinutes() / 15) * 15, 0, 0);
  return `${day}${planInputTime(now.toISOString()).slice(10)}`;
}

function SlotOwner({ task, owner, launcher, close, saved, record, recordingBlocked, statusRead }: Dialog & {
  task: PlanningTask; owner: CalendarContext; saved: (plan: SavedPlan) => void;
  record: (seed: SlotRecordingSeed) => void; recordingBlocked: boolean; statusRead: () => void;
}) {
  const [initial] = useState(() => slotStart(owner.date));
  const [start, setStart] = useState(initial);
  const [discard, setDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState("");
  const [accepted, setAccepted] = useState<SavedPlan>();
  const lock = useRef(false);
  const estimate = task.estimated_minutes || 15;
  const minutes = estimate > 120 ? 30 : estimate;
  let interval: { start_time: string; end_time: string } | undefined;
  try {
    const start_time = planEndpoint(start);
    if (minutes > 0) interval = { start_time, end_time: new Date(Date.parse(start_time) + minutes * 60000).toISOString() };
  } catch { /* Native/editor validation rejects invalid local starts. */ }
  const elapsed = Boolean(interval && Date.parse(interval.end_time) <= Date.now());
  const dirty = !accepted && (start.length === 16 ? `${start}:00` : start) !== initial;
  const held = planningPlanHeld();
  usePlanDepartureGuard(pending || (dirty && !held));

  function cancel() {
    if (lock.current) return;
    if (discard) setDiscard(false);
    else if (dirty && !held) setDiscard(true);
    else close();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || accepted || discard || !interval) return;
    const { start_time, end_time } = interval;
    if (Date.parse(end_time) <= Date.now()) {
      if (recordingBlocked) { setError("Check the earlier recording before opening a new draft."); return; }
      record({ task: { id: task.id, title: task.title }, start: start_time, end: end_time, tags: task.tags || "" });
      return;
    }
    if (planningPlanHeld()) { setError("Plan save not confirmed. Close and use Plan session to check the saved day. No write was sent."); return; }
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const plan = await saveSlotPlan({ ...interval, task_id: task.id, tags: task.tags || "", notes: "" });
      setAccepted(plan);
      saved(plan);
      setOutcome(await markScheduled(task));
      statusRead();
    } catch (reason) {
      setError(planningPlanHeld()
        ? "Plan save not confirmed. Close and use Plan session to check the saved day. Task status was not changed."
        : (reason as Error).message);
    } finally { lock.current = false; setPending(false); }
  }
  return <PlanDialog launcher={launcher} title="Choose Calendar slot" cancel={cancel}>
    <h3>{task.title}</h3>
    {accepted ? pending ? <p role="status">Scheduled session saved. Checking task status…</p>
      : <PlanSaved saved={accepted} message={`Scheduled session saved. ${outcome}`} close={close} />
      : discard ? <div className="plan-actions">
        <p>Discard your selected slot?</p>
        <button type="button" autoFocus onClick={() => setDiscard(false)}>Keep editing</button>
        <button type="button" onClick={close}>Discard changes</button>
      </div> : <form onSubmit={submit}>
        <fieldset disabled={pending}>
          <PlanTimeField label="Slot start" value={start} change={setStart} />
          <p>{minutes} minutes from task estimate{estimate > 120 && " (estimates over two hours use 30 minutes)"}. Tags: {task.tags || "None"}.</p>
          {interval && <p>{planInterval(interval.start_time, interval.end_time)}</p>}
          <p>A slot that has not ended is scheduled first. An elapsed slot opens a draft for explicit review; it does not create a plan or change task status.</p>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        {held && <p>Use Plan session to check any unconfirmed plan before scheduling another slot.</p>}
        {pending && <p role="status">Saving scheduled session…</p>}
        <div className="plan-actions">
          <button type="submit" disabled={pending || !interval}>{elapsed ? "Open recording draft" : "Schedule task in this slot"}</button>
          <button type="button" disabled={pending} onClick={cancel}>{held ? "Close" : "Cancel"}</button>
        </div>
      </form>}
  </PlanDialog>;
}

function TaskCreator({ launcher, close, statuses, created }: Dialog & { statuses: string[]; created: () => void }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [estimate, setEstimate] = useState("15");
  const [status, setStatus] = useState("To Do");
  const [priority, setPriority] = useState("-");
  const [category, setCategory] = useState("work");
  const [discard, setDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<{ id: string; title: string }>();
  const [results, setResults] = useState<PlanningTask[]>();
  const [checking, setChecking] = useState(false);
  const [query, setQuery] = useState("");
  const lock = useRef(false);
  let hold: ReturnType<typeof readTaskHold> = null;
  let broken = false;
  try { hold = readTaskHold(); } catch { broken = true; }
  const dirty = Boolean(title || description || tags || estimate !== "15" || status !== "To Do" || priority !== "-" || category !== "work");
  usePlanDepartureGuard(pending || (!hold && !saved && dirty));
  function cancel() {
    if (lock.current) return;
    if (discard) setDiscard(false);
    else if (dirty && !saved && !hold && !broken) setDiscard(true);
    else close();
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || discard || !title.trim() || hold || broken || saved) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const task = await createPlanningTask({ title: title.trim(), description, tags, status, priority, category,
        estimated_minutes: estimate === "" ? null : Number(estimate), attachments: "", color: "auto", is_recurring: false,
        requires_session_review: true });
      setSaved(task);
      created();
    } catch (failure) { setError((failure as Error).message); }
    finally { lock.current = false; setPending(false); }
  }
  async function check() {
    if (lock.current || !hold) return;
    lock.current = true;
    setPending(true);
    setError("");
    setChecking(true);
    try { setResults(await planningTasks(JSON.stringify(["all", 0]), new AbortController().signal)); }
    catch { setError("Could not read the task list; nothing was repeated."); }
    finally { lock.current = false; setPending(false); setChecking(false); }
  }
  return <PlanDialog launcher={launcher} title="Create planning task" cancel={cancel}>
    {saved ? <>
      <p role="status">Task created. <a href={`/task-inspector/${encodeURIComponent(saved.id)}`} target="_blank" rel="noopener">{saved.title}</a></p>
      <button type="button" onClick={close}>Done</button>
    </> : broken ? <>
      <p role="alert">Task safety storage is unavailable or unreadable. No new task can be sent.</p>
      <button type="button" onClick={close}>Close</button>
    </> : hold && (!pending || checking) ? <>
      <p role="alert">Task creation was not confirmed. Review the task list before starting a new task. The submitted title was: {hold.title}.</p>
      <button type="button" disabled={pending} onClick={check}>Check task list (read only)</button>
      {results && <>
        <p>A list read does not prove which task, if any, the earlier request created. Quick-add syntax can change the saved title.</p>
        <label>Search checked tasks<input type="search" value={query} onChange={event => setQuery(event.currentTarget.value)} /></label>
        <ul className="calendar-checked-tasks">{[...results].sort((a,b) => b.created_at.localeCompare(a.created_at))
          .filter(task => task.title.toLowerCase().includes(query.trim().toLowerCase())).map(task => <li key={task.id}>
            <a href={`/task-inspector/${encodeURIComponent(task.id)}`} target="_blank" rel="noopener">{task.title} · {task.id.slice(-8)}</a>
          </li>)}</ul>
        <button type="button" disabled={pending} onClick={() => {
          if (!hold) return;
          try { clearTaskHold(hold); created(); close(); }
          catch { setError("The task safety hold could not be cleared."); }
        }}>Reviewed — allow a new task</button>
      </>}
      <button type="button" disabled={pending} onClick={close}>Close</button>
    </> : discard ? <div className="plan-actions">
      <p>Discard your new task draft?</p>
      <button type="button" autoFocus onClick={() => setDiscard(false)}>Keep editing</button>
      <button type="button" onClick={close}>Discard changes</button>
    </div> : <form onSubmit={submit}>
      <fieldset disabled={pending}>
        <label>Task title<input required value={title} onChange={event => setTitle(event.currentTarget.value)} /></label>
        <p>Title syntax such as [25m], #tag or an hourly quick-add keeps its normal meaning.</p>
        <label>Description<textarea value={description} onChange={event => setDescription(event.currentTarget.value)} /></label>
        <label>Default tags<input value={tags} onChange={event => setTags(event.currentTarget.value)} /></label>
        <div className="plan-times">
          <label>Estimate in minutes<input type="number" min="0" step="1" value={estimate} onChange={event => setEstimate(event.currentTarget.value)} /></label>
          <label>Status<select value={status} onChange={event => setStatus(event.currentTarget.value)}>
            {[...new Set(["To Do", ...statuses])].map(item => <option key={item}>{item}</option>)}
          </select></label>
          <label>Priority<select value={priority} onChange={event => setPriority(event.currentTarget.value)}>
            {["-", "low", "medium", "high"].map(item => <option key={item}>{item}</option>)}
          </select></label>
          <label>Category<select value={category} onChange={event => setCategory(event.currentTarget.value)}>
            <option value="">(Empty)</option>{["work", "family", "personal", "study"].map(item => <option key={item}>{item}</option>)}
          </select></label>
        </div>
      </fieldset>
      <div className="plan-actions">
        <button type="submit" disabled={pending || !title.trim()}>Create task</button>
        <button type="button" disabled={pending} onClick={cancel}>Cancel</button>
      </div>
    </form>}
    {pending && <p role="status">Working…</p>}
    {error && <p role="alert">{error}</p>}
  </PlanDialog>;
}

export function CalendarPlanning({ context, recordingBlocked, record, planSaved, tasksChanged }: {
  context: CalendarContext; recordingBlocked: boolean; record: (capture: Captured, seed: SlotRecordingSeed) => void;
  planSaved: (owner: CalendarContext, plan: SavedPlan) => void; tasksChanged: () => void;
}) {
  const [started, setStarted] = useState(false);
  const [status, setStatus] = useState(initialStatus);
  const [query, setQuery] = useState("");
  const [version, setVersion] = useState(0);
  const [intent, setIntent] = useState<Intent>();
  const summary = useRef<HTMLElement>(null);
  const close = () => {
    setIntent(undefined);
    requestAnimationFrame(() => {
      if (!intent?.launcher.isConnected || intent.launcher.disabled || !intent.launcher.getClientRects().length) summary.current?.focus();
    });
  };
  return <details className="panel calendar-planning" onToggle={event => { if (event.currentTarget.open) setStarted(true); }}>
    <summary ref={summary}>Planning tasks</summary>
    {started && <PlanningCards {...{ status, query, version, setQuery }} refresh={() => setVersion(n => n + 1)} changeStatus={value => {
      setStatus(value);
      try { localStorage.setItem(statusKey, value); } catch { /* The current tab still owns the filter. */ }
    }} create={launcher => setIntent({ launcher, owner: context, mode: "task" })}
      choose={(task, launcher) => setIntent({ launcher, owner: context, mode: "slot", task })}
      dialog={statuses => intent?.mode === "task" ? <TaskCreator launcher={intent.launcher} close={close} statuses={statuses}
        created={() => { setVersion(n => n + 1); tasksChanged(); }} /> : intent?.mode === "slot" ? <SlotOwner {...intent} close={close}
        recordingBlocked={recordingBlocked} saved={plan => planSaved(intent.owner, plan)} statusRead={() => setVersion(n => n + 1)}
        record={seed => { setIntent(undefined); record(intent, seed); }} /> : null} />}
  </details>;
}

function PlanningCards({ status, query, version, setQuery, refresh, changeStatus, create, choose, dialog }: {
  status: string; query: string; version: number; setQuery: (query: string) => void; refresh: () => void;
  changeStatus: (status: string) => void; create: (launcher: HTMLButtonElement) => void;
  choose: (task: PlanningTask, launcher: HTMLButtonElement) => void; dialog: (statuses: string[]) => React.ReactNode;
}) {
  const tasks = useRead(planningTasks, JSON.stringify([status, version]));
  const statuses = useRead(planningStatuses, "calendar-planning");
  const names = statuses.read.status === "ready" ? statuses.read.data : [];
  const choices = new Map([["all", "All"], ["hide_completed", "Active"], ...names.map(name => [name, name] as const)]);
  if (!choices.has(status)) choices.set(status, `${status} (unavailable)`);
  const [lastReady, retain] = useState<{ status: string; rows: PlanningTask[] }>();
  const fresh = tasks.read.status === "ready" ? tasks.read.data : undefined;
  useEffect(() => { if (fresh) retain({ status, rows: fresh }); }, [fresh, status]);
  const previous = lastReady?.status === status ? lastReady.rows : undefined;
  const rows = (fresh ?? previous ?? []).filter(row => row.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <>
    <div className="calendar-filters">
      <label>Planning status<select value={status} onChange={event => changeStatus(event.currentTarget.value)}>
        {[...choices].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Find a planning task<input type="search" value={query} onChange={event => setQuery(event.currentTarget.value)} /></label>
      <button type="button" onClick={event => create(event.currentTarget)}>+ Task</button>
      <button type="button" onClick={refresh}>Refresh tasks</button>
    </div>
    {statuses.read.status === "failed" && <p role="alert">Could not load configured statuses. <button type="button" onClick={statuses.retry}>Retry statuses</button></p>}
    {tasks.read.status === "loading" ? <p role="status">Loading planning tasks…</p> : tasks.read.status === "failed" ?
      <p role="alert">Could not load planning tasks.{previous && " Previous results are shown without slot actions."} <button type="button" onClick={tasks.retry}>Retry planning tasks</button></p>
      : <p role="status">{rows.length ? `${rows.length} ${rows.length === 1 ? "task" : "tasks"}` : "No matching planning tasks."}</p>}
    <ul className="calendar-task-cards">{rows.map(task => <li key={task.id}>
      <a href={`/task-inspector/${encodeURIComponent(task.id)}`} target="_blank" rel="noopener"><strong>{task.title}</strong> · {task.id.slice(-8)}</a>
      <span>{task.status} · {task.estimated_minutes || 15} min · {task.category || "No category"}{task.priority !== "-" && ` · ${task.priority}`}</span>
      {task.description && <span>{task.description}</span>}
      {task.tags && <span>{task.tags}</span>}
      {task.is_recurring && <span>Recurring task</span>}
      {(task.next_occurrence_date || task.assigned_date) && <span>Target: {task.next_occurrence_date || task.assigned_date}</span>}
      {task.parent_id && <a href={`/task-inspector/${encodeURIComponent(task.parent_id)}`} target="_blank" rel="noopener">Open parent task</a>}
      <button type="button" disabled={!fresh} onClick={event => choose(task, event.currentTarget)}>Choose slot for {task.title}</button>
    </li>)}</ul>
    {dialog(names)}
  </>;
}
