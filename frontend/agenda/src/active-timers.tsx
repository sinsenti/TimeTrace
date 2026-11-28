import { useTimerWorkspace, type ActiveTimer } from "./timer-workspace";
import "./timer-workspace.css";

const stateLabels = { running: "Running", paused: "Paused", frozen: "Frozen · idle review needed" };
const observedTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });

function label(timer: ActiveTimer) {
  return timer.task_title ?? (timer.task_id ? `Task unavailable · ${timer.task_id.slice(-8)}` : "Unassigned");
}

function TimerSummary({ timer }: { timer: ActiveTimer }) {
  const elapsed = Math.floor(Math.max(0, timer.elapsed_seconds));
  const needsIdleReview = timer.state !== "frozen" && timer.idle_gaps.some(gap => !gap.decision);
  return <>
    <strong>{label(timer)}</strong>
    <span>{stateLabels[timer.state]}{needsIdleReview && " · idle review needed"}</span>
    <span className="elapsed">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")} elapsed</span>
  </>;
}

export function ActiveTimers() {
  const { state, control, quick, adjust } = useTimerWorkspace();
  const current = state.timers.find(timer => timer.id === state.selectedTimerId);
  const currentLink = current ? `/agenda-view?${new URLSearchParams({ timer: current.id })}` : "/agenda-view";
  const ownAck = current && state.receipt?.outcome === "acknowledged" &&
    state.lastResult?.operation_id === state.receipt.payload?.operation_id &&
    state.lastResult?.timer?.id === current.id && state.lastResult.timer.revision === current.revision;
  const blocked = state.pending || quick.pending || (!state.fresh && !ownAck) ||
    Boolean(state.receipt && state.receipt.outcome !== "acknowledged");
  const loading = !state.fresh && !state.message && !state.receipt;
  const canRetry = state.receipt?.outcome === "uncertain" && state.receipt.url &&
    /^(\/timers(?:\/correction-initialize)?|\/timers\/[^/]+\/(pause|resume|correction))$/.test(state.receipt.url);
  const hasGap = current?.idle_gaps.some(gap => !gap.decision);
  const hasInterval = current?.state === "running" ? Boolean(current.running_start) :
    current?.segments?.some(segment => segment.id === current.manual_pause_note_segment_id && !segment.recorded_work_id);
  const pauseOrResume = current?.state === "running" ? "pause" : "resume";
  return <section className="panel timer-panel" aria-labelledby="timers-title">
    <div className="section-heading">
      <h2 id="timers-title">Active timers</h2>
      <button type="button" disabled={state.pending} onClick={() => void control.refresh()}>Refresh timers</button>
    </div>
    {loading && <p role="status">Loading active timers…</p>}
    {state.fresh && state.timers.length === 0 && <p role="status">No active timers.</p>}
    {current && <div className="timer-current" role="group" aria-label="Selected timer">
      <div className="timer-summary"><TimerSummary timer={current} />
        <span className="muted">{current.scheduled_session_id ? "Linked to a scheduled plan" : "No linked plan"}</span>
      </div>
      <div className="timer-actions">
        <button type="button" disabled={blocked || Boolean(hasGap) || current.state === "frozen"}
          onClick={() => void control.act(current.id, pauseOrResume, { expected_revision: current.revision })}>
          {pauseOrResume === "pause" ? "Pause" : "Resume"}
        </button>
        <button type="button" aria-label="Remove 5 minutes" disabled={blocked || !hasInterval || hasGap}
          onClick={() => void adjust(current, -300)}>−5 min</button>
        <button type="button" aria-label="Add 5 minutes" disabled={blocked || !hasInterval || hasGap}
          onClick={() => void adjust(current, 300)}>+5 min</button>
      </div>
    </div>}
    {state.timers.length > 0 && <ul className="timers timer-choices" aria-label="Choose active timer">
      {state.timers.map(timer => <li key={timer.id}>
        <button type="button" aria-pressed={timer.id === current?.id}
          aria-label={`Select ${label(timer)} · ${timer.id.slice(-8)}`} onClick={() => control.select(timer.id)}>
          <TimerSummary timer={timer} />
        </button>
      </li>)}
    </ul>}
    {state.observed_at && <p className="muted">As of <time dateTime={state.observed_at}>{observedTime.format(new Date(state.observed_at))}</time></p>}
    {!state.fresh && state.message.includes("status unavailable") && <div className="read-error">
      <button type="button" aria-label="Retry active timers" onClick={() => void control.refresh()}>Retry</button>
    </div>}
    <p role="status" className="timer-notice">
      {state.pending ? "Submitting timer operation…" : state.message ||
        (state.receipt?.outcome === "uncertain" ? "Timer outcome unknown. Check the saved operation before sending new actions." :
          state.receipt?.outcome === "acknowledged" ? "Timer operation acknowledged; refreshing status." : "")}
    </p>
    <p role="status" className="timer-notice">{quick.message}</p>
    {state.receipt && <div className="timer-actions" aria-label="Operation recovery">
      {state.receipt.outcome === "uncertain" && state.receipt.payload && <button type="button"
        disabled={state.pending} onClick={() => void control.recover()}>Check saved operation</button>}
      {canRetry && <button type="button" disabled={state.pending} onClick={() => void control.retry()}>Retry same operation</button>}
      {state.receipt.outcome === "legacy" && <p>Resolve this hold in the existing timer controls.</p>}
    </div>}
    <p><a className="timer-fallback" href={currentLink}>Stop &amp; record, review idle time, or manage timers in the current Agenda</a></p>
  </section>;
}
