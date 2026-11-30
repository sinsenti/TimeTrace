import type { components } from "../api.generated";
import { client } from "../reads";

export type CalendarEntry = components["schemas"]["AgendaRead"]["items"][number];
export type CalendarPosition = Pick<CalendarEntry, "id" | "start_time" | "tags" | "task_id">;
export type CalendarTitles = components["schemas"]["AgendaRead"]["task_titles"];

export function calendarReadKey(range: { start: string; end: string }, version?: number) {
  return JSON.stringify([range.start, range.end, version]);
}

export async function readCalendar(key: string, signal: AbortSignal) {
  const [first, next] = JSON.parse(key) as [string, string];
  const { data } = await client.GET("/agenda", {
    signal,
    cache: "no-store",
    params: { query: {
      start: new Date(`${first}T00:00:00`).toISOString(),
      end: new Date(`${next}T00:00:00`).toISOString(),
      legacy_cohort: "start",
      include_task_titles: true,
    } },
  });
  if (!Array.isArray(data?.items)) throw new Error("Calendar read failed");
  return data;
}

export function entryTitle(row: CalendarEntry, titles: CalendarTitles) {
  if (row.kind === "scheduled_session" && row.title) return row.title;
  return (row.task_id && titles && Object.hasOwn(titles, row.task_id) ? titles[row.task_id] : null)
    || row.tags || row.notes || "Session";
}

export function entryKind(row: CalendarEntry) {
  if ("provider_backed" in row) return `Google Plans · Recurring${row.stale ? " · Stale" : ""}`;
  if (row.kind === "scheduled_session") return row.is_virtual ? "Projected occurrence" : "Scheduled session";
  return row.kind === "recorded_work" ? "Recorded interval" : "Uncertain legacy";
}
