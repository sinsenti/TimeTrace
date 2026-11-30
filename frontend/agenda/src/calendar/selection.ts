export function shiftCalendarWallDays(source: Date, days: number) {
  const date = new Date(source);
  date.setDate(date.getDate() + days);
  return date;
}

export function calendarMonthSlot(day: Date, minutes: number) {
  const start = new Date(day);
  start.setHours(9, 0, 0, 0);
  return { start, end: new Date(+start + minutes * 60_000) };
}

export function calendarDraftForRange(start: Date, end: Date, now: number) {
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || +end <= +start) return undefined;
  return {
    kind: +end <= now ? "record" as const : "plan" as const,
    // Keep exact instants, including the UTC offset of a repeated local hour.
    interval: { start: start.toISOString(), end: end.toISOString() },
  };
}
