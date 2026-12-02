import { hostedWorkspace } from "../hosted-workspace";
import { useEffect, useState } from "react";
import { useRead } from "../use-read";
import { goalTransport, readActivities } from "./transport";

type Cadence = "day" | "week" | "total";
type Direction = "at_least" | "at_most";
type GoalSettings = {
  owner_kind: "global" | "task"; task_id: string | null; cadence: Cadence; target_seconds: number | null;
  include_descendants: boolean; enabled: boolean; start_date: string | null; direction?: Direction;
  first_day_of_week?: number; timezone?: string;
};
type Goal = GoalSettings & {
  id: string; revision: number; task_title: string | null; target_seconds: number;
  summed_recorded_work_seconds: number | null; percentage_display: string | null; cap_display?: string; context?: { warnings?: string[] };
};
type GoalDraft = Omit<GoalSettings, "owner_kind" | "task_id" | "cadence"> &
  Partial<Pick<GoalSettings, "owner_kind" | "task_id" | "cadence">> & { id: string | null; expected_revision?: number };
type ReportingContext = { first_day_of_week: number; timezone: string; revision: number; epochs?: ReportingContext[] };
type Journal<T> = { outcome: "acknowledged" | "uncertain"; payload: T };
type SharedState = { pending: boolean; blocked: boolean; message: string };
type GoalState = SharedState & {
  goals: Goal[]; draft: GoalDraft | null; journal: Journal<GoalSettings> | null; fresh: boolean;
};
type ReportState = SharedState & {
  context: ReportingContext | null; draft: { first_day_of_week: number } | null;
  journal: Journal<{ first_day_of_week: number }> | null;
};
type Editor<T> = { snapshot(): T; refresh(invalidate?: boolean): Promise<unknown>; save(): Promise<boolean>; rebase(): unknown; cancel(): boolean };
type GoalEditor = Editor<GoalState> & { edit(id: string | null, patch?: Partial<GoalSettings>): boolean };
type ReportEditor = Editor<ReportState> & { edit(day: number): boolean };
type Options<T> = { api: typeof goalTransport; storage: Storage; onState(state: T): void };
declare function createGoalController(options: Options<GoalState>): GoalEditor;
declare function createGoalContextController(options: Options<ReportState>): ReportEditor;

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const goalEvents = ["timetrace:timer-mutated", "timetrace:goals-mutated", "timetrace:tasks-mutated", "timetrace:work-mutated", "timetrace:history-mutated"];

// Route-local dependency: load the shipped draft/receipt controllers only here.
let controllers: Promise<void> | undefined;
function loadControllers() {
  controllers ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/static/js/personal_goals.js?v=goal-direction130";
    script.onload = () => resolve();
    script.onerror = () => { script.remove(); controllers = undefined; reject(Error("Could not load goal editors.")); };
    document.head.append(script);
  });
  return controllers;
}

export function GoalSettingsPanels({ focusOpen, weekly }: { focusOpen: boolean; weekly: string }) {
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => { void loadControllers().then(() => setStatus("ready"), () => setStatus("failed")); }, []);
  if (status === "ready") return <GoalSettingsEditors focusOpen={focusOpen} weekly={weekly} />;
  if (status === "loading") return <p role="status">Loading goal and reporting editors…</p>;
  return <p role="alert">Goal and reporting editors unavailable. <button type="button" onClick={() => {
    setStatus("loading");
    void loadControllers().then(() => setStatus("ready"), () => setStatus("failed"));
  }}>Retry loading editors</button></p>;
}

