import { useLayoutEffect, useRef } from "react";
import type { HistoryFilters } from "./ledger";

type Scope = HistoryFilters & { day: string };
type MountedExport = { invalidate(): void; dispose(): void };

declare global {
  function mountHistoryExport(launch: HTMLButtonElement, options: {
    readScope: () => Scope; extraClass: string;
  }): MountedExport;
}

export function LedgerExport({ day, filters, revision }: {
  day: string; filters: HistoryFilters; revision: number;
}) {
  const launch = useRef<HTMLButtonElement>(null);
  const scope = useRef<Scope>({ day, ...filters });
  const workflow = useRef<MountedExport>(null);
  useLayoutEffect(() => { scope.current = { day, ...filters }; }, [day, filters]);
  useLayoutEffect(() => {
    const dialog = mountHistoryExport(launch.current!, {
      readScope: () => scope.current, extraClass: "preview-history-export",
    });
    workflow.current = dialog;
    return () => { dialog.dispose(); workflow.current = null; };
  }, []);
  useLayoutEffect(() => { workflow.current?.invalidate(); }, [revision]);
  return <button ref={launch} type="button">Export saved history</button>;
}
