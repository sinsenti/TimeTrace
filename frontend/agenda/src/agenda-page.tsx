import { useEffect, useRef, useState } from "react";
import { aiAppliedChanged } from "./assistant/review-events";
import { localDay, shiftDay } from "./local-day";
import { readDay } from "./reads";
import { ActiveTimers } from "./active-timers";
import { TaskToTime } from "./task-to-time";
import { ActivityDiscovery } from "./activity-discovery";
import { bindAgendaShortcuts, type LauncherShortcuts, type TimerShortcuts } from "./agenda-keyboard";
import type { TimerResult } from "./timer-workspace";
import { StartWorking } from "./plan-start";
import { useRead } from "./use-read";
import { PlanCreate, planCreatePending } from "./plan-create";
import { PlanInspectorActions, type PlanLedgerChange } from "./plan-inspector";
import { PlanRecovery, usePlanSafetyHold } from "./plan-confirmation";
import type { PlanRow } from "./work-api";
import { SavedWorkRecovery, type WorkIntent, WorkInspectorActions, WorkInspectorEditor } from "./work-inspector";
import { type WorkUpdate, useAgendaWork, ManualRecording, ManualRecordingRecovery } from "./work-recording";
import { type AgendaItem, type HistoryFilters, HistoryFilterFields, LedgerEntries, interval, kindLabel, rowTitle } from "./ledger";
import { LedgerProgress } from "./ledger-progress";
import { LedgerActions } from "./ledger-actions";
import { LedgerExport } from "./ledger-export";
import { AgendaNavigation, agendaEntry } from "./agenda-navigation";
import { AgendaFocus } from "./agenda-focus";
import { AgendaAssignment } from "./agenda-assignment";
import { pageHref, previewRoutes } from "./preview-routes";
import "./agenda-page.css";
import "./agenda-mobile-timers.css";

const mobileAgenda = "(max-width: 44rem)";
import { useGoogle } from "./google/state";
import { AgendaDayEvents } from "./google/details";
import { isProviderPlan } from "./google/plan-types";
import { GoogleWorkControls } from "./google/work-controls";
import { GooglePlanControls } from "./google/plan-controls";

function Retry({ noun, action }: { noun: string; action: () => void }) {
  return <div className="read-error">
    <p role="alert">Could not load {noun}.</p>
    <button type="button" onClick={action} aria-label={`Retry ${noun}`}>Retry</button>
  </div>;
}

function Inspector({ row, title, taskAvailable, returnTo, goBack, onRecordPlan, onWorkIntent, onWorkChanged, holdPlanActions, refresh, selectCaptured }: {
  row: AgendaItem; title: string; taskAvailable: boolean; returnTo: string; goBack: () => void;
  holdPlanActions: boolean; refresh: () => void;
  onRecordPlan?: (plan: PlanRow, title: string) => void;
  onWorkIntent: (intent: WorkIntent) => void;
  onWorkChanged: (message: string, id: string | null) => void;
  selectCaptured: (id: string) => void;
}) {
  return <>
    <p className="agenda-classification">{kindLabel(row)}</p>
    <h3>{title}</h3>
    <dl>
      <dt>{row.kind === "scheduled_session" ? "Current schedule" : "Full interval"}</dt>
      <dd>{interval(row.start_time, row.end_time)}</dd>
      {row.kind === "scheduled_session" && !isProviderPlan(row) && <>
        <dt>{row.is_virtual ? "Original schedule (provisional)" : "Original schedule"}</dt><dd>{interval(row.original_start, row.original_end)}</dd>
      </>}
      {row.kind !== "recorded_work" && row.tags && <><dt>Tags</dt><dd>{row.tags}</dd></>}
      {row.kind === "recorded_work" && <>
        <dt>Source</dt><dd>{row.provenance === "timer" ? "Timer" : "Manual recording"}</dd>
        <dt>Plan link</dt><dd>{row.scheduled_session_id ? "Linked to a scheduled plan" : "No linked plan"}</dd>
      </>}
      {row.notes && <><dt>Notes</dt><dd className="notes">{row.notes}</dd></>}
    </dl>
    {row.kind === "scheduled_session" && <GooglePlanControls row={row} disabled={holdPlanActions} changed={id => { if (id) selectCaptured(id); refresh(); }} />}
    {row.kind === "scheduled_session" && !isProviderPlan(row) && <div className="plan-actions">
      <StartWorking plan={row} blocked={holdPlanActions} refresh={refresh} />
      <button type="button" disabled={!onRecordPlan}
        onClick={() => onRecordPlan?.(row, title)}>Record work from this plan</button>
    </div>}
    {row.kind === "recorded_work" && <><WorkInspectorActions row={row} title={title} onIntent={onWorkIntent} />
      <GoogleWorkControls row={row} title={title} changed={onWorkChanged} /></>}
    {row.kind === "legacy_uncertain" && <p className="muted">This entry is not confirmed recorded work.</p>}
    <LedgerActions row={row} taskAvailable={taskAvailable} returnTo={returnTo} />
    <button type="button" onClick={goBack}>Back to selected entry</button>
  </>;
}

