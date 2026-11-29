import { useLayoutEffect, useRef, type ReactNode } from "react";

export function Modal({ title, dismiss, children }: { title: string; dismiss: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const launcher = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (document.activeElement === document.body && launcher instanceof HTMLElement && launcher.isConnected) launcher.focus();
    };
  }, []);
  return <dialog ref={dialog} aria-label={title} onCancel={event => { event.preventDefault(); dismiss(); }}>
    <h2>{title}</h2>
    {children}
  </dialog>;
}
