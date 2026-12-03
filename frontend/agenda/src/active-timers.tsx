import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { preventRepeatedButtonActivation, type TimerShortcuts } from "./agenda-keyboard";
import { useTimerWorkspace, type ActiveTimer, type TimerController } from "./timer-workspace";
import { formatTimerClock, formatTimerElapsed } from "./timer-display";
import { IdleReview } from "./idle-review";
import { LegacyTimerRecovery } from "./legacy-timer-recovery";
import { TimerEntryNote } from "./timer-entry-note";
import { TimerPlanContext } from "./timer-plan-context";
import { ActiveTimeCorrection } from "./active-time-correction";
import "./timer-workspace.css";
import { hostedTaskWorkspace } from "./hosted-workspace";

// Reuse the legacy presenter so the exact preview evidence and policies stay aligned.
declare function mountStopReview(options: {
  document: Document; control: TimerController; id: string; timerLabel: string;
  launcher: HTMLButtonElement; returnFocus(): HTMLButtonElement | null;
}): Promise<HTMLDialogElement | null>;

const stateLabels = { running: "Running", paused: "Paused", frozen: "Frozen · idle review needed" };
const observedTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
type OpeningReview = { timerId: string; reviewId: string; generation: number; launcher: HTMLButtonElement; origin: Element | null };

function label(timer: ActiveTimer) {
  return timer.task_title ?? (timer.task_id ? `Task unavailable · ${timer.task_id.slice(-8)}` : "Unassigned");
}

function TimerSummary({ timer, fresh, besideClock }: { timer: ActiveTimer; fresh: boolean; besideClock?: React.ReactNode }) {
  const needsIdleReview = timer.state !== "frozen" && timer.idle_gaps.some(gap => !gap.decision);
  return <>
    <strong>{label(timer)}</strong>
    <span>{stateLabels[timer.state]}{needsIdleReview && " · idle review needed"}</span>
    <span className="elapsed">{formatTimerElapsed(timer.elapsed_seconds, fresh)}</span>
    {besideClock}
  </>;
}