type PlanUpdate = { day: string; change: PlanLedgerChange };

function History({ day, dayRead, planUpdate, holdPlanActions, workUpdate, onWorkChanged, onRecordPlan, filters, changeFilters, selection, setSelection }: {
  dayRead: ReturnType<typeof useRead<Awaited<ReturnType<typeof readDay>>>>;
  selection: string | null; setSelection: React.Dispatch<React.SetStateAction<string | null>>;
  day: string; planUpdate: PlanUpdate | null; holdPlanActions: boolean; workUpdate?: WorkUpdate;
  filters: HistoryFilters; changeFilters: (filters: HistoryFilters) => void;
  onWorkChanged: (message: string, id: string | null) => void;
  onRecordPlan?: (plan: PlanRow, title: string) => void;
}) {
  const { read, retry } = dayRead;
  const [workIntent, setWorkIntent] = useState<WorkIntent>();
  const [exportRevision, setExportRevision] = useState(0);
  function refreshPlans({ saved, removedId }: PlanLedgerChange) {
    setExportRevision(n => n + 1);
    setSelection(current => saved?.id ?? (removedId === current ? null : current));
    retry();
  }
  useEffect(() => {
    function onTimerMutation(event: Event) {
      const result = (event as CustomEvent<TimerResult>).detail;
      if (result && "works" in result && Array.isArray(result.works) && "task_id" in result) {
        // Optional assignment changes attribution without replacing an open work/plan editor.
        setExportRevision(n => n + 1);
        retry();
        return;
      }
      if (result?.selected_existing || !result?.plan_revision || !result.timer?.scheduled_session_id) return;
      const { requested_scheduled_session_id: requested, captured_plan_id: captured } = result;
      if (requested && captured === result.timer.scheduled_session_id) {
        // Materialization is an identity change for this occurrence, not a new selection.
        setSelection(current => current === requested ? captured : current);
      }
      retry();
    }
    const onApproval = () => { setExportRevision(n => n + 1); retry(); };
    window.addEventListener("timetrace:timer-mutated", onTimerMutation);
    window.addEventListener(aiAppliedChanged, onApproval);
    return () => {
      window.removeEventListener("timetrace:timer-mutated", onTimerMutation);
      window.removeEventListener(aiAppliedChanged, onApproval);
    };
  }, [retry]);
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
      setExportRevision(n => n + 1);
      setSelection(workUpdate.id);
      requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
    }
  }, [workUpdate, retry]);
  const selected = read.status === "ready" ? read.data.items.find((row) => row.id === selection) : undefined;
  const filterFields = useRef<HTMLDivElement>(null);
  return <section aria-labelledby="history-title" className="history">
    <div className="panel">
      <div className="section-heading">
        <h2 id="history-title">History &amp; Plans</h2>
        <div className="agenda-ledger-tools"><span className="agenda-classification">Local time</span>
          <LedgerExport day={day} filters={filters} revision={exportRevision} /></div>
      </div>
      <div ref={filterFields}><HistoryFilterFields filters={filters} change={changeFilters} /></div>
      {read.status === "loading" && <p role="status">Loading day…</p>}
      {read.status === "failed" && <Retry noun="this day" action={retry} />}
      {read.status === "ready" && <>
        <LedgerEntries items={read.data.items} titles={read.data.task_titles} day={day}
          filters={filters} selection={selection} selectedButton={selectedButton} onSelect={id => {
            setSelection(id);
            requestAnimationFrame(() => {
              heading.current?.focus();
              if (matchMedia("(max-width: 44rem)").matches) heading.current?.scrollIntoView({ block: "start" });
            });
          }} />
      </>}
    </div>
    <aside id="entry-details" className="panel" aria-labelledby="details-title">
      <h2 id="details-title" tabIndex={-1} ref={heading}>Entry details</h2>
      {read.status === "ready" && selected ?
        <Inspector row={selected} title={rowTitle(selected, read.data.task_titles)}
          returnTo={pageHref(previewRoutes.agenda.preview, { date: day, entry: selected.id })}
          taskAvailable={Boolean("task_id" in selected && selected.task_id && Object.hasOwn(read.data.task_titles ?? {}, selected.task_id))}
          onRecordPlan={onRecordPlan} onWorkIntent={setWorkIntent} onWorkChanged={onWorkChanged} holdPlanActions={holdPlanActions} refresh={retry} selectCaptured={setSelection}
          goBack={() => {
            const button = selectedButton.current;
            const group = button?.closest("details");
            if (group) group.open = true;
            (button ?? filterFields.current?.querySelector("input"))?.focus();
          }} /> :
        <p className="muted">{selection ? (read.status === "ready" ? "This entry is not available in the selected Agenda day."
          : read.status === "loading" ? "Looking for this entry in the selected day…" : "Could not check this entry. Retry the day read.")
          : "Select an entry to inspect it."}</p>}
      <PlanInspectorActions plan={selected?.kind === "scheduled_session" && !("provider_backed" in selected) ? selected : undefined}
        title={read.status === "ready" && selected ? rowTitle(selected, read.data.task_titles) : ""}
        blocked={holdPlanActions} acknowledge={refreshPlans} />
    </aside>
    {/* A recovery-triggered ledger read must not replace another editor's captured draft. */}
    {workIntent && <WorkInspectorEditor intent={workIntent} onChanged={onWorkChanged} onClose={() => setWorkIntent(undefined)} />}
  </section>;
}

