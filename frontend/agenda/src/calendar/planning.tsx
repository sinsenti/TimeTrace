import { useEffect, useImperativeHandle, useRef, useState, type FormEvent, type RefObject } from "react";
import { hostedNativePlanning, taskManagementAvailable } from "../hosted-workspace";
import { Draggable } from "@fullcalendar/interaction";
import { PlanPublicationNotice } from "../google/plan-notice";
import { useGoogle } from "../google/state";
import { calendarTaskDrop, planningEstimateMinutes } from "./task-drop";
import { PlanDialog, usePlanDepartureGuard } from "../plan-shared";
import { CalendarTimeField } from "./time-field";
import { planEndpoint, planInputTime, planInterval } from "../plan-times";
import type { SavedPlan } from "../plan-api";
import { useRead } from "../use-read";
import { calendarHref, type CalendarContext } from "./context";
import { previewRoutes } from "../preview-routes";
import { taskDetailHref } from "../task-detail/context";
import { categories, emptyFilter, matches, priorities, type Filter } from "../tasks/model";
import { clearTaskHold, createPlanningTask, planningPlanHeld, planningStatuses, planningTasks,
  readTaskHold, schedulePlanningTask, type PlanningTask } from "./planning-api";
import type { SlotRecordingSeed } from "../work-recording";
import { taskPaint, type CalendarColorPreferences } from "./colors";
import { localDay } from "../local-day";
import { planningDateCue, planningOpen } from "./planning-cues";
import { StatusTabEditor, useCalendarStatusTabs } from "./status-tabs";
import { TaskEditor } from "../tasks/editor";
import { CompletionDialog } from "../tasks/completion";
import type { Policy } from "../tasks/api";
import "../tasks/page.css";

const stackedPlanning = "(max-width: 50rem)";

const statusKey = "timetrace_calendar_preview_planning_status";
const filterKey = "timetrace_calendar_planning_filters";
type PlanningFilter = Filter & { title: string };
const estimateOperators = { "": "Any estimate", lt: "Less than", lte: "At most", eq: "Exactly", gte: "At least" };
function normalizedFilter(raw: Partial<PlanningFilter> | null, status: string): PlanningFilter {
  return {
    status: typeof raw?.status === "string" && raw.status ? raw.status : status,
    title: typeof raw?.title === "string" ? raw.title : "",
    query: typeof raw?.query === "string" ? raw.query : "",
    category: typeof raw?.category === "string" && raw.category ? raw.category : "all",
    priority: raw?.priority && priorities.includes(raw.priority) ? raw.priority : "all",
    estOp: raw?.estOp && Object.hasOwn(estimateOperators, raw.estOp) ? raw.estOp : "",
    estMins: typeof raw?.estMins === "number" && Number.isFinite(raw.estMins) && raw.estMins > 0 ? raw.estMins : 30,
  };
}
function initialPlanningFilter(): PlanningFilter {
  let status = "all";
  try {
    status = localStorage.getItem("timetrace_dashboard_status_filter") || status;
    const preview = localStorage.getItem(statusKey);
    const saved = normalizedFilter(JSON.parse(localStorage.getItem("timetrace_dashboard_custom_filter") || "null"), preview || status);
    const stored = JSON.parse(localStorage.getItem(filterKey) || "null");
    return stored ? normalizedFilter(stored, preview || saved.status) : { ...saved, status: preview || saved.status };
  } catch { return normalizedFilter(null, status); }
}
function scopedPlanningFilter(value: string | undefined, fallback: PlanningFilter) {
  if (!value) return fallback;
  try { return normalizedFilter(JSON.parse(value), fallback.status); }
  catch { return fallback; }
}

type Captured = { launcher: HTMLButtonElement; owner: CalendarContext };
type RecordingCapture = Captured & { dropped?: true };
type Intent = Captured & ({ mode: "task"; taskId?: string; recover?: boolean } | { mode: "slot"; task: PlanningTask; droppedStart?: string });
export type PlanningDrop = (card: HTMLElement, date: Date) => void;
type Dialog = { launcher: HTMLButtonElement; close: () => void };

