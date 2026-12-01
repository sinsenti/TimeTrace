import type { AgendaItem } from "./ledger";
import { shiftDay } from "./local-day.ts";

export function agendaWeekDays(day: string, firstDay: number) {
  const start = Number.isInteger(firstDay) && firstDay >= 0 && firstDay <= 6 ? firstDay : 1;
  const offset = (new Date(`${day}T00:00:00Z`).getUTCDay() - start + 7) % 7;
  return Array.from({ length: 7 }, (_, index) => shiftDay(day, index - offset));
}

export function chronologicalAgendaItems(items: AgendaItem[]) {
  // Use instants, not wall-clock labels: the repeated DST hour still has a real order.
  return [...items].sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time) || a.id.localeCompare(b.id));
}