export function ActiveTimers({ shortcuts, holdPlanActions, onTimerPlanChanged, onSelectTimer, adjustmentsByClock, mobileDock = false }: {
  shortcuts: Ref<TimerShortcuts>; holdPlanActions: boolean; onTimerPlanChanged: () => void;
  onSelectTimer?: (id: string) => void;
  adjustmentsByClock?: boolean;
  mobileDock?: boolean;
}) {
  const { state, control, quick, noteView, adjust } = useTimerWorkspace();
  const [openingStop, setOpeningStop] = useState(false);
  const [stopNotice, setStopNotice] = useState("");
  const [review, setReview] = useState<OpeningReview>();
  const opening = useRef(false);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const toggleButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const noteDetails = useRef<HTMLDetailsElement>(null);
  const mobileControls = useRef<HTMLButtonElement>(null);
  const dockTimer = useRef<HTMLButtonElement>(null);
  const moreId = useId();
  const [moreOpen, setMoreOpen] = useState(false);
  const current = state.timers.find(timer => timer.id === state.selectedTimerId);
  const docked = mobileDock && Boolean(current);
  const otherTimers = docked ? state.timers.filter(timer => timer.id !== current?.id) : [];
  // Acknowledgement settles intent; a status GET, not the receipt, makes
  // targeted changes available again.
  const blocked = !state.fresh || state.pending || Boolean(state.receipt) || quick.pending || openingStop;
  const loading = !state.fresh && !state.message && !state.receipt;
  const canRetry = state.receipt?.outcome === "uncertain" && state.receipt.url &&
    (!hostedTaskWorkspace || /^\/timers(?:\/[^/]+\/(pause|resume|resolve))?$/.test(state.receipt.url)) &&
    /^(\/timers(?:\/correction-initialize)?|\/timer-focus\/(defaults|initialize)|\/timers\/[^/]+\/(pause|resume|resolve|note|idle_preference|correction|focus-action|focus-settings))$/.test(state.receipt.url);
  const hasGap = current?.idle_gaps.some(gap => !gap.decision);
  const hasInterval = current?.state === "running" ? Boolean(current.running_start) :
    current?.segments?.some(segment => segment.id === current.manual_pause_note_segment_id && !segment.recorded_work_id);
  const pauseOrResume = current?.state === "running" ? "pause" : "resume";
  const dockStatus = state.receipt && state.receipt.outcome !== "acknowledged" ? "Recovery needed"
    : hasGap || current?.state === "frozen" ? "Idle review needed" : !state.fresh ? "Last known" : current ? stateLabels[current.state] : "";

  function showMobileControls() {
    setMoreOpen(true);
    mobileControls.current?.focus();
    mobileControls.current?.scrollIntoView({ block: "center" });
  }

  async function toggleTimer(timer: ActiveTimer, action: "pause" | "resume", otherLauncher?: HTMLButtonElement) {
    const latest = control.snapshot();
    const target = latest.timers.find(item => item.id === timer.id);
    if (!latest.fresh || latest.pending || latest.receipt || quick.pending || opening.current ||
      (!otherLauncher && latest.selectedTimerId !== timer.id) || target?.revision !== timer.revision ||
      target.state !== (action === "pause" ? "running" : "paused") || target.idle_gaps.some(gap => !gap.decision)) return;
    if (await control.act(target.id, action, { expected_revision: target.revision }) && otherLauncher &&
      control.snapshot().selectedTimerId === target.id &&
      (document.activeElement === otherLauncher || document.activeElement === document.body)) {
      dockTimer.current?.focus({ preventScroll: true });
    }
  }

  function selectTimer(id: string) {
    setStopNotice("");
    if (control.select(id)) onSelectTimer?.(id);
  }
  useImperativeHandle(shortcuts, () => ({
    select: index => {
      const timer = control.snapshot().timers[index];
      if (timer) selectTimer(timer.id);
    },
    toggle: () => {
      const latest = control.snapshot();
      if (current && latest.selectedTimerId === current.id &&
        latest.timers.find(timer => timer.id === current.id)?.revision === current.revision) toggleButton.current?.click();
    },
    // Use the actual Stop button so review eligibility, draft guards and focus stay identical.
    stop: () => stopButton.current?.click(),
  }));

  function finishOpening() {
    opening.current = false;
    setOpeningStop(false);
    setReview(undefined);
  }

  useEffect(() => {
    if (!review) return;
    const after = control.snapshot();
    // The writer starts its own status GET. A later poll may supersede it;
    // wait for the controller's published status, not a particular GET promise.
    if (after.selectionGeneration === review.generation && (!after.fresh || after.pending || after.receipt) &&
      !after.message.includes("Timer status unavailable")) return;
    const paused = after.timers.find(item => item.id === review.timerId);
    finishOpening();
    // ACK/recovery never substitutes for a display read, or opens a late modal
    // over a new selection, editor, or review created in another window.
    if (!after.fresh || after.pending || after.receipt || after.selectionGeneration !== review.generation ||
      after.selectedTimerId !== review.timerId || paused?.state !== "paused" ||
      paused.stop_review?.id !== review.reviewId || paused.stop_review.timer_revision !== paused.revision ||
      document.querySelector("dialog[open]") ||
      (document.activeElement !== review.origin && document.activeElement !== document.body)) {
      setStopNotice("Review not opened. Check current timer status, then choose Stop & record again.");
      return;
    }
    void mountStopReview({ document, control, id: paused.id, timerLabel: label(paused), launcher: review.launcher,
      returnFocus: () => refreshButton.current }).catch(() => {
      setStopNotice("Could not open Stop review. Refresh status, then reopen Stop.");
    });
  }, [control, review, state]);

  async function reviewStop(timer: ActiveTimer, launcher: HTMLButtonElement) {
    const before = control.snapshot();
    const target = before.timers.find(item => item.id === before.selectedTimerId);
    if (opening.current || quick.pending || !before.fresh || before.pending || before.receipt ||
      target?.id !== timer.id || target.revision !== timer.revision || target.state === "frozen" ||
      target.idle_gaps.some(gap => !gap.decision)) return;
    if (noteView.current?.hasDraft(timer.id)) {
      setStopNotice("Save the Entry note draft or explicitly discard its changes before Stop & record.");
      if (docked) {
        setMoreOpen(true);
        requestAnimationFrame(() => noteDetails.current?.querySelector("summary")?.focus());
      }
      if (noteDetails.current) noteDetails.current.open = true;
      return;
    }
    if (typeof mountStopReview !== "function") {
      setStopNotice("Stop review unavailable. Reload before stopping.");
      return;
    }
    const origin = document.activeElement;
    opening.current = true;
    setOpeningStop(true);
    setStopNotice("");
    let reviewId = target.state === "paused" && target.stop_review?.timer_revision === target.revision ?
      target.stop_review.id : undefined;
    const reopening = Boolean(reviewId);
    try {
      const prepared = await control.act(target.id, "stop", { expected_revision: target.revision }, result => {
        reviewId = result.timer?.stop_review?.id;
      });
      if (prepared && reopening) await control.refresh();
      if (prepared && reviewId) {
        setReview({ timerId: target.id, reviewId, generation: before.selectionGeneration, launcher, origin });
        return;
      }
      if (prepared) setStopNotice("Review not confirmed. Refresh status, then choose Stop & record again.");
    } catch {
      setStopNotice("Could not open Stop review. Refresh status, then choose Stop & record again.");
    }
    finishOpening();
  }

  const adjustments = !hostedTaskWorkspace && current && <>
    <button type="button" aria-label="Remove 5 minutes" disabled={blocked || !hasInterval || hasGap}
      onClick={() => void adjust(current, -300)}>−5 min</button>
    <button type="button" aria-label="Add 5 minutes" disabled={blocked || !hasInterval || hasGap}
      onClick={() => void adjust(current, 300)}>+5 min</button>
  </>;
  const toggleAction = current && <button type="button" ref={toggleButton} aria-keyshortcuts="Alt+Shift+P"
      disabled={blocked || Boolean(hasGap) || current.state === "frozen"}
      onClick={() => void toggleTimer(current, pauseOrResume)}>
      {pauseOrResume === "pause" ? "Pause" : "Resume"}
    </button>;
  const stopAction = current && <button type="button" ref={stopButton} className={docked ? "agenda-dock-stop" : undefined}
      aria-keyshortcuts="Alt+Shift+S" aria-label={docked ? "Stop & record" : undefined}
      disabled={blocked || Boolean(hasGap) || current.state === "frozen"}
      onClick={event => void reviewStop(current, event.currentTarget)}>{docked ? "Stop" : "Stop & record"}</button>;
  return <section className="panel timer-panel" aria-labelledby="timers-title"
    data-empty={state.fresh && state.timers.length === 0} data-has-timer={Boolean(current)} onKeyDown={event => {
    if (event.target instanceof Element && event.target.closest("button")) preventRepeatedButtonActivation(event.nativeEvent);
  }}>
    <div className="section-heading">
      <h2 id="timers-title">Active timers</h2>
      <button type="button" ref={refreshButton} disabled={state.pending} onClick={() => void control.refresh()}>Refresh timers</button>
    </div>
    {docked && current && <div className="agenda-live-summary">
      <strong>{label(current)}</strong><span>{dockStatus}</span>
    </div>}
    {otherTimers.length > 0 && <section className="agenda-other-timers" aria-label="Other timers">
      <h3>Other timers</h3>
      <ul>{otherTimers.map(timer => {
        const gapNeedsReview = timer.idle_gaps.some(gap => !gap.decision);
        const resumable = timer.state === "paused" && !gapNeedsReview;
        const timerLabel = label(timer), clock = formatTimerClock(timer.elapsed_seconds);
        return <li key={timer.id}>
          <div><strong>{timerLabel}</strong>
            <span>{gapNeedsReview ? "Idle review needed" : stateLabels[timer.state]}
              {clock ? ` · ${clock}${state.fresh ? "" : " · last known"}` : " · Elapsed unavailable"}</span>
          </div>
          {resumable ? <button type="button" disabled={blocked} aria-label={`Resume ${timerLabel}`}
            onClick={event => void toggleTimer(timer, "resume", event.currentTarget)}>Resume</button>
            : <button type="button" aria-label={`Select ${timerLabel}`}
              onClick={event => { selectTimer(timer.id); if (document.activeElement === event.currentTarget) dockTimer.current?.focus({ preventScroll: true }); }}>Select</button>}
        </li>;
      })}</ul>
    </section>}
    {docked && current && <div className="agenda-timer-dock" role="group" aria-label="Selected timer">
      <button type="button" className="agenda-dock-timer" ref={dockTimer} onClick={showMobileControls}
        aria-label={`Timer controls for ${label(current)} · ${dockStatus} · ${formatTimerElapsed(current.elapsed_seconds, state.fresh)}`}>
        <strong>{label(current)}</strong>
        <span className="agenda-dock-clock">{formatTimerClock(current.elapsed_seconds) ?? "—"}</span>
        <span className="agenda-dock-status">{dockStatus}</span>
      </button>
      {toggleAction}
      {stopAction}
    </div>}
    {docked && <button className="agenda-timer-more" type="button" ref={mobileControls} aria-expanded={moreOpen}
      aria-controls={moreId} onClick={() => setMoreOpen(!moreOpen)}>More timer controls</button>}
    {loading && <p role="status">Loading active timers…</p>}
    {state.fresh && state.timers.length === 0 && <p className="timer-empty" role="status">No active timers.</p>}
    <div className="timer-details-slot" id={moreId} hidden={docked && !moreOpen}>
      <div className={current ? "timer-current" : undefined} role={current && !docked ? "group" : undefined}
        aria-label={current && !docked ? "Selected timer" : undefined}>
        {current && !docked && <div className="timer-summary"><TimerSummary timer={current} fresh={state.fresh} besideClock={adjustmentsByClock &&
          <div className="timer-clock-adjustments" role="group" aria-label="Quick time adjustments">{adjustments}</div>} /></div>}
        <div className="timer-actions timer-current-actions">
          {!docked && toggleAction}
          {(!adjustmentsByClock || docked) && adjustments}
          {!docked && stopAction}
          {!hostedTaskWorkspace && <ActiveTimeCorrection current={current} blocked={blocked} />}
          {!hostedTaskWorkspace && current && <button type="button" disabled={blocked}
            onClick={() => void control.discardSelected({ id: current.id, revision: current.revision })}>Discard timer</button>}
        </div>
        {!hostedTaskWorkspace && current && <label className="timer-idle-preference">Idle preference
          <select aria-label="Idle preference for selected timer" disabled={blocked || Boolean(hasGap) || current.state === "frozen"}
            value={current.pause_when_idle ? "pause" : "keep"} onChange={event => void control.act(current.id, "idle_preference", {
              expected_revision: current.revision, pause_when_idle: event.currentTarget.value === "pause",
            })}>
            <option value="pause">Pause when idle</option>
            <option value="keep">Keep recording while idle</option>
          </select>
        </label>}
      </div>
      {!hostedTaskWorkspace && <>
        <TimerPlanContext blocked={blocked || holdPlanActions} onChanged={onTimerPlanChanged} />
        <TimerEntryNote details={noteDetails} view={noteView} blocked={quick.pending || openingStop} />
      </>}
    </div>
    {!docked && state.timers.length > 0 && <ul className="timers timer-choices" aria-label="Choose active timer">
      {state.timers.map((timer, index) => <li key={timer.id}>
        <button type="button" aria-pressed={timer.id === current?.id}
          aria-keyshortcuts={index < 9 ? `Alt+Shift+${index + 1}` : undefined}
          aria-label={`Select ${label(timer)} · ${timer.id.slice(-8)}`} onClick={() => selectTimer(timer.id)}>
          <TimerSummary timer={timer} fresh={state.fresh} />
        </button>
      </li>)}
    </ul>}
    {state.observed_at && <p className="muted timer-observed">As of <time dateTime={state.observed_at}>{observedTime.format(new Date(state.observed_at))}</time></p>}
    <IdleReview blocked={blocked} />
    {hostedTaskWorkspace && <p className="muted">Start, selection, Pause, Resume, reviewed Stop and retained inactivity gap review. Focus routines and in-app notices are available in Focus & goals. Activity sampling, notes, corrections and Start from plan are not yet available here.</p>}
    {!state.fresh && state.message.includes("status unavailable") && <div className="read-error">
      <button type="button" aria-label="Retry active timers" onClick={() => void control.refresh()}>Retry</button>
    </div>}
    <p role="status" className="timer-notice">
      {state.pending ? "Submitting timer operation…" : state.message ||
        (state.receipt?.outcome === "uncertain" ? "Timer outcome unknown. Check the saved operation before sending new actions." :
          state.receipt?.outcome === "acknowledged" ? "Timer operation acknowledged; refreshing status." : "")}
    </p>
    <p role="status" className="timer-notice">{quick.message}</p>
    {(openingStop || stopNotice) && <p role="status" className="timer-notice">{openingStop ? "Opening Stop review…" : stopNotice}</p>}
    {state.receipt?.outcome === "legacy" && (hostedTaskWorkspace
      ? <p role="status">An older local timer hold is retained. Review it in the local app; hosted controls cannot clear it.</p>
      : <LegacyTimerRecovery onCleared={() => refreshButton.current?.focus()} />)}
    {state.receipt && state.receipt.outcome !== "legacy" && <div className="timer-actions" aria-label="Operation recovery">
      {state.receipt.outcome === "uncertain" && state.receipt.payload && <button type="button"
        disabled={state.pending} onClick={() => void control.recover()}>Check saved operation</button>}
      {canRetry && <button type="button" disabled={state.pending} onClick={() => void control.retry()}>Retry same operation</button>}
    </div>}
  </section>;
}
