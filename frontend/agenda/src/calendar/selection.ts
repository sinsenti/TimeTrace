export function calendarDraftForRange(start: Date, end: Date, now: number) {
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || +end <= +start) return undefined;
  return {
    kind: +end <= now ? "record" as const : "plan" as const,
    // Keep exact instants, including the UTC offset of a repeated local hour.
    interval: { start: start.toISOString(), end: end.toISOString() },
  };
}
