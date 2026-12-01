import { useCallback, useEffect, useRef, useState } from "react";
import { useGoogleNotifications } from "./google/notifications";
import { IdleReview } from "./idle-review";
import { PlanDialog } from "./plan-shared";
import { client } from "./reads";
import { timerNotificationItems, type GapTarget, type TimerAlert } from "./timer-notification-items";
import { useTimerWorkspace } from "./timer-workspace";
import "./notifications.css";

function BellIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M18 8a6 6 0 0 0-12 0c0 5-2 6.5-2 8h16c0-1.5-2-3-2-8M10 19a2 2 0 0 0 4 0" />
  </svg>;
}

// Read and acknowledge only. The existing timer controls still own alert delivery.
function useTimerAlerts() {
  const [alerts, setAlerts] = useState<TimerAlert[]>([]);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const request = useRef<AbortController | null>(null);
  const refresh = useCallback((replace = false) => {
    if (request.current && !replace) return;
    request.current?.abort();
    const active = new AbortController();
    request.current = active;
    void client.GET("/timer-notifications", { cache: "no-store", signal: active.signal }).then(({ data }) => {
      if (active.signal.aborted) return;
      if (data) {
        setAlerts(data.notices);
        setLoaded(true);
      }
      setFailed(!data);
    }, () => {
      if (!active.signal.aborted) setFailed(true);
    }).finally(() => { if (request.current === active) request.current = null; });
  }, []);
  useEffect(() => {
    const update = () => refresh(true);
    const poll = window.setInterval(() => { if (!document.hidden) refresh(); }, 3000);
    update();
    window.addEventListener("pageshow", update);
    window.addEventListener("focus", update);
    return () => {
      request.current?.abort();
      request.current = null;
      window.clearInterval(poll);
      window.removeEventListener("pageshow", update);
      window.removeEventListener("focus", update);
    };
  }, [refresh]);
  async function dismiss(id: string) {
    const { response } = await client.POST("/timer-notifications/{event_id}/ack", { params: { path: { event_id: id } } });
    if (!response.ok) throw new Error("Could not dismiss timer notice");
    setAlerts(current => current.filter(alert => alert.id !== id));
    refresh(true);
  }
  return { alerts, failed, loaded, refresh, dismiss };
}

export function Notifications() {
  const google = useGoogleNotifications();
  const { state, control, quick } = useTimerWorkspace();
  const alerts = useTimerAlerts();
  const [launcher, setLauncher] = useState<HTMLButtonElement>();
  const [gap, setGap] = useState<GapTarget>();
  const [dismissing, setDismissing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [dismissError, setDismissError] = useState("");
  const [unchecked, setUnchecked] = useState<string>();
  const items = timerNotificationItems(state, alerts.alerts);
  const count = items.length + google.count;
  const blocked = !state.fresh || state.pending || Boolean(state.receipt) || quick.pending;

  async function dismiss(id: string) {
    if (dismissing) return;
    setDismissing(true);
    setDismissError("");
    try { await alerts.dismiss(id); }
    catch { setDismissError("Could not confirm dismissal. The timer is unchanged."); alerts.refresh(true); }
    finally { setDismissing(false); }
  }

  async function check(id: string) {
    const latest = control.snapshot();
    if (checking || latest.pending || latest.receipt?.outcome !== "uncertain" || latest.receipt.payload?.operation_id !== id) return;
    setChecking(true);
    setUnchecked(undefined);
    try {
      await control.recover();
    } finally {
      setUnchecked(id);
      setChecking(false);
    }
  }

  return <>
    <button className="notifications-launcher" type="button" aria-haspopup="dialog" aria-expanded={Boolean(launcher)} onClick={event => {
      setLauncher(event.currentTarget);
      setGap(undefined);
      setDismissError("");
      setUnchecked(undefined);
      alerts.refresh(true);
      google.open();
    }}><BellIcon />Notifications{count > 0 && <span className="notifications-count"
      aria-label={`${count} ${count === 1 ? "notice" : "notices"}`}>{count}</span>}</button>
    {launcher && <PlanDialog title="Notifications" className="notifications-dialog" launcher={launcher} cancel={() => setLauncher(undefined)}>
      <button className="notifications-close" type="button" onClick={() => setLauncher(undefined)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" focusable="false">
          <path d="m6 6 12 12M18 6 6 18" />
        </svg><span className="preview-visually-hidden">Close Notifications</span>
      </button>
      <div className="notifications-body">
        {gap ? <>
          <IdleReview target={gap} blocked={blocked} />
          <button type="button" onClick={() => setGap(undefined)}>Back to notices</button>
        </> : <>
          <section aria-label="Timers">
            <h3>Timers</h3>
            {alerts.failed && <p role="alert">Could not refresh timer alerts. <button type="button" onClick={() => alerts.refresh(true)}>Retry</button></p>}
            {dismissError && <p role="alert">{dismissError}</p>}
            {!alerts.loaded && !alerts.failed && <p role="status">Checking timer notices…</p>}
            {alerts.loaded && !items.length && !alerts.failed && (google.section ? <p className="notifications-empty-brief">No timer notices.</p>
              : <div className="notifications-empty"><span className="notifications-empty-icon"><BellIcon /></span>
                <strong>You're all caught up</strong><p>No timer notices.</p></div>)}
            {!!items.length && <ul className="timer-notifications-list">
              {items.map(item => <li key={item.kind === "gap" ? `gap:${item.timerId}:${item.id}` : `${item.kind}:${item.id}`}>
                <strong>{item.title}</strong>
                {item.kind !== "save" && item.timerId && <span> · Timer {item.timerId.slice(-8)}</span>}
                {item.kind === "alert" && <div><button type="button" disabled={dismissing}
                  onClick={() => void dismiss(item.id)}>Dismiss notice</button></div>}
                {item.kind === "gap" && <div><button type="button" onClick={() => setGap(item)}>Review gap {item.id.slice(-8)}</button></div>}
                {item.kind === "save" && <>
                  <p>TimeTrace has not confirmed the result of a timer save.</p>
                  <button type="button" disabled={checking || state.pending} onClick={() => void check(item.id)}>Check saved operation</button>
                  {checking && <p role="status">Checking save status…</p>}
                  {!checking && unchecked === item.id && <p role="status">The save is still not confirmed. No write was retried.</p>}
                </>}
              </li>)}
            </ul>}
          </section>
          {google.section}
        </>}
      </div>
    </PlanDialog>}
  </>;
}