function slotStart(day: string) {
  const now = new Date();
  now.setMinutes(Math.floor(now.getMinutes() / 15) * 15, 0, 0);
  return `${day}${planInputTime(now.toISOString()).slice(10)}`;
}

function SlotOwner({ task, owner, launcher, close, saved, record, recordingBlocked, statusRead, droppedStart }: Dialog & {
  task: PlanningTask; owner: CalendarContext; saved: (plan: SavedPlan, outcome: string) => void; droppedStart?: string;
  record: (seed: SlotRecordingSeed) => void; recordingBlocked: boolean; statusRead: () => void;
}) {
  const [initial] = useState(() => droppedStart ? planInputTime(droppedStart) : slotStart(owner.date));
  const [start, setStart] = useState(initial);
  const [discard, setDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const estimate = task.estimated_minutes || 15;
  const minutes = planningEstimateMinutes(estimate);
  let interval: { start_time: string; end_time: string } | undefined;
  try {
    const start_time = planEndpoint(start, droppedStart);
    if (minutes > 0) interval = { start_time, end_time: new Date(Date.parse(start_time) + minutes * 60000).toISOString() };
  } catch { /* Native/editor validation rejects invalid local starts. */ }
  const elapsed = Boolean(interval && Date.parse(interval.end_time) <= Date.now());
  const dirty = (start.length === 16 ? `${start}:00` : start) !== initial;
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
    if (lock.current || discard || !interval) return;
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
      const { plan, outcome } = await schedulePlanningTask(task, interval);
      saved(plan, outcome);
      statusRead();
      close();
    } catch (reason) {
      setError(planningPlanHeld()
        ? "Plan save not confirmed. Close and use Plan session to check the saved day. Task status was not changed."
        : (reason as Error).message);
    } finally { lock.current = false; setPending(false); }
  }
  return <PlanDialog launcher={launcher} title="Choose Calendar slot" cancel={cancel}>
    <h3>{task.title}</h3>
    {discard ? <div className="plan-actions">
        <p>Discard your selected slot?</p>
        <button type="button" autoFocus onClick={() => setDiscard(false)}>Keep editing</button>
        <button type="button" onClick={close}>Discard changes</button>
      </div> : <form onSubmit={submit}>
        <fieldset disabled={pending}>
          <CalendarTimeField label="Slot start" value={start} change={setStart} />
          <p>{minutes} minutes from task estimate{estimate > 120 && " (estimates over two hours use 30 minutes)"}. Tags: {task.tags || "None"}.</p>
          {interval && <p>{planInterval(interval.start_time, interval.end_time)}</p>}
          <p>A slot that has not ended is scheduled first. An elapsed slot opens a draft for explicit review; it does not create a plan or change task status.</p>
          {!elapsed && <PlanPublicationNotice />}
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

export function CalendarTaskCreator({ launcher, close, statuses, created, returnTo }: Dialog & {
  statuses: string[]; created: (task?: { id: string; title: string }) => void; returnTo?: string;
}) {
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
      created(task);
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
      <p role="status">{returnTo ? <>Task created. <a href={taskDetailHref(saved.id, returnTo)}>{saved.title}</a></>
        : <>Task created and attached to the draft. The selected time is not saved yet.</>}</p>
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
            {returnTo ? <a href={taskDetailHref(task.id, returnTo)}>{task.title} · {task.id.slice(-8)}</a>
              : <>{task.title} · {task.id.slice(-8)}</>}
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
        {!returnTo && <p>This does not save the selected time. The task stays saved if you cancel this draft. Hourly title syntax can create a separate plan.</p>}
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

export function CalendarPlanning({ context, colors, tasksRead, updateFilters, recordingBlocked, record, planSaved, tasksChanged, canDrop, drop, taskVersion, settings, newTaskRequest }: {
  colors: CalendarColorPreferences; tasksRead: (status: string, rows: PlanningTask[]) => void;
  context: CalendarContext; updateFilters: (value: string) => void; recordingBlocked: boolean;
  record: (capture: RecordingCapture, seed: SlotRecordingSeed) => void;
  planSaved: (owner: CalendarContext, plan: SavedPlan, outcome: string) => void; tasksChanged: () => void;
  canDrop: boolean; drop: RefObject<PlanningDrop | null>; taskVersion: number;
  newTaskRequest: number;
  settings: Pick<ReturnType<typeof getUserSettings>, "hideLeftSidebar" | "lastHideLeftSidebar">;
}) {
  const [stacked, setStacked] = useState(() => matchMedia(stackedPlanning).matches);
  const [choice, setChoice] = useState<boolean>();
  const open = choice ?? planningOpen(settings.hideLeftSidebar, settings.lastHideLeftSidebar, stacked, Boolean(context.planning));
  const [started, setStarted] = useState(open);
  const panel = useRef<HTMLDetailsElement>(null);
  const [defaults] = useState(initialPlanningFilter);
  const filter = scopedPlanningFilter(context.planning, defaults);
  const returnTo = calendarHref(previewRoutes.calendar.preview, { ...context, planning: JSON.stringify(filter) });
  const [version, setVersion] = useState(0);
  const [intent, setIntent] = useState<Intent>();
  const [policy, setPolicy] = useState<Policy>();
  const [notice, setNotice] = useState("");
  const [dropError, setDropError] = useState("");
  const [dropPending, setDropPending] = useState(false);
  const dropLock = useRef(false);
  const { status: google } = useGoogle();
  usePlanDepartureGuard(dropPending);

  async function choose(task: PlanningTask, launcher: HTMLButtonElement, date?: Date) {
    if (intent || dropLock.current) return;
    setDropError("");
    const owner = context;
    if (!date) { setIntent({ launcher, owner, mode: "slot", task }); return; }
    const publication = !hostedNativePlanning && (!google || (google.connected && google.roles.plans)) ? "review" : "local";
    const slot = calendarTaskDrop(date, task.estimated_minutes, Date.now(), publication);
    if (!slot) { setDropError("Choose a valid time slot. Nothing was saved."); return; }
    const tags = task.tags || "";
    if (slot.action === "record") {
      if (recordingBlocked) { setDropError("Check the earlier recording before opening a new draft."); return; }
      record({ launcher, owner, dropped: true }, { start: slot.start, end: slot.end, tags, task });
      return;
    }
    if (slot.action === "review") {
      setIntent({ launcher, owner, mode: "slot", task, droppedStart: slot.start });
      return;
    }
    if (planningPlanHeld()) { setDropError("Check the earlier plan save using Plan session. Nothing was sent."); return; }
    dropLock.current = true;
    setDropPending(true);
    try {
      const { plan, outcome } = await schedulePlanningTask(task, { start_time: slot.start, end_time: slot.end });
      planSaved(owner, plan, outcome);
      setVersion(n => n + 1);
    } catch (reason) {
      setDropError(planningPlanHeld()
        ? "Plan save not confirmed. Use Plan session to check the saved day. Task status was not changed."
        : (reason as Error).message);
    } finally { dropLock.current = false; setDropPending(false); }
  }
  function taskChanged(message?: string, completion?: Policy | null) {
    setPolicy(completion ?? undefined);
    if (message) {
      setNotice(message);
      setVersion(n => n + 1);
      tasksChanged();
    }
    close();
  }
  function create(launcher: HTMLButtonElement) {
    let recover = false;
    try { recover = Boolean(readTaskHold()); } catch { recover = true; }
    setIntent({ launcher, owner: context, mode: "task", recover });
  }
  const summary = useRef<HTMLElement>(null);
  useEffect(() => {
    const media = matchMedia(stackedPlanning);
    const change = () => {
      if (media.matches && panel.current?.open && document.activeElement !== summary.current &&
          panel.current.contains(document.activeElement)) setChoice(true);
      setStacked(media.matches);
    };
    media.addEventListener("change", change);
    change();
    return () => media.removeEventListener("change", change);
  }, []);
  useEffect(() => { if (open) setStarted(true); }, [open]);
  useEffect(() => { if (newTaskRequest) setChoice(true); }, [newTaskRequest]);
  useEffect(() => { if (context.planning) setChoice(undefined); }, [context.planning]);
  const close = () => {
    setIntent(undefined);
    requestAnimationFrame(() => {
      if (!intent?.launcher.isConnected || intent.launcher.disabled || !intent.launcher.getClientRects().length) summary.current?.focus();
    });
  };
  return <details id="calendar-planning" className="panel calendar-planning" ref={panel} open={open} onToggle={event => {
    const next = event.currentTarget.open;
    if (next === open) return;
    setChoice(next);
    // Stacked layout stays a disclosure; only desktop interaction sets its remembered visibility.
    if (!stacked) {
      const current = getUserSettings();
      try { saveUserSettings({ ...current, hideLeftSidebar: "auto", lastHideLeftSidebar: !next }); } catch { /* Local choice still applies. */ }
    }
  }}>
    <summary ref={summary}>Planning tasks</summary>
    {notice && <p role="status">{notice}</p>}
    {dropPending && <p role="status">Saving dropped task…</p>}
    {dropError && <p role="alert">{dropError}</p>}
    {(open || started) && <PlanningCards {...{ filter, returnTo, colors, tasksRead, canDrop, drop }} version={version + taskVersion} newTaskRequest={newTaskRequest} refresh={() => setVersion(n => n + 1)} change={next => {
      updateFilters(JSON.stringify(next));
      try {
        localStorage.setItem(statusKey, next.status);
        localStorage.setItem(filterKey, JSON.stringify(next));
      } catch { /* URL still owns the scoped filter. */ }
    }} create={create}
      editTask={(taskId, launcher) => setIntent({ launcher, owner: context, mode: "task", taskId })}
      choose={choose}
      dialog={statuses => intent?.mode === "task" ? (intent.recover || hostedNativePlanning)
        ? <CalendarTaskCreator launcher={intent.launcher} close={close} statuses={statuses} returnTo={returnTo}
            created={() => { setVersion(n => n + 1); tasksChanged(); }} />
        : <TaskEditor id={intent.taskId} statuses={statuses.map(name => ({ name }))} guardDraft create={createPlanningTask} finish={taskChanged} />
        : intent?.mode === "slot" ? <SlotOwner {...intent} close={close}
        recordingBlocked={recordingBlocked} saved={(plan, outcome) => planSaved(intent.owner, plan, outcome)} statusRead={() => setVersion(n => n + 1)}
        record={seed => { setIntent(undefined); record(intent, seed); }} /> : null} />}
    {policy && <CompletionDialog policy={policy} finish={taskChanged} />}
  </details>;
}

function PlanningCards({ filter, version, returnTo, colors, tasksRead, refresh, change, create, choose, dialog, canDrop, drop, newTaskRequest, editTask }: {
  filter: PlanningFilter; version: number; returnTo: string; colors: CalendarColorPreferences; refresh: () => void;
  tasksRead: (status: string, rows: PlanningTask[]) => void;
  change: (filter: PlanningFilter) => void; create: (launcher: HTMLButtonElement) => void;
  editTask: (taskId: string, launcher: HTMLButtonElement) => void;
  choose: (task: PlanningTask, launcher: HTMLButtonElement, date?: Date) => void;
  dialog: (statuses: string[]) => React.ReactNode; canDrop: boolean; drop: RefObject<PlanningDrop | null>;
  newTaskRequest: number;
}) {
  const { status } = filter;
  const tasks = useRead(planningTasks, JSON.stringify([status, version]));
  const statuses = useRead(planningStatuses, "calendar-planning");
  const names = statuses.read.status === "ready" ? statuses.read.data : [];
  const choices = new Map([["all", "All"], ["hide_completed", "Active"], ...names.map(name => [name, name] as const)]);
  const { chosen, save: saveTabs, warning: tabWarning } = useCalendarStatusTabs();
  const visibleTabs = chosen ?? [...choices.keys()];
  const [tabLauncher, setTabLauncher] = useState<HTMLButtonElement | null>(null);
  if (!choices.has(status)) choices.set(status, `${status} (unavailable)`);
  const [lastReady, retain] = useState<{ status: string; rows: PlanningTask[] }>();
  const fresh = tasks.read.status === "ready" ? tasks.read.data : undefined;
  useEffect(() => {
    if (!fresh) return;
    retain({ status, rows: fresh });
    tasksRead(status, fresh);
  }, [fresh, status, tasksRead]);
  const previous = lastReady?.status === status ? lastReady.rows : undefined;
  const advanced = { ...filter, query: filter.query.trim().toLowerCase() };
  const rows = (fresh ?? previous ?? []).filter(row => row.title.toLocaleLowerCase().includes(filter.title.trim().toLocaleLowerCase())
    && matches(row, "", advanced));
  const select = (label: string, name: "category" | "priority", values: string[]) => <label>{label}
    <select value={filter[name]} onChange={event => change({ ...filter, [name]: event.currentTarget.value })}>
      {[...new Set(["all", ...values, filter[name]])].map(value => <option key={value} value={value}>{value === "all" ? "All" : value}</option>)}
    </select></label>;
  const byId = new Map((fresh ?? previous ?? []).map(task => [task.id, task]));
  const cardList = useRef<HTMLUListElement>(null);
  const newTaskButton = useRef<HTMLButtonElement>(null);
  const lastRequest = useRef(0);
  useEffect(() => {
    if (newTaskRequest > lastRequest.current) {
      lastRequest.current = newTaskRequest;
      if (newTaskButton.current) create(newTaskButton.current);
    }
  }, [newTaskRequest, create]);
  useEffect(() => {
    if (!canDrop || !cardList.current) return;
    const draggable = new Draggable(cardList.current, {
      itemSelector: "[data-calendar-drag]",
      eventData: { create: false }, // A drop selects a slot, never creates an event or writes by itself.
    });
    return () => draggable.destroy();
  }, [canDrop]);
  useImperativeHandle(drop, () => (handle, date) => {
    const card = handle.closest<HTMLElement>("li[data-task-id]");
    if (!canDrop || !fresh || !card || !cardList.current?.contains(card)) return;
    const task = rows.find(row => row.id === card.dataset.taskId);
    const launcher = card.querySelector<HTMLButtonElement>("button[data-calendar-schedule]");
    if (task && launcher && !launcher.disabled) choose(task, launcher, date);
  });
  return <>
    <div className="calendar-planning-tools">
      <input type="search" aria-label="Find a planning task" placeholder="Find a task…" value={filter.title}
        onChange={event => change({ ...filter, title: event.currentTarget.value })} />
      <button ref={newTaskButton} type="button" onClick={event => create(event.currentTarget)}>+ Task</button>
    </div>
    <div className="calendar-status-tabs" role="group" aria-label="Planning status">
      {visibleTabs.map(id => <button key={id} type="button" aria-pressed={status === id}
        onClick={() => { if (status !== id) change({ ...filter, status: id }); }}>{choices.get(id) ?? `${id} (unavailable)`}</button>)}
      {!visibleTabs.includes(status) && <span>Filter: {choices.get(status) ?? status}</span>}
      <button type="button" disabled={statuses.read.status !== "ready"} onClick={event => setTabLauncher(event.currentTarget)}>Customize tabs</button>
    </div>
    {tabLauncher && <StatusTabEditor launcher={tabLauncher} close={() => setTabLauncher(null)} choices={choices}
      selected={visibleTabs} save={saveTabs} warning={tabWarning} />}
    <details className="calendar-planning-options">
      <summary>Advanced planning filters</summary>
      <button type="button" onClick={refresh}>Refresh tasks</button>
      <div className="calendar-filters">
        <label>Title, description or tags<input type="search" value={filter.query} onChange={event => change({ ...filter, query: event.currentTarget.value })} /></label>
        {select("Planning category", "category", categories)}
        {select("Planning priority", "priority", priorities)}
        <label>Estimate comparison<select value={filter.estOp} onChange={event => change({ ...filter, estOp: event.currentTarget.value })}>
          {Object.entries(estimateOperators).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        {filter.estOp && <label>Estimate minutes<input type="number" min={1} value={filter.estMins}
          onChange={event => { const n = event.currentTarget.valueAsNumber; if (n > 0) change({ ...filter, estMins: n }); }} /></label>}
        <button type="button" onClick={() => change({ ...emptyFilter, title: "" })}>Clear planning filters</button>
      </div>
    </details>
    {statuses.read.status === "failed" && <p role="alert">Could not load configured statuses. <button type="button" onClick={statuses.retry}>Retry statuses</button></p>}
    {tasks.read.status === "loading" ? <p role="status">Loading planning tasks…</p> : tasks.read.status === "failed" ?
      <p role="alert">Could not load planning tasks.{previous && " Previous results are shown without slot actions."} <button type="button" onClick={tasks.retry}>Retry planning tasks</button></p>
      : <p role="status">{rows.length ? `${rows.length} ${rows.length === 1 ? "task" : "tasks"}` : "No matching planning tasks."}</p>}
    <ul className="calendar-task-cards" ref={cardList}>{rows.map(task => {
      const paint = taskPaint(task, colors);
      const due = planningDateCue(task.due_date, task.next_occurrence_date || task.assigned_date, localDay());
      const recurring = hostedNativePlanning && Boolean(task.is_recurring || task.recurrence_rrule || task.recurrence_rule);
      const draggable = canDrop && Boolean(fresh) && !recurring;
      return <li key={task.id} data-task-id={task.id} className={paint ? "calendar-task-painted" : undefined}
        style={paint && { backgroundColor: paint.background, color: paint.ink }}>
        {draggable && <span className="calendar-task-drag-surface" data-calendar-drag aria-hidden="true" />}
        <div>
          <div className="calendar-task-title">
            <a href={taskDetailHref(task.id, returnTo)} draggable={false}
              title={draggable ? "Drag to a time slot, or click to open task details" : undefined}
              data-calendar-drag={draggable || undefined}
              className={draggable ? "calendar-task-drag-title" : undefined}><strong>{task.title}</strong></a>
            {task.status.toLowerCase() !== "ongoing" && <span className="calendar-task-chip">{task.estimated_minutes || 15}m</span>}
          </div>
          {task.description && <span className="calendar-task-caption">{task.description}</span>}
          {task.parent_id && <span className="calendar-task-caption">Subtask of: <a href={taskDetailHref(task.parent_id, returnTo)}>
            {byId.get(task.parent_id)?.title ?? "Parent task"}
          </a></span>}
          {task.tags && <span className="calendar-task-caption">{task.tags}</span>}
          {task.is_recurring && <span className="calendar-task-caption">Recurring task</span>}
          {due && <span className="calendar-task-chip calendar-task-date" data-urgent={due.urgent || undefined} title={due.detail}>{due.label}</span>}
          {task.attachments?.trim() && <span className="calendar-task-chip calendar-task-date">Attachments</span>}
        </div>
        <div className="calendar-task-footer">
          {task.category && <span className="calendar-task-chip">{task.category}</span>}
          <span className="calendar-task-chip">{task.status}</span>
          {task.priority !== "-" && <span className="calendar-task-chip">{task.priority}</span>}
          <button type="button" aria-label={`Schedule ${task.title}`} data-calendar-schedule disabled={!fresh || recurring}
            onClick={event => choose(task, event.currentTarget)}>Schedule</button>
          {taskManagementAvailable && (hostedNativePlanning
            ? <a className="calendar-task-edit" href={`${taskDetailHref(task.id, returnTo)}#task-properties`} aria-label={`Edit ${task.title}`}>Edit</a>
            : <button type="button" aria-label={`Edit ${task.title}`} disabled={!fresh} onClick={event => editTask(task.id, event.currentTarget)}>Edit</button>)}
          {recurring && <span className="calendar-task-caption">Edit recurring occurrences in the schedule; new standalone slots for recurring tasks are unavailable.</span>}
        </div>
      </li>;
    })}</ul>
    {dialog(names)}
  </>;
}
