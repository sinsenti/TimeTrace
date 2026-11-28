import { useEffect, useId, useRef, type ReactNode } from "react";
import { planInterval } from "./plan-times";
import type { SavedPlan } from "./plan-api";
import "./plan.css";

export function PlanDialog({ title, launcher, cancel, children }: {
  title: string; launcher: HTMLButtonElement; cancel: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  useEffect(() => {
    dialog.current?.showModal();
    heading.current?.focus();
    return () => {
      requestAnimationFrame(() => {
        if (launcher.isConnected && !launcher.disabled) launcher.focus();
        else document.getElementById("details-title")?.focus();
      });
    };
  }, [launcher]);
  return <dialog ref={dialog} className="plan-dialog" aria-labelledby={id} onCancel={e => { e.preventDefault(); cancel(); }}>
    <h2 ref={heading} id={id} tabIndex={-1}>{title}</h2>
    {children}
  </dialog>;
}

export function usePlanDepartureGuard(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [active]);
}

export function PlanTimeField({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  return <label>{label}<input type="datetime-local" step="1" required value={value} onChange={e => change(e.target.value)} /></label>;
}

export function PlanSaved({ saved, message, close }: { saved: SavedPlan; message: string; close: () => void }) {
  const summary = useRef<HTMLParagraphElement>(null);
  useEffect(() => { summary.current?.focus(); }, []);
  return <>
    <p role="status" tabIndex={-1} ref={summary}>{message}</p>
    <dl>
      <dt>Original plan</dt><dd>{planInterval(saved.original_start, saved.original_end)}</dd>
      <dt>Current schedule</dt><dd>{planInterval(saved.start_time, saved.end_time)}</dd>
    </dl>
    <button type="button" onClick={close}>Done</button>
  </>;
}
