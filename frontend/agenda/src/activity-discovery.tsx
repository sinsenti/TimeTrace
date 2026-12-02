import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ActivityActions, PinManager, PinnedActivities, useActivityPins } from "./activity-pins";
import type { ActivityPriority, LauncherState, LauncherTask } from "./task-to-time";
import { timerTransport } from "./timer-transport";
import { useTimerWorkspace, type TimerResult } from "./timer-workspace";
import "./activity-discovery.css";

const priorities = [["high", "High priority"], ["medium", "Medium priority"], ["low", "Low priority"],
  ["none", "No priority"]] as const;

function ActivityMetadata({ task }: { task: LauncherTask }) {
  return <small className="metadata">
    {task.parent_title && <span>{task.parent_title}</span>}
    {task.completed && <span>Completed</span>}
    {task.scheduled_state === "now" && <span>Scheduled now</span>}
    {task.scheduled_state === "soon" && task.scheduled_start && <span>Scheduled {new Date(task.scheduled_start)
      .toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>}
    {task.recorded_hours != null && task.recorded_hours > 0 && <span>{Number(task.recorded_hours.toFixed(1))} h recorded · last 30 days</span>}
  </small>;
}

function PriorityActivities({ tag, idleValue, returnTo }: { tag: string; idleValue: RefObject<boolean>; returnTo: string }) {
  const { state, control, quick } = useTimerWorkspace();
  const [published, publish] = useState<LauncherState>();
  const quickPending = useRef(quick.pending);
  useLayoutEffect(() => { quickPending.current = quick.pending; }, [quick.pending]);
  const [launcher] = useState(() => createTimerTaskLauncher({
    api: timerTransport, control, view: "priority", filterOnly: true,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    available: () => !quickPending.current, pauseWhenIdle: () => idleValue.current, onState: publish,
  }));
  useLayoutEffect(() => {
    void launcher.tag(tag);
  }, [launcher, tag]);
  useEffect(() => {
    const reconcile = (event: Event) => launcher.reconcile((event as CustomEvent<TimerResult>).detail);
    window.addEventListener("timetrace:timer-mutated", reconcile);
    return () => window.removeEventListener("timetrace:timer-mutated", reconcile);
  }, [launcher]);
  const model = published ?? launcher.snapshot();
  const loading = !published || model.loading;
  const failed = model.message.startsWith("Activity filter unavailable");
  const blocked = loading || model.pending || quick.pending || !canStartTaskFromTimerState(state);
  return <>
    <div className="activity-filter-fields">
      <label>Filter activities<input type="search" maxLength={200} autoComplete="off" value={model.query}
        placeholder="Filter by activity title…" aria-controls="activity-priority-results" aria-busy={loading}
        onChange={event => void launcher.input(event.target.value)} onKeyDown={event => {
          // This search is not a chooser. In particular native Escape must not clear the filter.
          if (!event.nativeEvent.isComposing && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
            (event.key === "Escape" || event.key === "Enter")) event.preventDefault();
        }} /></label>
      <label className="activity-completed"><input type="checkbox" checked={model.includeCompleted}
        onChange={event => void launcher.includeCompleted(event.target.checked)} /> Include completed</label>
      <label className="activity-priority-field">Priority<select value={model.priority}
        onChange={event => void launcher.priority(event.target.value as ActivityPriority)}>
        <option value="all">Any priority</option>
        <option value="high">High</option><option value="medium">Medium</option>
        <option value="low">Low</option><option value="none">No priority</option>
      </select></label>
    </div>
    <p className="muted">Filter activities narrows this list only. Use Start on a row to begin. Schedule hints do not attach a plan.</p>
    <p role="status" className="timer-notice">{model.pending ? "Starting activity…" : model.actionMessage}</p>
    <div id="activity-priority-results" aria-busy={loading}>
      {loading ? <p role="status">Finding activities…</p> : failed ? <div className="read-error">
        <p role="alert">{model.message}</p><button type="button" onClick={() => void launcher.refresh()}>Retry activities</button>
      </div> : <>
        <p className="muted">Up to 20 results. Filter by priority or title to look further.</p>
        {model.message && <p role="status">{model.message}</p>}
        {priorities.map(([priority, label]) => {
          if (model.priority !== "all" && model.priority !== priority) return null;
          const rows = model.rows.filter(task => {
            const value = task.priority?.toLowerCase();
            return priority === "none" ? !priorities.some(([known]) => known === value) : value === priority;
          });
          if (model.query.trim() && !rows.length) return null;
          const expanded = !model.collapsedGroups.includes(`default:${priority}`);
          const id = `activity-priority-${priority}`;
          return <section className="activity-priority-group" key={priority}>
            <h3><button type="button" aria-expanded={expanded} aria-controls={id}
              onClick={() => launcher.toggleGroup("default", priority)}>
              <span>{label}</span><span className="agenda-group-count"> ({rows.length})</span>
            </button></h3>
            <ul className="activity-rows" id={id} hidden={!expanded}>
              {rows.length === 0 && <li className="muted">No tasks in this result list.</li>}
              {rows.map(task => <li key={task.id}>
                <div><strong>{task.title}</strong><ActivityMetadata task={task} /></div>
                <ActivityActions task={task} returnTo={returnTo} blocked={blocked} start={() => {
                  const index = launcher.snapshot().rows.findIndex(row => row.id === task.id && row.title === task.title);
                  if (index !== -1 && launcher.choose(index)) void launcher.start({ explicitButton: true });
                }} />
              </li>)}
            </ul>
          </section>;
        })}
      </>}
    </div>
  </>;
}

export function ActivityDiscovery({ tag, idleValue, returnTo }: { tag: string; idleValue: RefObject<boolean>; returnTo: string }) {
  const [pinned, showPinned] = useState(false);
  const [manager, setManager] = useState<HTMLButtonElement | null>(null);
  const pins = useActivityPins();
  return <section className="panel activity-discovery" aria-labelledby="activity-discovery-title">
    <div className="section-heading">
      <h2 id="activity-discovery-title">Start an activity</h2>
      <button type="button" onClick={event => setManager(event.currentTarget)}>Manage pins</button>
    </div>
    <div className="agenda-activity-views">
      <nav className="activity-view-buttons" aria-label="Activity list">
        <button type="button" aria-pressed={!pinned} onClick={() => showPinned(false)}>By priority</button>
        <button type="button" aria-pressed={pinned} onClick={() => showPinned(true)}>Pinned activities</button>
      </nav>
      <p className="muted"><a href="#agenda-task-tag">Task tag</a> filters priority results by task tags and History &amp; Plans by saved entry or plan tags.</p>
    </div>
    {/* Preserve the priority filter and group choices while browsing pins. */}
    <div hidden={pinned}><PriorityActivities tag={tag.trim().toLowerCase()} idleValue={idleValue} returnTo={returnTo} /></div>
    {pinned && <PinnedActivities pins={pins} returnTo={returnTo} />}
    {manager && <PinManager pins={pins} launcher={manager} close={() => setManager(null)} />}
  </section>;
}
