import { useLayoutEffect, useRef } from "react";
import type { components } from "./api.generated";
import type { AgendaItem } from "./ledger";
import { client } from "./reads";
import { useRead } from "./use-read";

type Progress = components["schemas"]["RecordedWorkProgress"];
type Cohort = { day: string; planIds: string[] };

declare global {
  function renderWorkSummary(root: HTMLElement, progress: Progress, selectedPlanId: string | null): void;
}

async function readProgress(key: string, signal: AbortSignal) {
  const { day, planIds } = JSON.parse(key) as Cohort;
  const { data } = await client.GET("/recorded-work-progress", {
    signal, cache: "no-store", params: { query: { start_date: day, end_date: day, plan_ids: planIds } },
  });
  if (!data) throw new Error("Progress unavailable");
  return data;
}

function Summary({ progress, selectedPlanId }: { progress: Progress; selectedPlanId: string | null }) {
  const summary = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = summary.current;
    if (!host) return;
    const open = host.querySelector("details")?.open ?? false;
    renderWorkSummary(host, progress, selectedPlanId);
    const details = host.querySelector("details");
    if (details) details.open = open;
  }, [progress, selectedPlanId]);
  return <div ref={summary} />;
}

export function LedgerProgress({ day, items, selected }: {
  day: string; items: AgendaItem[]; selected: AgendaItem | undefined;
}) {
  const { read, retry } = useRead(readProgress, JSON.stringify({
    day, planIds: items.filter(row => row.kind === "scheduled_session").map(row => row.id),
  } satisfies Cohort));
  return <section className="ledger-progress" aria-label="Day progress">
    <p className="muted ledger-progress-scope">Day progress · Daemon-local start date · Not narrowed by ledger filters</p>
    {read.status === "loading" && <p role="status">Loading day progress…</p>}
    {read.status === "failed" && <div className="read-error">
      <p role="alert">Could not load recorded-work progress.</p>
      <button type="button" onClick={retry}>Retry progress</button>
    </div>}
    {read.status === "ready" && <Summary progress={read.data}
      selectedPlanId={selected?.kind === "scheduled_session" ? selected.id : null} />}
  </section>;
}
