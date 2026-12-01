import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

// Only Agenda's responsively reordered panels opt in. Keep native dialogs outside
// moved ancestors: ordinary insertBefore moves preserve drafts but lose :modal.
export const AgendaDialogHost = createContext<HTMLElement | null>(null);

export function AgendaDialogPortal({ children }: { children: ReactNode }) {
  const host = useContext(AgendaDialogHost);
  return host ? createPortal(children, host) : children;
}
