export function planningEstimateMinutes(estimate?: number | null) {
  const minutes = estimate || 15;
  return minutes > 120 ? 30 : minutes;
}

export function calendarTaskDrop(start: Date, estimate: number | null | undefined, now: number, publication: "local" | "review") {
  const minutes = planningEstimateMinutes(estimate);
  const end = new Date(+start + minutes * 60_000);
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || !(end > start)) return undefined;
  return {
    action: +end <= now ? "record" as const : publication === "review" ? "review" as const : "schedule" as const,
    start: start.toISOString(), end: end.toISOString(),
  };
}
