import { useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type Ref, type RefObject } from "react";
import { handleTaskSearchKey, preventRepeatedButtonActivation, type LauncherShortcuts } from "./agenda-keyboard";
import type { components } from "./api.generated";
import { timerTransport } from "./timer-transport";
import { hostedTaskWorkspace } from "./hosted-workspace";
import { useTimerWorkspace, type TimerController, type TimerResult, type TimerState } from "./timer-workspace";

type LauncherSuggestion = components["schemas"]["TaskLauncherSuggestionRead"];
type LauncherEvidence = "parent_title" | "recorded_hours" | "scheduled_state" | "scheduled_start";
// Both backends return the same bounded ranking and context contract.
export type LauncherTask = Omit<LauncherSuggestion, LauncherEvidence> & Partial<Pick<LauncherSuggestion, LauncherEvidence>>;
export type ActivityPriority = "all" | "high" | "medium" | "low" | "none";
export type LauncherState = {
  query: string; rows: LauncherTask[]; activeIndex: number; open: boolean; loading: boolean; pending: boolean;
  message: string; actionMessage: string; includeCompleted: boolean; priority: ActivityPriority; collapsedGroups: string[];
};
declare global {
  function canStartTaskFromTimerState(state: TimerState): boolean;
  function createTimerTaskLauncher(options: {
    api: Pick<typeof timerTransport, "post"> & { get(url: string): Promise<unknown> }; control: TimerController; view: "suggested" | "priority"; timezone: string; filterOnly?: boolean;
    available(): boolean; onState(state: LauncherState): void; pauseWhenIdle(): boolean;
  }): {
    snapshot(): LauncherState;
    input(value: string): Promise<void>;
    tag(value: string): Promise<void>;
    priority(value: ActivityPriority): Promise<void>;
    includeCompleted(value: boolean): Promise<void>;
    toggleGroup(match: "default", priority: Exclude<ActivityPriority, "all">): boolean;
    refresh(): Promise<void>;
    focus(): Promise<void>;
    close(): void;
    key(event: KeyboardEvent): boolean | Promise<boolean>;
    choose(index: number): boolean;
    start(options?: { explicitButton: boolean }): Promise<boolean>;
    reconcile(result: TimerResult): boolean;
  };
}

