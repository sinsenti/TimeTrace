import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { components } from "./api.generated";
import { dayWindow, localDay, shiftDay } from "./local-day";
import { readDay } from "./reads";
import { ActiveTimers } from "./active-timers";
import { TaskToTime } from "./task-to-time";
import { bindAgendaShortcuts, type LauncherShortcuts, type TimerShortcuts } from "./agenda-keyboard";
import { TimerWorkspaceProvider } from "./timer-workspace";
import { useRead } from "./use-read";
import { PlanCreate } from "./plan-create";
import { PlanInspectorActions, type PlanLedgerChange } from "./plan-inspector";
import { PlanRecovery, usePlanSafetyHold } from "./plan-confirmation";
import type { PlanRow } from "./work-api";
import { SavedWorkRecovery, type WorkIntent, WorkInspectorActions, WorkInspectorEditor } from "./work-inspector";
import { type WorkUpdate, useAgendaWork, ManualRecording, ManualRecordingRecovery } from "./work-recording";
import "./styles.css";

type AgendaItem = components["schemas"]["AgendaRead"]["items"][number];
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const fullTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const preciseTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset",
});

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

function Inspector({ row, title, goBack, onRecordPlan, onWorkIntent }: {
  row: AgendaItem; title: string; goBack: () => void;
  onRecordPlan?: (plan: PlanRow, title: string) => void;
  onWorkIntent: (intent: WorkIntent) => void;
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
    {row.kind === "scheduled_session" && <button type="button" disabled={!onRecordPlan}
      onClick={() => onRecordPlan?.(row, title)}>Record work from this plan</button>}
    {row.kind === "recorded_work" && <WorkInspectorActions row={row} title={title} onIntent={onWorkIntent} />}
    {row.kind === "legacy_uncertain" && <p className="muted">This entry is not confirmed recorded work.</p>}
    <button type="button" onClick={goBack}>Back to selected entry</button>
  </>;
}

type PlanUpdate = { day: string; change: PlanLedgerChange };

function History({ day, planUpdate, holdPlanActions, workUpdate, onWorkChanged, onRecordPlan }: {
  day: string; planUpdate: PlanUpdate | null; holdPlanActions: boolean; workUpdate?: WorkUpdate;
  onWorkChanged: (message: string, id: string | null) => void;
  onRecordPlan?: (plan: PlanRow, title: string) => void;
}) {
  const { read, retry } = useRead(readDay, day);
  const [selection, setSelection] = useState<string | null>(null);
  const [workIntent, setWorkIntent] = useState<WorkIntent>();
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
  const appliedUpdate = useRef(workUpdate);
  useEffect(() => {
    if (!workUpdate || workUpdate === appliedUpdate.current) return;
    appliedUpdate.current = workUpdate;
    retry();
    if (workUpdate.focus !== false) {
      setSelection(workUpdate.id);
      requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
    }
  }, [workUpdate, retry]);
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
              <button type="button" aria-pressed={row.id === selection} aria-controls="entry-details"
                ref={row.id === selection ? selectedButton : undefined}
                onClick={() => {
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
          onRecordPlan={onRecordPlan} onWorkIntent={setWorkIntent}
          goBack={() => selectedButton.current?.focus()} /> :
        <p className="muted">Select an entry to inspect it.</p>}
      <PlanInspectorActions plan={selected?.kind === "scheduled_session" ? selected : undefined}
        title={read.status === "ready" && selected ? rowTitle(selected, read.data.task_titles) : ""}
        blocked={holdPlanActions} acknowledge={refreshPlans} />
    </aside>
    {/* A recovery-triggered ledger read must not replace another editor's captured draft. */}
    {workIntent && <WorkInspectorEditor intent={workIntent} onChanged={onWorkChanged} onClose={() => setWorkIntent(undefined)} />}
  </section>;
}

function App() {
  const [day, setDay] = useState(localDay);
  const work = useAgendaWork(day);
  const [createFrom, setCreateFrom] = useState<HTMLButtonElement | null>(null);
  const [planUpdate, setPlanUpdate] = useState<PlanUpdate | null>(null);
  const planHold = usePlanSafetyHold();
  const timerShortcuts = useRef<TimerShortcuts>(null);
  const launcherShortcuts = useRef<LauncherShortcuts>(null);
  useEffect(() => bindAgendaShortcuts(document, {
    select: index => timerShortcuts.current?.select(index),
    toggle: () => timerShortcuts.current?.toggle(),
    stop: () => timerShortcuts.current?.stop(),
    search: () => launcherShortcuts.current?.search(),
    start: () => launcherShortcuts.current?.start(),
  }), []);
  return <main>
    <header className="masthead">
      <div>
        <p className="eyebrow">TimeTrace · Preview</p>
        <h1>Agenda</h1>
      </div>
      <a href="/agenda-view">Back to current Agenda</a>
    </header>
    <ActiveTimers shortcuts={timerShortcuts} />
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
      <button type="button" disabled={work.recordingBlocked} onClick={work.openRecording}>Record actual work</button>
      <PlanRecovery {...planHold} acknowledge={(change) => setPlanUpdate({ day, change })} />
      <ManualRecordingRecovery changed={work.journalChanged} onSaved={work.recordingSaved} />
      <SavedWorkRecovery />
      {work.update && <p role="status" className="work-notice">{work.update.message}</p>}
    </section>
    <TaskToTime shortcuts={launcherShortcuts} />
    <details className="panel">
      <summary>Agenda keyboard shortcuts</summary>
      <p>Outside editors and dialogs: Alt+Shift+1–9 selects an active timer; Alt+Shift+P pauses or resumes it;
        Alt+Shift+S opens its Stop review; Alt+Shift+F focuses Task to time; Alt+Shift+Enter starts the picked task.</p>
      <p>In Task to time, use ↑/↓ to choose and Enter to start. Tab only moves focus. Close matches need an explicit choice.</p>
    </details>
    <History key={day} day={day} planUpdate={planUpdate} holdPlanActions={Boolean(planHold.operation || planHold.error)}
      workUpdate={work.update} onWorkChanged={work.changed} onRecordPlan={work.recordFromPlan} />
    {createFrom && <PlanCreate day={day} launcher={createFrom} close={() => setCreateFrom(null)}
      acknowledge={saved => setPlanUpdate({ day, change: { saved } })} />}
    {work.recording && <ManualRecording {...work.recording} onClose={work.closeRecording} onSaved={work.recordingSaved}
      journalChanged={work.journalChanged} />}
  </main>;
}

createRoot(document.getElementById("root")!).render(<TimerWorkspaceProvider><App /></TimerWorkspaceProvider>);
