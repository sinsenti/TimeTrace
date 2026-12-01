import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { planInterval } from "./plan-times";
import { AgendaDialogPortal } from "./agenda-dialog-host";
import type { SavedPlan } from "./plan-api";
import "./plan.css";

export function PlanDialog({ title, launcher, cancel, initialFocus, fallbackFocus, className, children }: {
  title: string; launcher: HTMLElement; cancel: () => void; initialFocus?: string;
  fallbackFocus?: () => HTMLElement | null; className?: string; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    const target = initialFocus ? node?.querySelector<HTMLElement>(initialFocus) : undefined;
    (target ?? heading.current)?.focus();
    return () => {
      requestAnimationFrame(() => {
        if (launcher.isConnected && launcher.getClientRects().length && !launcher.matches(":disabled")) launcher.focus();
        else (fallbackFocus?.() ?? document.getElementById("details-title") ?? document.getElementById("calendar-entry-title"))?.focus();
      });
    };
  }, [launcher, initialFocus, fallbackFocus]);
  // A pending or replacement view can disable or remove the focused control.
  useLayoutEffect(() => {
    const node = dialog.current;
    const active = document.activeElement;
    if (node?.open && (active === document.body || (node.contains(active) && active?.matches(":disabled")))) {
      heading.current?.focus();
    }
  });

  function wrapTab(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
    const node = event.currentTarget;
    const active = document.activeElement;
    const controls = [...node.querySelectorAll<HTMLElement>("button, input:not([type=hidden]), textarea, select, summary, a[href]")]
      .filter(control => !control.matches(":disabled") && control.tabIndex >= 0 &&
        control.getClientRects().length && getComputedStyle(control).visibility === "visible");
    const first = controls[0];
    const last = controls.at(-1);
    // Leave the browser in charge between boundaries, including the separate
    // native date/time segments and radio groups. Backward Tab from the first
    // input can reach the heading natively, without skipping any segments.
    const target = !first ? heading.current
      : event.shiftKey ? (active === heading.current || active === node) && last
      : active === last && first;
    if (target) {
      event.preventDefault();
      target.focus();
    }
  }

  return <AgendaDialogPortal><dialog ref={dialog} className={className ? `plan-dialog ${className}` : "plan-dialog"}
    aria-labelledby={id} onKeyDown={wrapTab}
    onCancel={e => { e.preventDefault(); cancel(); }}>
    <h2 ref={heading} id={id} tabIndex={0}>{title}</h2>
    {children}
  </dialog></AgendaDialogPortal>;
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
