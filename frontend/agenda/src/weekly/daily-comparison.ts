import { shiftDay } from "../local-day.ts";
import type { WeeklyEvidence } from "./data";

export function weeklyDailyComparison(week: Pick<WeeklyEvidence, "week_start" | "plans" | "daily" | "warnings">, timezone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
  const days = Array.from({ length: 7 }, (_, index) => shiftDay(week.week_start, index));
  const recorded = new Map(week.daily.rows.map(row => [row.keys[0], row.value]));
  const planned = new Map(days.map(day => [day, 0]));
  const available = !week.warnings.some(warning => warning.startsWith("Plan display truncated"));
  for (const row of available ? week.plans : []) {
    if (!row.current_in_week) continue;
    const start = new Date(row.start_time), end = new Date(row.end_time);
    if (!Number.isFinite(+start) || !(end > start)) continue;
    const parts = formatter.formatToParts(start);
    const day = ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
    if (planned.has(day)) planned.set(day, planned.get(day)! + (+end - +start) / 3_600_000);
  }
  return { available, days: days.map(day => ({ day, planned: planned.get(day)!, recorded: recorded.get(day) ?? 0 })) };
}
