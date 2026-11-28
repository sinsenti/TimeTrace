import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { components } from "./api.generated";
import { dayWindow, localDay, shiftDay } from "./local-day";
import { discoverTasks, readDay, readTimers } from "./reads";
import { useRead } from "./use-read";
import { PlanCreate } from "./plan-create";
import { PlanInspectorActions, type PlanLedgerChange } from "./plan-inspector";
import { PlanRecovery, usePlanSafetyHold } from "./plan-confirmation";
import "./styles.css";

type AgendaItem = components["schemas"]["AgendaRead"]["items"][number];
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const fullTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const preciseTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset",
});
const timerStates = { running: "Running", paused: "Paused", frozen: "Frozen · idle review needed" };

function interval(start: string, end: string | null, day?: string) {
  const format = (value: string) => {
    const date = new Date(value);
    if (!day) return preciseTime.format(date);
    return day === localDay(date) ? time.format(date) : fullTime.format(date);
  };
  return `${format(start)} – ${end ? format(end) : "End unknown"}`;
}

function kindLabel(row: AgendaItem) {
  if (row.kind === "scheduled_session") return row.is_virtual ? "Projected occurrence" : "Scheduled plan";
  return row.kind === "recorded_work" ? "Recorded work" : "Uncertain legacy";
}

function taskTitle(taskId: string | null, title?: string | null) {
  return title ?? (taskId ? `Task unavailable · ${taskId.slice(-8)}` : "Unassigned");
}

function rowTitle(row: AgendaItem, titles: Record<string, string> | null | undefined) {
  return taskTitle(row.task_id ?? null, row.task_id ? titles?.[row.task_id] : null);
}

function Retry({ noun, action }: { noun: string; action: () => void }) {
  return <div className="read-error">
    <p role="alert">Could not load {noun}.</p>
    <button type="button" onClick={action} aria-label={`Retry ${noun}`}>Retry</button>
  </div>;
}

function ActiveTimers() {
  const { read, retry } = useRead(readTimers, "timers");
  return <section className="panel" aria-labelledby="timers-title">
    <div className="section-heading">
      <h2 id="timers-title">Active timers</h2>
      <button type="button" onClick={retry}>Refresh timers</button>
    </div>
    {read.status === "loading" && <p role="status">Loading active timers…</p>}
    {read.status === "failed" && <Retry noun="active timers" action={retry} />}
    {read.status === "ready" && <>
      {read.data.timers.length === 0 ? <p role="status">No active timers.</p> :
        <ul className="timers">
          {read.data.timers.map((timer) => {
            const elapsed = Math.floor(Math.max(0, timer.elapsed_seconds));
            const pendingIdle = timer.state !== "frozen" && timer.idle_gaps.some((gap) => gap.decision === null);
            return <li key={timer.id}>
              <strong>{taskTitle(timer.task_id, timer.task_title)}</strong>
              <span>{timerStates[timer.state]}{pendingIdle && " · idle review needed"}</span>
              <span className="elapsed">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")} elapsed</span>
            </li>;
          })}
        </ul>}
      <p className="muted">As of <time dateTime={read.data.observed_at}>{fullTime.format(new Date(read.data.observed_at))}</time> · Manage timers in the current Agenda.</p>
    </>}
  </section>;
}

function TaskDiscovery() {
  const [query, setQuery] = useState("");
  const { read, retry } = useRead(discoverTasks, query.trim(), 200);
  return <section className="panel discovery" aria-labelledby="discovery-title">
    <h2 id="discovery-title">Task discovery</h2>
    <label htmlFor="task-search">Search by task title</label>
    <input id="task-search" type="search" value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)} />
    <p className="muted">Up to 20 matches, ranked using task priority and recent recorded time. Search does not start a timer.</p>
    {read.status === "loading" && <p role="status">Loading tasks…</p>}
    {read.status === "failed" && <Retry noun="tasks" action={retry} />}
    {read.status === "ready" && <>
      {read.data.suggestions.length === 0 ? <p role="status">{query.trim() ? "No matching tasks." : "No available tasks."}</p> :
        <ul className="tasks" aria-label="Discovered tasks">
          {read.data.suggestions.map((task) => <li key={task.id}>
            <strong>{task.title}</strong>
            <div className="metadata">
              {task.parent_title && <span>{task.parent_title}</span>}
              {task.priority && <span>Priority: {task.priority}</span>}
              {task.scheduled_state && <span>{task.scheduled_state === "now" ? "Scheduled now" : "Scheduled soon"}</span>}
              {task.match_kind === "fuzzy" && <span>Close match</span>}
            </div>
          </li>)}
        </ul>}
      {read.data.warnings.map((warning) => <p key={warning} className="muted">{warning}</p>)}
    </>}
  </section>;
}

function Inspector({ row, title, goBack }: {
  row: AgendaItem; title: string; goBack: () => void;
}) {
  return <>
    <h3>{title}</h3>
    <p>{kindLabel(row)}</p>
    <dl>
      <dt>{row.kind === "scheduled_session" ? "Current schedule" : "Full interval"}</dt>
      <dd>{interval(row.start_time, row.end_time)}</dd>
      {row.kind === "scheduled_session" && <>
        <dt>{row.is_virtual ? "Original schedule (provisional)" : "Original schedule"}</dt><dd>{interval(row.original_start, row.original_end)}</dd>
        {row.tags && <><dt>Tags</dt><dd>{row.tags}</dd></>}
      </>}
      {row.kind === "recorded_work" && <>
        <dt>Source</dt><dd>{row.provenance === "timer" ? "Timer" : "Manual recording"}</dd>
        <dt>Plan link</dt><dd>{row.scheduled_session_id ? "Linked to a scheduled plan" : "No linked plan"}</dd>
      </>}
      {row.notes && <><dt>Notes</dt><dd className="notes">{row.notes}</dd></>}
    </dl>
    {row.kind === "legacy_uncertain" && <p className="muted">This entry is not confirmed recorded work.</p>}
    <button type="button" onClick={goBack}>Back to selected entry</button>
  </>;
}

