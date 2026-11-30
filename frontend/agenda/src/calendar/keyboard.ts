import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { localDay } from "../local-day";
import { pageHref, previewRoutes } from "../preview-routes";
import type { CalendarView } from "./context";
import type { CalendarEntry } from "./data";
import { shiftCalendarWallDays } from "./selection";

export type Cursor = { at: Date; anchor?: Date };
export function cursorRange(cursor: Cursor, step: number) {
  const a = +(cursor.anchor ?? cursor.at), b = +cursor.at;
  return { start: new Date(Math.min(a, b)), end: new Date(Math.max(a, b) + step * 60_000) };
}

function initialCursor(date: string, step: number): Cursor {
  const now = new Date();
  const at = date === localDay(now) ? now : new Date(`${date}T09:00:00`);
  at.setMinutes(Math.floor(at.getMinutes() / step) * step, 0, 0);
  return { at };
}

export function useCalendarKeys({ enabled, date, view, step, cursor, setCursor, rows, select, action, newTask, today, goTo, changeView }: {
  enabled: boolean; date: string; view: CalendarView; step: number; cursor: Cursor | undefined;
  setCursor: Dispatch<SetStateAction<Cursor | undefined>>; rows: CalendarEntry[];
  select?: (start: Date, end: Date) => void; action: (row: CalendarEntry, mode: "edit" | "remove") => void;
  newTask: () => void; today: () => void; goTo: (date: string) => void; changeView: (view: CalendarView) => void;
}) {
  const prefix = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    function key(event: KeyboardEvent) {
      const target = event.target;
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
        (target instanceof Element && target.closest("input, textarea, select, button, a, summary, [contenteditable], [role=separator]")) ||
        document.querySelector("dialog[open]")) { prefix.current = 0; return; }
      const value = event.key;
      const hasPrefix = prefix.current > performance.now();
      prefix.current = 0;
      if (hasPrefix && (value === "t" || value === "T")) {
        event.preventDefault();
        location.assign(pageHref(value === "t" ? previewRoutes.habits.preview : previewRoutes.statistics.preview, { date }));
        return;
      }
      if (value === "g") { event.preventDefault(); prefix.current = performance.now() + 1000; return; }
      if (!"h j k l v V i s Enter o O e c x a t d w m Escape".split(" ").includes(value)) return;
      if (value === "Escape" && !cursor) return;
      event.preventDefault();
      const current = cursor ?? initialCursor(date, step);
      const minute = step * 60_000;
      const month = view === "dayGridMonth";
      if (value === "h" || value === "l" || value === "j" || value === "k") {
        const at = value === "h" || value === "l" ? shiftCalendarWallDays(current.at, value === "h" ? -1 : 1)
          : month ? shiftCalendarWallDays(current.at, value === "k" ? -7 : 7)
          : new Date(+current.at + (value === "k" ? -minute : minute));
        setCursor({ ...current, at });
        if (localDay(at) !== localDay(current.at)) goTo(localDay(at));
        return;
      }
      if (value === "v" || value === "V") { setCursor({ at: current.at, anchor: current.anchor ? undefined : current.at }); return; }
      if (value === "Escape") { setCursor(current.anchor ? { at: current.at } : undefined); return; }
      if (event.repeat) return;
      if (value === "t") { today(); setCursor(initialCursor(localDay(), step)); return; }
      if (value === "a") { newTask(); return; }
      if (value === "d" || value === "w" || value === "m") {
        changeView(value === "d" ? "timeGridDay" : value === "w" ? "timeGridWeek" : "dayGridMonth"); return;
      }
      const row = rows.find(item => Date.parse(item.start_time) <= +current.at &&
        +current.at < (item.end_time ? Date.parse(item.end_time) : Date.parse(item.start_time) + minute));
      if (value === "x" || value === "e" || value === "c") {
        if (row) action(row, value === "x" ? "remove" : "edit");
        return;
      }
      if (value === "o" || value === "O") {
        const edge = row ? (value === "O" ? Date.parse(row.start_time) : row.end_time ? Date.parse(row.end_time) : Date.parse(row.start_time) + minute)
          : +current.at + (value === "O" ? 0 : minute);
        const start = edge - (value === "O" ? minute : 0);
        select?.(new Date(start), new Date(start + minute));
        return;
      }
      const range = cursorRange(current, step);
      select?.(range.start, range.end);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [enabled, date, view, step, cursor, setCursor, rows, select, action, newTask, today, goTo, changeView]);
}
