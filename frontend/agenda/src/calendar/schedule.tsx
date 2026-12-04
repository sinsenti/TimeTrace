import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";
import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from "react";
import type { EventClickArg } from "@fullcalendar/core";
import { localDay, shiftDay } from "../local-day";
import { calendarHref, calendarScrollTime, type CalendarContext } from "./context";
import { entryKind, entryTitle, type CalendarEntry, type CalendarTitles } from "./data";
import { previewRoutes } from "../preview-routes";
import type { LivePlacement } from "./live";
import type { TaskPaint } from "./colors";
import { LocalEventList, type LocalEvent } from "../all-day-events";
import type { GoogleEvent } from "../google/api";
import { googleEventLabel, googleEventOnDay } from "../google/events";
import { calendarGesture, type ProposedTime } from "./entry-gesture";
import { calendarMonthSlot, shiftCalendarWallDays } from "./selection";
import { cursorRange, type Cursor } from "./keyboard";
import { aiGhostLabel, type AIGhost } from "./ai-overlay";
import { requestAIReview } from "../assistant/review-events";

const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const plugins = [dayGridPlugin, timeGridPlugin, interactionPlugin];
const detailedTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset",
});

export function CalendarCursorStatus({ cursor }: { cursor?: Cursor }) {
  return cursor && <span role="status" className="calendar-vim-mode">
    {cursor.anchor ? "Visual" : "Normal"} · {detailedTime.format(cursor.at)}
  </span>;
}

type Range = { start: string; end: string };
type ScheduleProps = {
  range: Range; context: CalendarContext; firstDay: number; slotMinutes: number; autoScroll: boolean; rows: CalendarEntry[]; titles: CalendarTitles; live: LivePlacement[];
  inspect: (entry: string, launcher: HTMLElement) => void;
  googleEvents: GoogleEvent[]; inspectGoogle: (id: string, launcher: HTMLElement) => void;
  localEvents: LocalEvent[]; inspectLocal: (id: string, launcher: HTMLElement) => void;
  ghosts: AIGhost[];
};

export type CalendarEventGestures = {
  allows: (row: CalendarEntry) => boolean;
  canRemove: (row: CalendarEntry) => boolean;
  remove: (row: CalendarEntry, launcher: HTMLElement) => void;
  edit: (row: CalendarEntry, launcher: HTMLElement, proposal: ProposedTime, gesture: "move" | "resize") => void;
};

function entryHref(context: CalendarContext, id: string) {
  return calendarHref(previewRoutes.calendar.preview, { ...context, entry: id });
}

function openEntry(event: MouseEvent<HTMLAnchorElement> | EventClickArg["jsEvent"],
  entry: string, launcher: HTMLElement, inspect: ScheduleProps["inspect"]) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  inspect(entry, launcher);
}

