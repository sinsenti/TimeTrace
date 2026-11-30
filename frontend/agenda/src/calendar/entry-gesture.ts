import type { CalendarEntry } from "./data";

export type ProposedTime = { start: string; end: string | null };

export function calendarGesture(row: Pick<CalendarEntry, "kind" | "start_time" | "end_time">,
  start: Date | null, end: Date | null, allDay: boolean): ProposedTime | undefined {
  if (row.kind === "recorded_work" || allDay || !start || !Number.isFinite(+start)) return;
  if (row.end_time && (!end || !Number.isFinite(+end) || +end <= +start)) return;
  // A move must not manufacture an end for uncertain history. Retain the
  // exact stored text (including sub-millisecond precision) on unchanged edges.
  const from = +start === Date.parse(row.start_time) ? row.start_time : start.toISOString();
  const to = row.end_time && end ? (+end === Date.parse(row.end_time) ? row.end_time : end.toISOString()) : null;
  if (from === row.start_time && to === row.end_time) return;
  return { start: from, end: to };
}
