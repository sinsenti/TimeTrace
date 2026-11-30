import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

export function TaskDialog({ title, onClose, busy, className, children }: {
  title: string; onClose: () => void; busy?: boolean; className?: string; children: ReactNode;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef({ busy, onClose });
  cancel.current = { busy, onClose };
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    const initial = dialog.querySelector<HTMLElement>("[data-task-initial]");
    if (initial) initial.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !dialog.matches(":modal")) return;
      event.preventDefault();
      if (!cancel.current.busy) cancel.current.onClose();
    };
    // Focus can briefly be on the document rather than a dialog control as a read completes.
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("keydown", escape, true);
      dialog.close();
      if (document.activeElement !== document.body) return;
      if (opener?.isConnected) opener.focus();
      if (document.activeElement === document.body) document.getElementById("tasks-view")?.focus();
    };
  }, []);
  return <dialog ref={ref} className={className ? `tasks-dialog ${className}` : "tasks-dialog"} aria-labelledby={titleId} onCancel={event => {
    event.preventDefault();
    if (!busy) onClose();
  }}><h2 id={titleId}>{title}</h2>{children}</dialog>;
}

export function Options({ values, current }: { values: [string, string][]; current: string }) {
  return <>
    {!values.some(([value]) => value === current) && <option value={current}>{current || "(Empty)"}</option>}
    {values.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
  </>;
}

export function named(values: string[]): [string, string][] {
  return values.map(value => [value, value]);
}

export function SaveShortcut({ submit, className, children }: { submit: () => void; className?: string; children: ReactNode }) {
  return <div className={className} onKeyDown={event => {
    if (event.key === "Enter" && event.ctrlKey) {
      event.preventDefault();
      submit();
    }
  }}>{children}</div>;
}