export function CalendarGrid({ context, firstDay, slotMinutes, autoScroll, rows, titles, live, inspect, googleEvents, inspectGoogle,
  localEvents, inspectLocal, ghosts, taskPaints, dropTask, selectRange, gestures, railRemovalId, scrollNow, cursor, keyboard, mobile, gridRef }: ScheduleProps & {
  mobile: boolean;
  taskPaints: ReadonlyMap<string, TaskPaint>;
  dropTask?: (card: HTMLElement, date: Date) => void;
  selectRange?: (start: Date, end: Date) => void;
  gestures?: CalendarEventGestures;
  railRemovalId?: string;
  scrollNow: number;
  cursor?: Cursor;
  keyboard: boolean;
  gridRef?: RefObject<HTMLDivElement | null>;
}) {
  const ownGrid = useRef<HTMLDivElement>(null);
  const grid = gridRef ?? ownGrid;
  const calendar = useRef<FullCalendar>(null);
  const dropRail = useRef<HTMLElement | null>(null);
  const droppedOnRail = useRef(false);
  const gestureRow = useRef<CalendarEntry | undefined>(undefined);
  function clearDropHint() {
    dropRail.current?.removeAttribute("data-schedule-drop");
    dropRail.current = null;
  }
  useLayoutEffect(() => clearDropHint, [context.date, context.view, firstDay, autoScroll]);
  useLayoutEffect(() => {
    const api = calendar.current?.getApi();
    if (!api) return;
    api.unselect();
    if (!cursor) return;
    const range = cursorRange(cursor, slotMinutes);
    if (context.view === "dayGridMonth") {
      api.select({ start: localDay(range.start), end: shiftDay(localDay(new Date(+range.end - 1)), 1), allDay: true });
    } else {
      api.select(range);
      api.scrollToTime(calendarScrollTime(true, cursor.at));
    }
  }, [cursor, slotMinutes, context.date, context.view]);
  useLayoutEffect(() => {
    if (scrollNow) calendar.current?.getApi().scrollToTime(calendarScrollTime(true));
  }, [scrollNow]);
  useLayoutEffect(() => {
    const node = grid.current;
    if (!node) return;
    let width = node.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (width === node.clientWidth) return;
      width = node.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => calendar.current?.getApi().updateSize());
    });
    observer.observe(node);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);
  const byId = new Map(rows.map(row => [row.id, row]));
  function propose({ event, el, revert }: { event: EventClickArg["event"]; el: HTMLElement; revert: () => void },
    gesture: "move" | "resize", monthDelta?: { start: number; end: number }) {
    const row = gestureRow.current;
    gestureRow.current = undefined;
    const proposal = row?.id === event.id && gestures?.allows(row) && (monthDelta
      ? calendarGesture(row, shiftCalendarWallDays(new Date(row.start_time), monthDelta.start),
        row.end_time ? shiftCalendarWallDays(new Date(row.end_time), monthDelta.end) : null, false)
      : calendarGesture(row, gesture === "resize" ? new Date(row.start_time) : event.start, event.end, event.allDay));
    // The grid displays saved times until the daemon acknowledges the edit.
    revert();
    if (row && proposal && gestures) gestures.edit(row, el, proposal, gesture);
  }
  const compactMonth = mobile && context.view === "dayGridMonth";
  return <div className={compactMonth ? "calendar-grid calendar-month-compact" : "calendar-grid"} role="region" aria-label="Calendar grid" tabIndex={keyboard ? 0 : undefined} ref={grid}>
    <FullCalendar ref={calendar} key={`${context.date}:${context.view}:${firstDay}:${autoScroll}`} plugins={plugins}
      initialDate={context.date} initialView={context.view} firstDay={firstDay} headerToolbar={false}
      dayHeaders={!mobile || context.view !== "timeGridDay"}
      height={compactMonth ? "auto" : "max(26rem, calc(100dvh - 10rem))"} allDaySlot={localEvents.length > 0 || googleEvents.some(row => row.kind === "google_all_day_event")} scrollTime={calendarScrollTime(autoScroll)} scrollTimeReset={false}
      slotDuration={{ minutes: slotMinutes }} defaultTimedEventDuration={{ minutes: slotMinutes }} nowIndicator
      droppable={Boolean(dropTask)} dropAccept="[data-calendar-drag]"
      drop={({ draggedEl, date, allDay }) => {
        if (!allDay || context.view === "dayGridMonth") dropTask?.(draggedEl, allDay ? calendarMonthSlot(date, slotMinutes).start : date);
      }}
      selectAllow={({ allDay }) => !allDay || context.view === "dayGridMonth"}
      eventMaxStack={3} dayMaxEvents={compactMonth ? 2 : 3}
      moreLinkContent={compactMonth ? ({ num }) => `+${num}` : undefined} eventMinHeight={28} editable={false} selectable={Boolean(selectRange)} selectMirror
      // Off-grid drops need the drag-stop event even when CSS transitions don't complete.
      dragRevertDuration={0}
      eventDragStart={({ event }) => {
        droppedOnRail.current = false;
        const row = gestureRow.current = byId.get(event.id);
        if (!row || !gestures?.canRemove(row)) return;
        dropRail.current = document.getElementById("calendar-planning");
        dropRail.current?.setAttribute("data-schedule-drop", "");
      }}
      eventDragStop={({ event, el, jsEvent }) => {
        const row = gestureRow.current;
        const rail = dropRail.current?.getBoundingClientRect();
        clearDropHint();
        if (row?.id === event.id && rail &&
          jsEvent.clientX >= rail.left && jsEvent.clientX < rail.right &&
          jsEvent.clientY >= rail.top && jsEvent.clientY < rail.bottom) {
          droppedOnRail.current = true;
          gestureRow.current = undefined;
          if (gestures?.canRemove(row)) gestures.remove(row, el);
        }
      }}
      eventDrop={arg => {
        // FullCalendar can still register a grid hit from the dragged block's center
        // after the pointer has already landed in the planning rail.
        if (droppedOnRail.current) { arg.revert(); return; }
        propose(arg, "move", context.view === "dayGridMonth" ? { start: arg.delta.days, end: arg.delta.days } : undefined);
      }}
      eventResizeStart={({ event }) => { gestureRow.current = byId.get(event.id); }}
      eventResize={arg => {
        const { years, months, days, milliseconds } = arg.startDelta;
        if (years || months || days || milliseconds) { arg.revert(); return; }
        propose(arg, "resize", context.view === "dayGridMonth" ? { start: 0, end: arg.endDelta.days } : undefined);
      }}
      select={({ start, end, allDay, view, jsEvent }) => {
        if (!jsEvent) return; // Keyboard highlighting is a preview, not a selection gesture.
        view.calendar.unselect();
        if (!allDay) selectRange?.(start, end);
        else if (+shiftCalendarWallDays(start, 1) === +end) {
          const slot = calendarMonthSlot(start, slotMinutes);
          selectRange?.(slot.start, slot.end);
        } else selectRange?.(start, end);
      }}
      dayCellClassNames={({ date }) => localDay(date) === context.date ? ["calendar-anchor"] : []}
      views={{ timeGrid: { dayHeaderFormat: { weekday: "short", month: "numeric", day: "numeric" } },
        timeGridThreeDay: { type: "timeGrid", duration: { days: 3 }, dateAlignment: "day" } }}
      events={[...rows.map(row => {
        const paint = row.task_id ? taskPaints.get(row.task_id) : undefined;
        const kind = `calendar-event-${row.is_virtual ? "projection" : row.kind}`;
        const editable = Boolean(gestures?.allows(row));
        return {
          startEditable: editable || Boolean(gestures?.canRemove(row)), durationEditable: editable && !!row.end_time,
          id: row.id, title: entryTitle(row, titles), start: row.start_time, end: row.end_time ?? undefined,
          url: entryHref(context, row.id),
          backgroundColor: paint?.background, textColor: paint?.ink,
          extendedProps: { label: entryKind(row), caption: [row.task_id ? row.notes : null, row.tags].filter(Boolean).join(" · ") },
          classNames: [kind, ...(paint ? ["calendar-event-painted"] : []),
            ...(railRemovalId === row.id ? ["calendar-event-awaiting-removal"] : [])],
        };
      }), ...live.map(row => ({ id: row.id, title: row.title, start: row.start, end: row.end,
        url: row.href, extendedProps: { label: row.label, live: true }, classNames: ["calendar-event-live"] })),
      ...ghosts.map(row => ({ id: `ai-draft:${row.id}`, title: row.title, url: "#assistant-drawer",
        start: row.start, end: row.end, editable: false, startEditable: false, durationEditable: false,
        extendedProps: { label: aiGhostLabel(row), aiDraft: { batch: row.batch, item: row.id } },
        classNames: ["calendar-event-ai-draft", ...(row.operation === "delete" ? ["calendar-event-ai-remove"] : [])] })),
      ...googleEvents.map(row => ({ id: `google:${row.id}`, title: row.title, url: "#google-event-details",
        allDay: row.kind === "google_all_day_event", start: row.start_date ?? row.start_time ?? undefined,
        end: row.end_date ?? row.end_time ?? undefined, editable: false,
        extendedProps: { label: googleEventLabel(row), googleId: row.id }, classNames: ["calendar-event-google"] })),
      ...localEvents.map(row => ({ id: `local:${row.id}`, title: row.title, url: "#local-event-details",
        allDay: true, start: row.start_date, end: row.end_date, editable: false,
        extendedProps: { label: "TimeTrace · All day", localId: row.id } }))]}
      eventContent={({ event, timeText }) => <span className="calendar-event-text">
        {timeText && <span className="calendar-event-time">{timeText} · </span>}<strong>{event.title}</strong>
        <span className="calendar-event-context"><br />{event.extendedProps.label}
          {event.extendedProps.caption && <><br />{event.extendedProps.caption}</>}</span>
      </span>}
      eventDidMount={({ event, el, timeText }) => {
        el.setAttribute("aria-label", [event.title, event.extendedProps.label, timeText].filter(Boolean).join(", "));
      }}
      eventClick={({ event, el, jsEvent }) => {
        if (event.extendedProps.aiDraft) {
          jsEvent.preventDefault(); requestAIReview(event.extendedProps.aiDraft);
        } else if (event.extendedProps.googleId) {
          jsEvent.preventDefault();
          inspectGoogle(event.extendedProps.googleId, el);
        } else if (event.extendedProps.localId) {
          jsEvent.preventDefault();
          inspectLocal(event.extendedProps.localId, el);
        } else if (!event.extendedProps.live) openEntry(jsEvent, event.id, el, inspect);
      }} />
  </div>;
}

