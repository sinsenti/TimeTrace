import { localDay, parseLocalDay, shiftDay } from "../local-day.ts";

export const viewLabels = {
  timeGridDay: "Day", timeGridThreeDay: "3 Day", timeGridWeek: "Week", dayGridMonth: "Month",
} as const;
export type CalendarView = keyof typeof viewLabels;
export type CalendarFilter = { type: "tag" | "task"; value: string };
export type CalendarContext = { date: string; view: CalendarView; filter: CalendarFilter | null; entry: string | null; planning?: string };
export type CalendarPreferences = { firstDayOfWeek: number; defaultView: string; lastSelectedView: string };

export type CalendarTimePreferences = { slotDuration: "auto" | number; lastSelectedSlot: number; autoScrollNow: boolean };

export function calendarSlotMinutes(prefs: CalendarTimePreferences) {
  return prefs.slotDuration === "auto" ? prefs.lastSelectedSlot || 15 : prefs.slotDuration;
}

export function calendarScrollTime(autoScroll: boolean, now = new Date()) {
  const hour = autoScroll ? Math.max(0, now.getHours() - 1) : 8;
  return `${String(hour).padStart(2, "0")}:00:00`;
}

export function calendarContext(search: string, prefs: CalendarPreferences, today = localDay()): CalendarContext {
  const query = new URLSearchParams(search);
  const tag = query.get("tag"), task = query.get("task");
  const view = [query.get("view"), prefs.defaultView, prefs.lastSelectedView].find(
    (value): value is CalendarView => value !== null && Object.hasOwn(viewLabels, value),
  ) ?? "timeGridWeek";
  const planning = query.get("planning");
  return {
    ...(planning && { planning }),
    date: parseLocalDay(query.get("date")) ?? today,
    view,
    filter: tag ? { type: "tag", value: tag } : task ? { type: "task", value: task } : null,
    entry: query.get("entry") || null,
  };
}

export function calendarHref(path: string, { date, view, filter, entry, planning }: CalendarContext) {
  const query = new URLSearchParams({ date, view });
  if (filter) query.set(filter.type, filter.value);
  if (entry) query.set("entry", entry);
  if (planning && path === "/calendar-preview") query.set("planning", planning);
  return `${path}?${query}`;
}

export function calendarTags(tags: string) {
  const tokens = tags.split(/\s+/).filter(tag => tag.startsWith("#"));
  return tokens.length ? tokens : ["#general"];
}

export function matchesCalendarFilter(row: { tags: string; task_id?: string | null }, filter: CalendarFilter | null) {
  if (!filter) return true;
  if (filter.type === "tag") return calendarTags(row.tags).includes(filter.value);
  return filter.value === "__none__" ? !row.task_id : row.task_id === filter.value;
}

export function moveCalendarDate(day: string, view: CalendarView, direction: -1 | 1, firstDay = 1) {
  if (view === "timeGridWeek") return shiftDay(weekStart(day, firstDay), 7 * direction);
  if (view === "dayGridMonth") {
    const month = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
    month.setUTCMonth(month.getUTCMonth() + direction);
    return month.toISOString().split("T")[0];
  }
  return shiftDay(day, direction);
}

export function calendarRange(date: string, view: CalendarView, firstDay: number) {
  if (view === "timeGridDay") return { start: date, end: shiftDay(date, 1) };
  if (view === "timeGridThreeDay") return { start: date, end: shiftDay(date, 3) };
  const anchor = view === "dayGridMonth" ? `${date.slice(0, 7)}-01` : date;
  const start = weekStart(anchor, firstDay);
  return { start, end: shiftDay(start, view === "dayGridMonth" ? 42 : 7) };
}

function weekStart(day: string, firstDay: number) {
  const offset = (new Date(`${day}T00:00:00Z`).getUTCDay() - firstDay + 7) % 7;
  return shiftDay(day, -offset);
}