function App() {
  const [entry] = useState(() => agendaEntry(location.search));
  const [day, setDay] = useState(entry.day);
  const [selection, setSelection] = useState(entry.entry);
  const [mobile, setMobile] = useState(() => matchMedia(mobileAgenda).matches);
  useEffect(() => {
    const media = matchMedia(mobileAgenda);
    const update = () => setMobile(matchMedia(mobileAgenda).matches);
    media.addEventListener("change", update);
    window.addEventListener("resize", update);
    update();
    return () => {
      media.removeEventListener("change", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  const { status: googleStatus, revision } = useGoogle();
  const dayRead = useRead(readDay, day, 0, googleStatus?.connected ? revision : 0);
  const { read } = dayRead;
  const help = useRef<HTMLDialogElement>(null);
  function showDay(date: string) {
    if (date === day) return;
    setSelection(null);
    setDay(date);
  }
  const [historyFilters, setHistoryFilters] = useState<HistoryFilters>({ title: "", tag: "", note: "" });
  const work = useAgendaWork(day);
  const [createFrom, setCreateFrom] = useState<HTMLButtonElement | null>(null);
  const [planUpdate, setPlanUpdate] = useState<PlanUpdate | null>(null);
  const planHold = usePlanSafetyHold();
  const holdPlanActions = Boolean(planHold.operation || planHold.error);
  const timerShortcuts = useRef<TimerShortcuts>(null);
  const launcherShortcuts = useRef<LauncherShortcuts>(null);
  const launchIdle = useRef(true);
  useEffect(() => bindAgendaShortcuts(document, {
    select: index => timerShortcuts.current?.select(index),
    toggle: () => timerShortcuts.current?.toggle(),
    stop: () => timerShortcuts.current?.stop(),
    search: () => launcherShortcuts.current?.search(),
    start: () => launcherShortcuts.current?.start(),
  }), []);
  return <main className="agenda-page">
    <AgendaNavigation day={day} entry={selection} requestedTimer={entry.timer} />
    <div className="agenda-preview-body">
      <ActiveTimers shortcuts={timerShortcuts} holdPlanActions={holdPlanActions} adjustmentsByClock mobileDock={mobile}
        onTimerPlanChanged={() => setPlanUpdate({ day, change: {} })} />
      <AgendaFocus />
      <AgendaAssignment />
      <TaskToTime shortcuts={launcherShortcuts} idleValue={launchIdle} compact />
      <section aria-labelledby="day-title">
        <div className="agenda-activity-toolbar">
          <div className="day-controls">
            <h2 id="day-title">Activity</h2>
            <label className="day-field">Local date
              <input type="date" value={day} onChange={(e) => {
                const value = e.target.value;
                if (/^\d{4}-\d{2}-\d{2}$/.test(value)) showDay(value);
              }} />
            </label>
            <div className="day-buttons">
              <button type="button" onClick={() => showDay(shiftDay(day, -1))}>Previous day</button>
              <button type="button" onClick={() => showDay(localDay())}>Today</button>
              <button type="button" onClick={() => showDay(shiftDay(day, 1))}>Next day</button>
            </div>
          </div>
          <div className="agenda-activity-actions">
            <button type="button" className="agenda-plan-launch" onClick={event => {
              if (!planCreatePending()) setCreateFrom(event.currentTarget);
            }}>Plan session</button>
            <button type="button" disabled={work.recordingBlocked} onClick={work.openRecording}>Record actual work</button>
            <button type="button" className="agenda-help-launch" onClick={event => {
              event.currentTarget.focus();
              help.current?.showModal();
            }}>Shortcuts &amp; help</button>
          </div>
        </div>
        <PlanRecovery {...planHold} acknowledge={(change) => setPlanUpdate({ day, change })} />
        <ManualRecordingRecovery changed={work.journalChanged} onSaved={work.recordingSaved} />
        <SavedWorkRecovery />
        {work.update && <p role="status" className="work-notice">{work.update.message}</p>}
      </section>
      {read.status === "ready" && <LedgerProgress day={day} items={read.data.items}
        selected={read.data.items.find(row => row.id === selection)} />}
      <ActivityDiscovery tag={historyFilters.tag} idleValue={launchIdle}
        returnTo={pageHref(previewRoutes.agenda.preview, { date: day, ...(selection ? { entry: selection } : {}) })} />
      <dialog ref={help} className="app-dialog agenda-help-dialog" aria-labelledby="agenda-help-title">
        <h2 id="agenda-help-title">Shortcuts &amp; help</h2>
        <p>Outside editors and dialogs: Alt+Shift+1–9 selects an active timer; Alt+Shift+P pauses or resumes it;
          Alt+Shift+S opens its Stop review; Alt+Shift+F focuses Task to time; Alt+Shift+Enter starts the picked task.</p>
        <p>In Task to time, use ↑/↓ to choose and Enter to start. Tab only moves focus. Close matches need an explicit choice.</p>
        <form method="dialog" className="app-dialog-actions"><button type="submit">Close</button></form>
      </dialog>
      <AgendaDayEvents key={`all-day:${day}`} day={day} />
      <History key={day} day={day} dayRead={dayRead} planUpdate={planUpdate} holdPlanActions={holdPlanActions}
        selection={selection} setSelection={setSelection}
        workUpdate={work.update} onWorkChanged={work.changed} onRecordPlan={work.recordFromPlan}
        filters={historyFilters} changeFilters={setHistoryFilters} />
      {createFrom && <PlanCreate day={day} launcher={createFrom} close={() => setCreateFrom(null)}
        acknowledge={saved => setPlanUpdate({ day, change: { saved } })} />}
      {work.recording && <ManualRecording {...work.recording} onClose={work.closeRecording} onSaved={work.recordingSaved}
        journalChanged={work.journalChanged} />}
    </div>
  </main>;
}

export default App;
