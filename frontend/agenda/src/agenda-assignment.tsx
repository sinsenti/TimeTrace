import { useEffect, useRef } from "react";

declare const api: unknown;
declare function mountWorkAssignment(root: HTMLElement, options: {
  api: unknown; storage: Pick<Storage, "getItem" | "setItem">;
}): { unmount(): void };

export function AgendaAssignment() {
  const host = useRef<HTMLElement>(null);
  useEffect(() => {
    // Keep the same optional batch, destination and receipt owner as current Agenda.
    const view = mountWorkAssignment(host.current!, { api, storage: {
      getItem: key => sessionStorage.getItem(key),
      setItem: (key, value) => sessionStorage.setItem(key, value),
    } });
    return () => view.unmount();
  }, []);
  return <section ref={host} className="panel agenda-assignment" aria-label="Optional saved work assignment" hidden />;
}