type PlanUpdate = { day: string; change: PlanLedgerChange };

function History({ day, planUpdate, holdPlanActions }: { day: string; planUpdate: PlanUpdate | null; holdPlanActions: boolean }) {
  const { read, retry } = useRead(readDay, day);
  const [selection, setSelection] = useState<string | null>(null);
  function refreshPlans({ saved, removedId }: PlanLedgerChange) {
    setSelection(current => saved?.id ?? (removedId === current ? null : current));
    retry();
  }
  const previousPlanUpdate = useRef(planUpdate);
  useEffect(() => {
    if (previousPlanUpdate.current === planUpdate) return;
    previousPlanUpdate.current = planUpdate;
    if (planUpdate) refreshPlans(planUpdate.day === day ? planUpdate.change : {});
  }, [day, planUpdate]);
  const heading = useRef<HTMLHeadingElement>(null);
  const selectedButton = useRef<HTMLButtonElement | null>(null);
  const selected = read.status === "ready" ? read.data.items.find((row) => row.id === selection) : undefined;
  const start = dayWindow(day).start;
  return <section aria-labelledby="history-title" className="history">
    <div className="panel">
      <h2 id="history-title">History &amp; Plans</h2>
      {read.status === "loading" && <p role="status">Loading day…</p>}
      {read.status === "failed" && <Retry noun="this day" action={retry} />}
      {read.status === "ready" && (read.data.items.length === 0 ?
        <p role="status">No history or plans for this day.</p> :
        <>
          <p className="muted">{read.data.items.length} {read.data.items.length === 1 ? "entry" : "entries"}</p>
          <ul className="ledger" aria-label="Day entries">
            {read.data.items.map((row) => <li key={row.id}>
              <button type="button" ref={row.id === selection ? selectedButton : undefined}
                aria-pressed={row.id === selection} aria-controls="entry-details"
                onClick={(event) => {
                  selectedButton.current = event.currentTarget;
                  setSelection(row.id);
                  requestAnimationFrame(() => {
                    heading.current?.focus();
                    if (matchMedia("(max-width: 44rem)").matches) {
                      heading.current?.scrollIntoView({ block: "start" });
                    }
                  });
                }}>
                <strong>{rowTitle(row, read.data.task_titles)}</strong>
                <span className="kind" data-kind={row.kind} data-projected={row.is_virtual}>{kindLabel(row)}</span>
                <span>{interval(row.start_time, row.end_time, day)}
                  {new Date(row.start_time) < new Date(start) && <> · <span className="carry-in">Carry-in</span></>}
                </span>
              </button>
            </li>)}
          </ul>
        </>)}
    </div>
    <aside id="entry-details" className="panel" aria-labelledby="details-title">
      <h2 id="details-title" tabIndex={-1} ref={heading}>Entry details</h2>
      {read.status === "ready" && selected ?
        <Inspector row={selected} title={rowTitle(selected, read.data.task_titles)}
          goBack={() => selectedButton.current?.focus()} /> :
        <p className="muted">Select an entry to inspect it.</p>}
      <PlanInspectorActions plan={selected?.kind === "scheduled_session" ? selected : undefined}
        title={read.status === "ready" && selected ? rowTitle(selected, read.data.task_titles) : ""}
        blocked={holdPlanActions} acknowledge={refreshPlans} />
    </aside>
  </section>;
}

function App() {
  const [day, setDay] = useState(localDay);
  const [createFrom, setCreateFrom] = useState<HTMLButtonElement | null>(null);
  const [planUpdate, setPlanUpdate] = useState<PlanUpdate | null>(null);
  const planHold = usePlanSafetyHold();
  return <main>
    <header className="masthead">
      <div>
        <p className="eyebrow">TimeTrace · Preview</p>
        <h1>Agenda</h1>
      </div>
      <a href="/agenda-view">Back to current Agenda</a>
    </header>
    <ActiveTimers />
    <section className="panel" aria-labelledby="day-title">
      <h2 id="day-title">Activity</h2>
      <div className="day-controls">
        <label className="day-field">Local date
          <input type="date" value={day} onChange={(e) => {
            const value = e.target.value;
            if (/^\d{4}-\d{2}-\d{2}$/.test(value)) setDay(value);
          }} />
        </label>
        <div className="day-buttons">
          <button type="button" onClick={() => setDay((date) => shiftDay(date, -1))}>Previous day</button>
          <button type="button" onClick={() => setDay(localDay())}>Today</button>
          <button type="button" onClick={() => setDay((date) => shiftDay(date, 1))}>Next day</button>
          <button type="button" onClick={event => setCreateFrom(event.currentTarget)}>Plan session</button>
        </div>
      </div>
      <PlanRecovery {...planHold} acknowledge={(change) => setPlanUpdate({ day, change })} />
    </section>
    <TaskDiscovery />
    <History key={day} day={day} planUpdate={planUpdate} holdPlanActions={Boolean(planHold.operation || planHold.error)} />
    {createFrom && <PlanCreate day={day} launcher={createFrom} close={() => setCreateFrom(null)}
      acknowledge={saved => setPlanUpdate({ day, change: { saved } })} />}
  </main>;
}

createRoot(document.getElementById("root")!).render(<App />);