export function CalendarList({ range, context, rows, titles, live, inspect, googleEvents, inspectGoogle, localEvents, inspectLocal, ghosts, mobile }:
  ScheduleProps & { mobile: boolean }) {
  const intervals = rows.map(row => ({ row, start: Date.parse(row.start_time), end: Date.parse(row.end_time ?? row.start_time) }));
  const groups = [];
  for (let day = range.start; day < range.end; day = shiftDay(day, 1)) {
    const from = +new Date(`${day}T00:00:00`);
    const before = +new Date(`${shiftDay(day, 1)}T00:00:00`);
    const entries = intervals.filter(({ start, end }) => start < before && (start >= from || end > from));
    const timers = live.filter(row => Date.parse(row.start) < before && Date.parse(row.end) > from);
    const googleRows = googleEvents.filter(row => googleEventOnDay(row, day, shiftDay(day, 1)));
    const localRows = localEvents.filter(row => row.start_date <= day && row.end_date > day);
    const drafts = ghosts.filter(row => +row.start < before && +row.end > from);
    if (entries.length || timers.length || googleRows.length || localRows.length || drafts.length || context.view === "timeGridThreeDay") {
      groups.push({ day, from, entries, timers, googleRows, localRows, drafts });
    }
  }
  return <div className="calendar-list" aria-label="Calendar entries by day">
    {groups.map(({ day, from, entries, timers, googleRows, localRows, drafts }) => {
      const list = (items: typeof entries) => <ul>{items.map(({ row, start, end }) => <li key={row.id}>
        <a href={entryHref(context, row.id)} aria-current={context.entry === row.id ? "true" : undefined}
          onClick={event => openEntry(event, row.id, event.currentTarget, inspect)}>
          <strong>{entryTitle(row, titles)}</strong>
          <span className="muted">{entryKind(row)} · {start < from ? "Continues · " : ""}
            {clock.format(start)}{row.end_time ? ` – ${clock.format(end)}` : " · End unknown"}</span>
          {(row.tags || (row.task_id && row.notes)) && <span className="muted">{[row.task_id ? row.notes : null, row.tags].filter(Boolean).join(" · ")}</span>}
        </a>
      </li>)}</ul>;
      return <section key={day} data-date={day}>
        <h3 className={mobile && context.view === "timeGridDay" ? "preview-visually-hidden" : undefined}>
          {dayLabel.format(new Date(`${day}T12:00:00`))}
        </h3>
        {timers.length > 0 && <ul>{timers.map(timer => <li key={timer.id}>
          <a className="calendar-live-link" href={timer.href}><strong>{timer.title}</strong>
            <span>{timer.label} · {clock.format(new Date(timer.start))} – {clock.format(new Date(timer.end))}</span>
            <span>Open exact timer in Agenda</span></a>
        </li>)}</ul>}
        <LocalEventList events={localRows} inspect={inspectLocal} />
        {googleRows.length > 0 && <ul>{googleRows.map(row => <li key={row.id}>
          <button type="button" className="google-list-event" onClick={event => inspectGoogle(row.id, event.currentTarget)}>
            <strong>{row.title}</strong><span>{row.start_date ? "All day" : row.start_time && clock.format(new Date(row.start_time))} · {googleEventLabel(row)}</span>
          </button>
        </li>)}</ul>}
        {drafts.length > 0 && <ul>{drafts.map(row => <li key={row.id}>
          <button type="button" className="calendar-event-ai-draft calendar-ai-list-item" onClick={() => requestAIReview({ batch: row.batch, item: row.id })}>
            <strong>{row.title}</strong><span>{aiGhostLabel(row)} · {clock.format(row.start)} – {clock.format(row.end)}</span>
          </button>
        </li>)}</ul>}
        {entries.length ? list(entries.slice(0, 4)) : !timers.length && !googleRows.length && !localRows.length && !drafts.length &&
          <p className="muted">No entries on this date.</p>}
        {entries.length > 4 && <details>
          <summary>{entries.length - 4} more {entries.length === 5 ? "entry" : "entries"}</summary>
          {list(entries.slice(4))}
        </details>}
      </section>;
    })}
  </div>;
}
