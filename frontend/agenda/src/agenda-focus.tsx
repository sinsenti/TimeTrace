import { useEffect, useState } from "react";
import { preventRepeatedButtonActivation } from "./agenda-keyboard";
import { useTimerWorkspace, type ActiveTimer, type TimerController } from "./timer-workspace";
import "./agenda-focus.css";

type Action = "take_break" | "keep_working" | "resume_work";
type Notice = { id: string; kind: string; timer_id: string; status: string; acknowledged: boolean };
type Notices = { notices: Notice[]; deliveryMessage: string };
type FocusController = {
  snapshot(): Notices;
  refreshNotices(): Promise<void>;
  acknowledge(id: string): Promise<void>;
  action(action: Action, id: string): Promise<boolean> | false;
};

declare const api: unknown; // Shared notification and delivery API adapter (not a timer writer).
declare function createFocusController(options: { control: TimerController; api: unknown }): FocusController;

function label(timer: ActiveTimer) {
  return timer.task_title || (timer.task_id ? `Task unavailable · ${timer.task_id.slice(-8)}` : "Unassigned timer");
}

function focusPhase(timer: ActiveTimer): string | undefined {
  const focus = (timer as ActiveTimer & { focus?: { phase?: string } }).focus;
  return focus?.phase;
}

export function AgendaFocus() {
  const { control, state, quick } = useTimerWorkspace();
  const [focus] = useState(() => createFocusController({ control, api }));
  const [read, setRead] = useState(focus.snapshot);
  const [error, setError] = useState("");
  const [dismissing, setDismissing] = useState<string>();
  useEffect(() => {
    let live = true;
    async function update() {
      await focus.refreshNotices();
      if (live) setRead(focus.snapshot());
    }
    void update();
    const interval = window.setInterval(() => void update(), 3000);
    return () => { live = false; window.clearInterval(interval); };
  }, [focus]);
  const visible = read.notices.filter(notice => !notice.acknowledged && notice.status !== "cancelled");
  const urgent = state.timers.filter(timer => ["work_due", "break", "break_due"].includes(focusPhase(timer) ?? ""));
  const legacy = state.timers.filter(timer => (timer as ActiveTimer & { identity_started_at_provenance?: string })
    .identity_started_at_provenance === "prospective_unknown_history");
  const blocked = !state.fresh || state.pending || Boolean(state.receipt) || quick.pending;
  async function dismiss(id: string) {
    if (dismissing) return;
    setDismissing(id);
    setError("");
    try {
      await focus.acknowledge(id);
      await focus.refreshNotices();
      setRead(focus.snapshot());
    } catch {
      setError("Could not confirm dismissal. Refreshing notice status; recording is unchanged.");
    } finally {
      setDismissing(undefined);
    }
  }
  return <section className="panel agenda-focus" aria-label="Timer notifications and actions" hidden={!(urgent.length || legacy.length || visible.length || read.deliveryMessage || error)}
    onKeyDown={event => { if (event.target instanceof HTMLButtonElement) preventRepeatedButtonActivation(event.nativeEvent); }}>
    <h2>Focus and timer notices</h2>
    {urgent.map(timer => {
      const phase = focusPhase(timer);
      const actions: [Action, string][] = phase === "work_due" ? [["take_break", "Take break"], ["keep_working", "Keep working"]] : [["resume_work", "Resume work"]];
      return <div className="agenda-focus-card" key={timer.id}>
        <strong>{label(timer)} · {phase === "work_due" ? "Focus period complete" : phase === "break_due" ? "Break complete" : "On a break"}</strong>
        <div className="agenda-focus-actions">
          {actions.map(([action, text]) => <button key={action} type="button" disabled={blocked || timer.state === "frozen"}
            onClick={() => {
              const latest = control.snapshot();
              if (!latest.fresh || latest.pending || latest.receipt || latest.timers.find(item => item.id === timer.id)?.revision !== timer.revision) return;
              void focus.action(action, timer.id);
            }}>{text}</button>)}
        </div>
      </div>;
    })}
    <div className="agenda-focus-notices" aria-live="polite">
      {visible.map(notice => {
        const timer = state.timers.find(item => item.id === notice.timer_id);
        const owner = timer ? label(timer) : `Timer ${notice.timer_id.slice(-8)}`;
        const title = notice.kind === "two_hour" ? "Two-hour timer warning" : notice.kind === "break_due" ? "Break complete" : "Focus period complete";
        return <p key={notice.id}>
          {`${title} · ${owner} · ${notice.status}`}
          {notice.status === "unknown" && " (delivery uncertain; no automatic retry)"}{" "}
          <button type="button" disabled={Boolean(dismissing)} onClick={() => void dismiss(notice.id)}>Dismiss notice</button>
        </p>;
      })}
      {read.deliveryMessage && <p>{read.deliveryMessage}</p>}
      {error && <p role="status">{error}</p>}
    </div>
    {legacy.map(timer => <details key={timer.id}>
      <summary>{label(timer)} · Legacy warning history</summary>
      <p>The two-hour warning uses a prospective anchor established when Focus state was initialized. Earlier creation history is unknown; this is not a known two-hour lifetime total. Pauses after that anchor are included.</p>
    </details>)}
  </section>;
}
