import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

export function ReportDialog({ title, launcher, close, busy, dirty, children }: {
  title: string; launcher: HTMLElement; close: () => void; busy: boolean; dirty: boolean;
  children: (cancel: () => void) => ReactNode;
}) {
  const heading = useId();
  const node = useRef<HTMLDialogElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const cancelLauncher = useRef<HTMLElement | null>(null);
  const [confirming, setConfirming] = useState(false);
  const cancel = () => {
    if (busy) return;
    if (!dirty) close();
    else if (!confirming) { cancelLauncher.current = document.activeElement as HTMLElement; setConfirming(true); }
    else setConfirming(false);
  };
  useEffect(() => {
    const dialog = node.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      if (launcher.isConnected) launcher.focus({ preventScroll: true });
    };
  }, [launcher]);
  useEffect(() => {
    if (confirming) keep.current?.focus();
    else {
      // The form is visible again after this commit; no rendered frame is needed to restore focus.
      const target = cancelLauncher.current;
      cancelLauncher.current = null;
      if (target?.getClientRects().length) target.focus();
    }
  }, [confirming]);
  return <dialog ref={node} className="statistics-editor" aria-labelledby={heading} onCancel={event => { event.preventDefault(); cancel(); }}
    onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!event.repeat) cancel(); }
    }}>
    <header className="statistics-editor-header">
      <p className="statistics-eyebrow">Statistics · Widget canvas</p>
      <h2 id={heading}>{title}</h2>
    </header>
    <div className="statistics-editor-content" hidden={confirming}>{children(cancel)}</div>
    {confirming && <div className="statistics-editor-content">
      <div className="statistics-editor-body"><p role="alert">Discard unsaved report changes?</p></div>
      <div className="report-actions statistics-editor-footer"><button type="button" ref={keep} onClick={cancel}>Keep editing</button>
        <button type="button" className="statistics-danger" onClick={close}>Discard changes</button></div>
    </div>}
  </dialog>;
}
