import { type ReactNode, useEffect, useId, useRef } from "react";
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

export function WorkDialog({ title, onClose, blocking = false, protectDraft = false, children }: {
  title: string; onClose: () => void; blocking?: boolean; protectDraft?: boolean; children: ReactNode;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    const target = document.activeElement;
    node?.showModal();
    return () => {
      if (node?.open) node.close();
      if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (!blocking && !protectDraft) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [blocking, protectDraft]);
  return <dialog ref={dialog} className="work-editor" aria-labelledby={heading} onCancel={(event) => {
    event.preventDefault();
    if (!blocking) onClose();
  }}>
    <h2 id={heading}>{title}</h2>
    {children}
  </dialog>;
}

export function workError(error: unknown) {
  return error instanceof Error ? error.message : "Request did not complete.";
}

export function localWorkInput(value: string) {
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
