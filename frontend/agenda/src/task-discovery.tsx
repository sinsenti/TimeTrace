import { useEffect, useRef, useState } from "react";
import type { components } from "./api.generated";
import { timerTransport } from "./timer-transport";
import { useTimerWorkspace, type TimerController, type TimerResult, type TimerState } from "./timer-workspace";

type Task = components["schemas"]["TaskLauncherRead"]["suggestions"][number];
type LauncherState = { query: string; rows: Task[]; loading: boolean; pending: boolean; message: string; actionMessage: string };
declare global {
  function canStartTaskFromTimerState(state: TimerState): boolean;
  function createTimerTaskLauncher(options: {
    api: typeof timerTransport; control: TimerController; view: "priority"; timezone: string;
    available(): boolean; onState(state: LauncherState): void; pauseWhenIdle(): boolean;
  }): {
    snapshot(): LauncherState;
    input(value: string): Promise<void>;
    refresh(): Promise<void>;
    choose(index: number): boolean;
    start(options: { explicitButton: boolean }): Promise<boolean>;
    reconcile(result: TimerResult): boolean;
  };
}

export function TaskDiscovery() {
  const { state, control, quick } = useTimerWorkspace();
  const [published, publish] = useState<LauncherState>();
  const [idle, setIdle] = useState(true);
  const idleValue = useRef(idle);
  const quickPending = useRef(quick.pending);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const clearedSearch = (next: LauncherState) => !next.query && !next.loading && !next.message &&
    Boolean(next.actionMessage) && next.rows.length === 0;
  const [launcher] = useState(() => createTimerTaskLauncher({
    api: timerTransport, control, view: "priority", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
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
  useEffect(() => {
    const reconcile = (event: Event) => launcher.reconcile((event as CustomEvent<TimerResult>).detail);
    window.addEventListener("timetrace:timer-mutated", reconcile);
    void launcher.refresh();
    return () => window.removeEventListener("timetrace:timer-mutated", reconcile);
  }, [launcher]);
  const model = published ?? launcher.snapshot();
  useEffect(() => {
    if (clearedSearch(model)) void launcher.refresh();
  }, [launcher, model]);
  const loading = !published || model.loading;
  const error = !loading && model.message.startsWith("Task suggestions unavailable");
  const startBlocked = model.pending || quick.pending || !canStartTaskFromTimerState(state);
  const blocked = startBlocked || loading;
  return <section className="panel discovery" aria-labelledby="discovery-title">
    <h2 id="discovery-title">Task to time</h2>
    <label htmlFor="task-search">Search by task title</label>
    <input id="task-search" ref={search} type="search" value={model.query} maxLength={200} autoComplete="off"
      onChange={(event) => void launcher.input(event.target.value)} />
    <label className="launch-idle"><input type="checkbox" checked={idle} onChange={(event) => {
      idleValue.current = event.target.checked;
      setIdle(event.target.checked);
    }} /> Pause when idle</label>
    <button type="button" disabled={startBlocked} onClick={() => {
      if (!quickPending.current && !launcher.snapshot().pending && canStartTaskFromTimerState(control.snapshot())) {
        void control.start({ task_id: null, pause_when_idle: idleValue.current }, null, { preservePage: true });
      }
    }}>Start unassigned</button>
    <p className="muted">Up to 20 matches, ranked by priority and recent recorded work. Choose Start for a task; a schedule hint does not link the timer.</p>
    {loading && <p role="status">Loading tasks…</p>}
    {error && <div className="read-error"><p role="alert">Could not load tasks.</p>
      <button type="button" aria-label="Retry tasks" onClick={() => void launcher.refresh()}>Retry</button>
    </div>}
    {!error && !loading && model.rows.length === 0 && !model.actionMessage && <p role="status">
      {model.query.trim() ? "No matching tasks." : "No available tasks."}
    </p>}
    {model.rows.length > 0 && <ul ref={results} className="tasks launch-results" aria-label="Discovered tasks">
      {model.rows.map((task) => <li key={task.id}>
        <div className="launch-task-label"><strong>{task.title}</strong>
          <div className="metadata">
            {task.parent_title && <span>{task.parent_title}</span>}
            {task.priority && <span>Priority: {task.priority}</span>}
            {task.scheduled_state && <span>{task.scheduled_state === "now" ? "Scheduled now" : "Scheduled soon"}</span>}
            {task.match_kind === "fuzzy" && <span>Close match</span>}
          </div>
        </div>
        <button type="button" disabled={blocked} aria-label={`Start timer for ${task.title}`}
          onKeyDown={(event) => { if (event.repeat || event.nativeEvent.isComposing) event.preventDefault(); }}
          onClick={() => {
            const index = launcher.snapshot().rows.findIndex(row => row.id === task.id && row.title === task.title);
            if (index !== -1 && launcher.choose(index)) void launcher.start({ explicitButton: true });
          }}>Start</button>
      </li>)}
    </ul>}
    <p className="timer-notice" role="status">{model.pending ? "Starting selected task…" : model.actionMessage}</p>
  </section>;
}
