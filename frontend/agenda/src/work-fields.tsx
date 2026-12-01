import { type ReactNode, useEffect, useId, useRef } from "react";
import { AgendaDialogPortal } from "./agenda-dialog-host";
import "./work-editor.css";

export function workTime(value: string, timeZone?: string) {
  const date = new Date(value);
  const formatted = date.toLocaleString(undefined, {
    year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
    timeZoneName: "shortOffset", timeZone,
  });
  // Keep subsecond geometry visible in signed reviews without rounding the server's timestamp.
  const fraction = /T\d{2}:\d{2}:\d{2}(\.\d+)/.exec(value)?.[1];
  return fraction ? `${formatted} (${value})` : formatted;
}

export function WorkInterval({ start, end, timeZone }: { start: string; end?: string | null; timeZone?: string }) {
  return <><time dateTime={start}>{workTime(start, timeZone)}</time>{" – "}
    {end ? <time dateTime={end}>{workTime(end, timeZone)}</time> : "End unknown"}</>;
}

export function WorkDialog({ title, onClose, blocking = false, protectDraft = false, confirmDraftOnEscape = false,
  initialFocus, fallbackFocus, children }: {
  title: string; onClose: () => void; blocking?: boolean; protectDraft?: boolean; confirmDraftOnEscape?: boolean;
  initialFocus?: string; fallbackFocus?: () => HTMLElement | null; children: ReactNode;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const asking = useRef(false);

  async function dismissFromEscape() {
    if (blocking || asking.current) return;
    if (!confirmDraftOnEscape || !protectDraft) { onClose(); return; }
    asking.current = true;
    try {
      if (await window.appDialogs?.confirm({
        title: "Discard unsaved changes?",
        message: "Your unsaved edits to this work entry will be lost.",
        confirmLabel: "Discard changes", cancelLabel: "Keep editing", danger: true,
      }) && dialog.current?.open) onClose();
    } finally { asking.current = false; }
  }
  useEffect(() => {
    const node = dialog.current;
    const target = document.activeElement;
    node?.showModal();
    if (initialFocus) node?.querySelector<HTMLElement>(initialFocus)?.focus();
    return () => {
      if (node?.open) node.close();
      if (target instanceof HTMLElement && target.isConnected && target.getClientRects().length && !target.matches(":disabled")) {
        target.focus({ preventScroll: true });
      } else {
        fallbackFocus?.()?.focus();
      }
    };
  }, [initialFocus, fallbackFocus]);
  useEffect(() => {
    if (!blocking && !protectDraft) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [blocking, protectDraft]);
  return <AgendaDialogPortal><dialog ref={dialog} className="work-editor" aria-labelledby={heading} onCancel={(event) => {
    event.preventDefault();
    void dismissFromEscape();
  }} onKeyDown={(event) => {
    // A browser close request may issue a non-cancelable cancel event. Own
    // Escape before the native close request so the draft stays mounted.
    if (!confirmDraftOnEscape || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) void dismissFromEscape();
  }}>
    <h2 id={heading}>{title}</h2>
    {children}
  </dialog></AgendaDialogPortal>;
}

export function workError(error: unknown) {
  return error instanceof Error ? error.message : "Request did not complete.";
}

export function localWorkInput(value: string) {
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
