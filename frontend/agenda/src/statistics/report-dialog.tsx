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
    else {
      const target = cancelLauncher.current;
      setConfirming(false);
      requestAnimationFrame(() => { if (target?.getClientRects().length) target.focus(); });
    }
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
  useEffect(() => { if (confirming) keep.current?.focus(); }, [confirming]);
  return <dialog ref={node} className="statistics-editor" aria-labelledby={heading} onCancel={event => { event.preventDefault(); cancel(); }}
    onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (!event.repeat) cancel(); }
    }}>
    <h2 id={heading}>{title}</h2>
    <div hidden={confirming}>{children(cancel)}</div>
    {confirming && <div>
      <p role="alert">Discard unsaved report changes?</p>
      <div className="report-actions"><button type="button" ref={keep} onClick={cancel}>Keep editing</button>
        <button type="button" onClick={close}>Discard changes</button></div>
    </div>}
  </dialog>;
}