function GoalSettingsEditors({ focusOpen, weekly }: { focusOpen: boolean; weekly: string }) {
  const [goalRead, publishGoals] = useState<GoalState>();
  const [contextRead, publishContext] = useState<ReportState>();
  const [goals] = useState(() => createGoalController({ api: goalTransport, storage: sessionStorage, onState: publishGoals }));
  const [report] = useState(() => createGoalContextController({ api: goalTransport, storage: sessionStorage, onState: publishContext }));
  const activities = useRead(readActivities, "activities");
  useEffect(() => {
    const goalChange = () => void goals.refresh(true);
    const reportChange = () => void report.refresh();
    const activate = () => { void goals.refresh(); reportChange(); };
    const guard = (event: BeforeUnloadEvent) => {
      if (goals.snapshot().draft || goals.snapshot().journal?.outcome === "uncertain" || report.snapshot().draft) {
        event.preventDefault(); event.returnValue = "";
      }
    };
    activate();
    const poll = window.setInterval(() => void goals.refresh(), 30000);
    goalEvents.forEach(event => window.addEventListener(event, goalChange));
    window.addEventListener("timetrace:goals-mutated", reportChange);
    window.addEventListener("focus", activate);
    window.addEventListener("beforeunload", guard);
    return () => {
      window.clearInterval(poll);
      goalEvents.forEach(event => window.removeEventListener(event, goalChange));
      window.removeEventListener("timetrace:goals-mutated", reportChange);
      window.removeEventListener("focus", activate);
      window.removeEventListener("beforeunload", guard);
    };
  }, [goals, report]);
  const state = goalRead ?? goals.snapshot();
  const reporting = contextRead ?? report.snapshot();
  const taskRows = activities.read.status === "ready" ? activities.read.data : [];
  const taskTitle = (id?: string | null) => taskRows.find(task => task.id === id)?.title;
  const title = (goal: Partial<GoalSettings> & { task_title?: string | null }) => goal.owner_kind === "global" ? "All activities" :
    goal.task_title || taskTitle(goal.task_id) || "Unavailable activity";
  const draft = state.draft;
  const saved = state.goals.find(goal => goal.id === draft?.id);
  const uncertain = state.journal?.outcome === "uncertain";

  return <>
    <section className="focus-goals" aria-labelledby="goals-title" hidden={focusOpen}>
      <header className="section-heading focus-goals-heading">
        <div><h2 id="goals-title">Your goals</h2><p>Optional targets for an activity, a task group or all recorded work.</p></div>
        <button type="button" className="focus-settings-primary"
        disabled={state.blocked || state.pending || Boolean(draft) || uncertain}
        onClick={() => goals.edit(null, { owner_kind: "task", task_id: null, cadence: "day", target_seconds: null, enabled: true,
          include_descendants: false, first_day_of_week: reporting.context?.first_day_of_week, timezone: reporting.context?.timezone })}>Add goal</button>
      </header>
      <p role="status">{state.pending ? "Saving goal…" : state.message}</p>
      {activities.read.status === "failed" && <p role="alert">Activity names unavailable. Retained selection and draft. <button type="button" onClick={activities.retry}>Retry activity read</button></p>}
      {!state.goals.length && <p>{state.fresh ? "No goals yet. Add a target when you want one." : "No current goal read available."}</p>}
      <div className="focus-settings-cards">{state.goals.map(goal => {
        const cap = goal.direction === "at_most";
        const hours = goal.target_seconds / 3600;
        const target = goal.target_seconds > 0 && hours < 0.001 ? `${goal.target_seconds.toExponential(3)} seconds` : `${hours.toLocaleString(undefined, { maximumFractionDigits: 3 })} ${hours === 1 ? "hour" : "hours"}`;
        const total = goal.summed_recorded_work_seconds;
        const minutes = total == null ? null : Math.round(total / 60);
        const recorded = minutes == null ? "Progress unavailable" : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
        const cadence = goal.cadence === "day" ? "per day" : goal.cadence === "week" ? "per week" : "in total";
        return <article className="focus-settings-card" key={goal.id} aria-label={`${title(goal)} goal · ${goal.cadence}`}>
          <header>
            <div><h3>{title(goal)}</h3><small>{goal.owner_kind === "global" ? "All recorded activities" : goal.include_descendants ? "Includes child activities" : "Selected activity only"}</small></div>
            <button type="button" aria-label={`Edit ${title(goal)} goal · ${goal.cadence}`}
              disabled={state.blocked || state.pending || uncertain || Boolean(draft && goal.id !== draft.id)} onClick={() => goals.edit(goal.id)}>Edit</button>
          </header>
          <p className="focus-goal-target">
            <span className="focus-desktop-summary">{cap ? "At most " : ""}{target} {cadence}</span>
            <span className="focus-mobile-summary">{cap ? `At most ${target} ${cadence}` : `Minimum · ${cadence}`}</span>
          </p>
          <p className="focus-widget-value focus-mobile-summary"><strong>{recorded}</strong>
            {minutes != null && <span> {cap ? "recorded" : `/ ${target}`}</span>}</p>
          {!cap && total != null && <progress max={goal.target_seconds} value={Math.min(goal.target_seconds, total)} aria-label={`${title(goal)} summed recorded-work progress`} />}
          <p className="focus-goal-evidence">
            <span className="focus-desktop-summary">{recorded}{minutes != null ? " recorded" : ""} · </span>
            <span className={cap ? "focus-goal-cap" : undefined}>{(cap ? goal.cap_display : goal.percentage_display) ?? "Unavailable"}</span>
            <span className="focus-mobile-summary">{!cap && minutes != null && " · Recorded work only"}</span>
            {" · "}{goal.enabled ? "Enabled" : "Paused"}
          </p>
          {!state.fresh && <p>Last-read goal settings and progress; authoritative refresh needed.</p>}
          {goal.context?.warnings?.length ? <p>{goal.context.warnings.join(" ")}</p> : null}
        </article>;
      })}</div>
      {draft && <GoalForm key={draft.id ?? "new"} {...{ draft, saved, state, uncertain, goals, taskRows, title }} />}
      <details className="focus-settings-disclosure"><summary>How goals are counted</summary><p>Goals add saved work durations, including overlaps. Live timers count after recording. Goals are separate from estimates and elapsed-time totals. A task group includes its selected task and, optionally, child activities—not a tag or category filter.</p></details>
      {!hostedWorkspace && <p><a href={weekly}>Weekly overview / review</a></p>}
      <details className="focus-settings-disclosure" open={uncertain || undefined}><summary>Retained request and recovery</summary>
        <p>{state.journal ? `Retained ${state.journal.outcome} request: ${state.journal.payload.target_seconds} seconds; direction: ${state.journal.payload.direction === "at_most" ? "At most" : state.journal.payload.direction === "at_least" ? "At least" : "Unspecified"}; enabled: ${state.journal.payload.enabled}; include children: ${state.journal.payload.include_descendants}. Exact retry confirms only this request.` : "No retained request."}</p>
        <div className="focus-settings-actions"><button type="button" onClick={() => { activities.retry(); void goals.refresh(); }}>Refresh latest goal settings</button>
          <button type="button" disabled={state.pending || uncertain || !draft} onClick={() => void goals.rebase()}>Keep draft with latest revision</button></div>
      </details>
    </section>
    <ReportingPreferences state={reporting} controller={report} />
  </>;
}