const phoneQuery = "(max-width: 44rem)";
const phoneMatches = () => matchMedia(phoneQuery).matches;
function subscribePhone(change: () => void) {
  const media = matchMedia(phoneQuery);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

export function TaskToTime({ shortcuts, idleValue, compact = false }: {
  shortcuts: Ref<LauncherShortcuts>; idleValue: RefObject<boolean>; compact?: boolean;
}) {
  const { state, control, quick } = useTimerWorkspace();
  const phone = useSyncExternalStore(subscribePhone, phoneMatches);
  const [published, publish] = useState<LauncherState>();
  const [idle, setIdle] = useState(idleValue.current);
  const quickPending = useRef(quick.pending);
  const search = useRef<HTMLInputElement>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const results = useRef<HTMLUListElement>(null);
  const clearedSearch = (next: LauncherState) => !next.query && !next.loading && !next.message &&
    Boolean(next.actionMessage) && next.rows.length === 0;
  const [launcher] = useState(() => createTimerTaskLauncher({
    api: timerTransport, control, view: "suggested", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    available: () => !quickPending.current,
    pauseWhenIdle: () => idleValue.current,
    onState: (next) => {
      if (clearedSearch(next) && results.current?.contains(document.activeElement)) {
        search.current?.focus({ preventScroll: true });
      }
      publish(next);
    },
  }));
  useEffect(() => { quickPending.current = quick.pending; }, [quick.pending]);
  useImperativeHandle(shortcuts, () => ({
    search: () => search.current?.focus(),
    start: () => { void launcher.start(); },
  }), [launcher]);
  useEffect(() => {
    const reconcile = (event: Event) => launcher.reconcile((event as CustomEvent<TimerResult>).detail);
    window.addEventListener("timetrace:timer-mutated", reconcile);
    void launcher.refresh();
    return () => window.removeEventListener("timetrace:timer-mutated", reconcile);
  }, [launcher]);
  const model = published ?? launcher.snapshot();
  useEffect(() => {
    if (clearedSearch(launcher.snapshot())) void launcher.refresh();
  }, [launcher, model]);
  const loading = !published || model.loading;
  const error = !loading && model.message.startsWith("Task suggestions unavailable");
  const startBlocked = model.pending || quick.pending || !canStartTaskFromTimerState(state);
  const blocked = startBlocked || loading;
  const selected = model.open ? model.rows[model.activeIndex] : undefined;
  useEffect(() => {
    if (!selected || !results.current || document.activeElement !== search.current) return;
    const list = results.current;
    const row = list.querySelector('[data-selected="true"]')?.getBoundingClientRect();
    if (!row) return;
    const bounds = list.getBoundingClientRect();
    if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom;
    else if (row.top < bounds.top) list.scrollTop += row.top - bounds.top;
  }, [selected]);
  function openChooser() {
    if (compact) setShowSuggestions(true);
    const next = launcher.snapshot();
    if (!next.open && !next.pending && !clearedSearch(next)) void launcher.focus();
  }
  const field = <input id="task-search" ref={search} type="search" value={model.query} maxLength={200} autoComplete="off"
    placeholder={compact ? "Find an activity…" : undefined} aria-label={compact ? "Search by task title" : undefined}
    aria-keyshortcuts="Alt+Shift+F" aria-describedby="task-search-help" aria-controls="task-search-results" aria-busy={loading}
    onFocus={openChooser} onPointerDown={openChooser}
    onChange={(event) => { if (compact) setShowSuggestions(true); void launcher.input(event.target.value); }}
    onKeyDown={(event) => void handleTaskSearchKey(document, launcher, event.nativeEvent)} />;
  const chooserSettings = <>
    <p className={phone ? "preview-visually-hidden" : "muted"} id="task-search-help">{phone ?
      "Use the Start button beside the task you want to time." :
      "Use ↑/↓ to choose and Enter to start. Escape dismisses the choice without clearing your search. " +
      "Tab only moves focus. Close matches need an explicit choice."}</p>
    {model.open && model.rows.length > 0 && <p className="muted" role="status">{selected ? `Selected: ${selected.title}` :
      phone ? "No task selected." : "No task selected. Choose a close match with an arrow key or its Start button."}</p>}
    <label className="launch-idle"><input type="checkbox" checked={model.includeCompleted}
      onChange={event => void launcher.includeCompleted(event.target.checked)} /> Include completed</label>
  </>;
  const startControls = <>
    {!hostedTaskWorkspace && <label className="launch-idle"><input type="checkbox" checked={idle} onChange={(event) => {
      idleValue.current = event.target.checked;
      setIdle(event.target.checked);
    }} /> Pause when idle</label>}
    <button type="button" className="agenda-start-unassigned" disabled={startBlocked} onKeyDown={event => preventRepeatedButtonActivation(event.nativeEvent)} onClick={() => {
      if (!quickPending.current && !launcher.snapshot().pending && canStartTaskFromTimerState(control.snapshot())) {
        void control.start({ task_id: null, pause_when_idle: idleValue.current }, null, { preservePage: true });
      }
    }}>Start unassigned</button>
  </>;
  const resultStatus = <>
    {loading && <p role="status">Loading tasks…</p>}
    {error && <div className="read-error"><p role="alert">Could not load tasks.</p>
      <button type="button" aria-label="Retry tasks" onClick={() => void launcher.refresh()}>Retry</button>
    </div>}
  </>;
  const taskSuggestions = <>
    {!phone && <p className="muted">Up to 20 suggestions: scheduled tasks first when search is empty. Search ranks title matches, then priority and recent recorded work. A schedule hint does not link the timer.</p>}
    {!compact ? resultStatus : loading && <p role="status">Loading tasks…</p>}
    {!error && !loading && model.rows.length === 0 && !model.actionMessage && <p role="status">
      {model.query.trim() ? "No matching tasks." : "No available tasks."}
    </p>}
    <ul id="task-search-results" ref={results} className="tasks launch-results" aria-label="Task suggestions" hidden={!model.rows.length}>
      {model.rows.map((task, index) => <li key={task.id} data-selected={model.open && index === model.activeIndex}>
        <div className="launch-task-label"><strong>{task.title}</strong>
          <div className="metadata">
            {task.parent_title && <span>{task.parent_title}</span>}
            {task.completed && <span>Completed</span>}
            {task.priority && <span>Priority: {task.priority}</span>}
            {task.scheduled_state && <span>{task.scheduled_state === "now" ? "Scheduled now" : "Scheduled soon"}</span>}
            {task.match_kind === "exact" && <span>Exact title</span>}
            {task.match_kind === "fuzzy" && <span>Close match</span>}
          </div>
        </div>
        <button type="button" disabled={blocked} aria-label={`Start timer for ${task.title}`}
          onKeyDown={event => preventRepeatedButtonActivation(event.nativeEvent)}
          onClick={() => {
            const index = launcher.snapshot().rows.findIndex(row => row.id === task.id && row.title === task.title);
            if (index !== -1 && launcher.choose(index)) void launcher.start({ explicitButton: true });
          }}>Start</button>
      </li>)}
    </ul>
  </>;
  return <section className="panel discovery" aria-labelledby="task-to-time-title">
    {compact ? <>
      <div className="agenda-task-strip">
        <h2 id="task-to-time-title">Task to time</h2>
        {field}
        {startControls}
        <button type="button" className="agenda-suggestions-toggle" aria-expanded={showSuggestions}
          aria-controls="agenda-task-suggestions" onClick={() => {
            if (showSuggestions) launcher.close();
            else if (!model.rows.length && !model.loading) void launcher.refresh();
            setShowSuggestions(!showSuggestions);
          }}>Task suggestions</button>
      </div>
      <div id="agenda-task-suggestions" className="agenda-task-suggestions" hidden={!showSuggestions}>
        {chooserSettings}
        {taskSuggestions}
      </div>
      {error && resultStatus}
    </> : <>
      <h2 id="task-to-time-title">Task to time</h2>
      <label htmlFor="task-search">Search by task title</label>
      {field}
      {chooserSettings}
      {startControls}
      {taskSuggestions}
    </>}
    <p className="timer-notice" role="status">{model.pending ? "Starting selected task…" : model.actionMessage}</p>
  </section>;
}
