import { useEffect, useRef, type ReactNode, type RefObject } from "react";

// Presentation only: callers own the read, actions, and Calendar selection.
export function EntryDetailsDialog({ close, busy, heading, children }: {
  close: () => void; busy?: boolean; heading?: RefObject<HTMLHeadingElement | null>; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);
  return <dialog ref={dialog} className="panel calendar-details" id="calendar-entry" aria-labelledby="calendar-entry-title"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}
    onKeyDown={event => {
      const enterOnDetails = event.key === "Enter" &&
        ((event.target instanceof HTMLElement && event.target.id === "calendar-entry-title") || event.target === event.currentTarget) &&
        !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
      if ((!enterOnDetails && event.key !== "Escape") || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !busy) close();
    }}>
    <div className="section-heading">
      <h3 id="calendar-entry-title" ref={heading} tabIndex={-1} autoFocus>Entry details</h3>
      <button type="button" disabled={busy} onClick={close}>Close details</button>
    </div>
    {children}
  </dialog>;
}