function GoalForm({ draft, saved, state, uncertain, goals, taskRows, title }: {
  draft: GoalDraft; saved?: Goal; state: GoalState; uncertain: boolean; goals: GoalEditor;
  taskRows: { id: string; title: string }[]; title(goal: Partial<GoalSettings> & { task_title?: string | null }): string;
}) {
  const baseline = { ...saved, ...draft };
  const owner = baseline.owner_kind === "global" ? "global" : baseline.task_id ?? "";
  const cadence = baseline.cadence ?? "day";
  const global = owner === "global";
  const canCap = Boolean(owner) && !global && cadence !== "total";
  const cap = canCap && baseline.direction === "at_most";
  const [scale] = useState(() => draft.target_seconds && draft.target_seconds / 3600 === 0 ? 1 : 3600);
  const [target, setTarget] = useState(() => draft.target_seconds == null ? "" : String(draft.target_seconds / scale));
  const [validation, setValidation] = useState("");
  const ownerFound = taskRows.some(task => task.id === owner);
  const blocked = state.pending || state.blocked;
  return <form className="focus-settings-editor" noValidate onSubmit={event => {
    event.preventDefault();
    const seconds = draft.target_seconds;
    if (!uncertain && (!event.currentTarget.reportValidity() || seconds == null || !Number.isFinite(seconds) ||
      seconds < 0 || (!cap && seconds === 0))) {
      setValidation(cap ? "Enter a finite cap of zero or more." : "Enter a positive finite target and select an activity."); return;
    }
    setValidation("");
    void goals.save();
  }}>
    <h3>{draft.id ? `Edit ${title(baseline)} goal` : "New goal"}</h3>
    <label>Activity or task group<select value={owner} disabled={Boolean(draft.id)} required onChange={event => {
      const value = event.target.value;
      goals.edit(draft.id, value === "global" ? { owner_kind: "global", task_id: null, cadence: cadence === "total" ? "day" : cadence,
        include_descendants: false, start_date: null, direction: "at_least" } :
        { owner_kind: "task", task_id: value || null, ...(!value ? { direction: "at_least" } as const : {}) });
    }}><option value="">Choose an activity…</option><option value="global">All activities</option>
      {owner && !global && !ownerFound && <option value={owner}>{title(baseline)}</option>}
      {taskRows.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label>
    <div className="focus-settings-fields">
      <label>Target {scale === 1 ? "seconds" : "hours"}<input type="number" min="0" step="any" required value={target} onChange={event => {
        const value = event.target.value;
        setTarget(value); setValidation("");
        const seconds = Number(value) * scale;
        goals.edit(draft.id, { target_seconds: value && Number.isFinite(seconds) ? seconds : null });
      }} /></label>
      <label>Repeat<select value={cadence} disabled={Boolean(draft.id)} onChange={event => {
        const next = event.target.value as Cadence;
        goals.edit(draft.id, { cadence: next, ...(next === "total" ? { direction: "at_least" } as const : { start_date: null }) });
      }}><option value="day">Per day</option><option value="week">Per week</option><option value="total" disabled={global}>Total target</option></select></label>
    </div>
    {canCap && <label>Direction<select value={cap ? "at_most" : "at_least"} onChange={event => {
      setValidation("");
      goals.edit(draft.id, { direction: event.target.value as Direction });
    }}><option value="at_least">At least</option><option value="at_most">At most</option></select></label>}
    <label><input type="checkbox" disabled={global} checked={draft.include_descendants && !global} onChange={event => goals.edit(draft.id, { include_descendants: event.target.checked })} /> Include child activities</label>
    <label><input type="checkbox" checked={draft.enabled} onChange={event => goals.edit(draft.id, { enabled: event.target.checked })} /> Goal enabled</label>
    {cadence === "total" && <label>Count from (optional)<input type="date" value={draft.start_date ?? ""} onChange={event => goals.edit(draft.id, { start_date: event.target.value || null })} /></label>}
    <p>{draft.id ? "The saved activity and repeat period stay the same." : "Include child activities to set a task-group target."}</p>
    {validation && <p role="alert">{validation}</p>}
    <div className="focus-settings-actions"><button type="submit" disabled={blocked || (!uncertain && !draft.id && !global && !ownerFound)}>{uncertain ? "Confirm earlier goal save" : "Save goal"}</button>
      <button type="button" disabled={state.pending || uncertain} onClick={() => goals.cancel()}>Cancel goal edit</button></div>
  </form>;
}

function ReportingPreferences({ state, controller }: { state: ReportState; controller: ReportEditor }) {
  const [open, setOpen] = useState(Boolean(state.draft));
  const { context, draft, pending, blocked } = state;
  const uncertain = state.journal?.outcome === "uncertain";
  return <details className="focus-settings-disclosure" open={uncertain || undefined}>
    <summary>Reporting preferences</summary>
    <p>{context ? `Week starts ${weekdays[context.first_day_of_week]} · Time zone ${context.timezone}` : "Reporting preferences not available yet."}</p>
    {open || uncertain ? <section className="focus-settings-editor" aria-label="Edit reporting week">
      <label>Start the week on<select value={draft?.first_day_of_week ?? context?.first_day_of_week ?? ""} disabled={pending || blocked || uncertain || !context}
        onChange={event => controller.edit(Number(event.target.value))}>
        {[1, 2, 3, 4, 5, 6, 0].map(day => <option key={day} value={day}>{weekdays[day]}</option>)}
      </select></label>
      <p>Changes affect current and future periods; completed earlier periods keep their settings.</p>
      <div className="focus-settings-actions"><button type="button" className="focus-settings-primary" disabled={pending || blocked || (!uncertain && (!draft || draft.first_day_of_week === context?.first_day_of_week))}
        onClick={async () => { await controller.save(); if (!controller.snapshot().draft) setOpen(false); }}>{uncertain ? "Confirm earlier reporting save" : "Save reporting preferences"}</button>
      <button type="button" disabled={pending || uncertain} onClick={() => { if (controller.cancel()) setOpen(false); }}>Cancel reporting edit</button></div>
    </section> : <button type="button" disabled={pending || blocked || !context} onClick={() => setOpen(true)}>Edit reporting preferences</button>}
    <p role="status">{pending ? "Saving reporting preferences…" : state.message}</p>
    <details open={uncertain || undefined}><summary>History and recovery details</summary>
      {context && <p>Saved revision {context.revision}. Earlier contexts: {context.epochs?.map(epoch => `${epoch.timezone}, week starts ${weekdays[epoch.first_day_of_week]}`).join("; ") || "none"}. Completed earlier periods keep their settings; totals across contexts are not additive.</p>}
      <div className="focus-settings-actions"><button type="button" onClick={() => void controller.refresh()}>Refresh latest reporting preferences</button>
        <button type="button" disabled={pending || uncertain || !draft || !context} onClick={() => controller.rebase()}>Keep choice with latest revision</button></div>
    </details>
  </details>;
}
