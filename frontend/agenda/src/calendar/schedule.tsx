import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import type { MouseEvent } from "react";
import type { EventClickArg } from "@fullcalendar/core";
import { localDay, shiftDay } from "../local-day";
import { calendarHref, calendarScrollTime, type CalendarContext } from "./context";
import { entryKind, entryTitle, type CalendarEntry, type CalendarTitles } from "./data";
import { legacyUiEnabled, previewRoutes } from "../preview-routes";
import type { LivePlacement } from "./live";
import type { TaskPaint } from "./colors";
import type { GoogleEvent } from "../google/api";
import { googleEventLabel, googleEventOnDay } from "../google/events";

const dayLabel = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "short", day: "numeric" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const plugins = [dayGridPlugin, timeGridPlugin];

type Range = { start: string; end: string };
type ScheduleProps = {
  range: Range; context: CalendarContext; firstDay: number; slotMinutes: number; autoScroll: boolean; rows: CalendarEntry[]; titles: CalendarTitles; live: LivePlacement[];
  inspect: (entry: string, launcher: HTMLElement) => void;
  googleEvents: GoogleEvent[]; inspectGoogle: (id: string, launcher: HTMLElement) => void;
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

export function CalendarGrid({ context, firstDay, slotMinutes, autoScroll, rows, titles, live, inspect, googleEvents, inspectGoogle, taskPaints }: ScheduleProps & {
  taskPaints: ReadonlyMap<string, TaskPaint>;
}) {
  return <div className="calendar-grid" aria-label="Calendar grid">
    <FullCalendar key={`${context.date}:${context.view}:${firstDay}:${autoScroll}`} plugins={plugins}
      initialDate={context.date} initialView={context.view} firstDay={firstDay} headerToolbar={false}
      height="max(26rem, calc(100dvh - 10rem))" allDaySlot={googleEvents.some(row => row.kind === "google_all_day_event")} scrollTime={calendarScrollTime(autoScroll)} scrollTimeReset={false}
      slotDuration={{ minutes: slotMinutes }} defaultTimedEventDuration={{ minutes: slotMinutes }} nowIndicator
      eventMaxStack={3} dayMaxEvents={3} eventMinHeight={28} editable={false} selectable={false}
      dayCellClassNames={({ date }) => localDay(date) === context.date ? ["calendar-anchor"] : []}
      views={{ timeGrid: { dayHeaderFormat: { weekday: "short", month: "numeric", day: "numeric" } },
        timeGridThreeDay: { type: "timeGrid", duration: { days: 3 }, dateAlignment: "day" } }}
      events={[...rows.map(row => {
        const paint = row.task_id ? taskPaints.get(row.task_id) : undefined;
        const kind = `calendar-event-${row.is_virtual ? "projection" : row.kind}`;
        return {
          id: row.id, title: entryTitle(row, titles), start: row.start_time, end: row.end_time ?? undefined,
          url: entryHref(context, row.id),
          backgroundColor: paint?.background, textColor: paint?.ink,
          extendedProps: { label: entryKind(row) },
          classNames: paint ? [kind, "calendar-event-painted"] : [kind],
        };
      }), ...live.map(row => ({ id: row.id, title: row.title, start: row.start, end: row.end,
        url: row.href, extendedProps: { label: row.label, live: true }, classNames: ["calendar-event-live"] })),
      ...googleEvents.map(row => ({ id: `google:${row.id}`, title: row.title, url: "#google-event-details",
        allDay: row.kind === "google_all_day_event", start: row.start_date ?? row.start_time ?? undefined,
        end: row.end_date ?? row.end_time ?? undefined, editable: false,
        extendedProps: { label: googleEventLabel(row), googleId: row.id }, classNames: ["calendar-event-google"] }))]}
      eventContent={({ event, timeText }) => <span className="calendar-event-text">
        {timeText && <span>{timeText} · </span>}<strong>{event.title}</strong><br />{event.extendedProps.label}
      </span>}
      eventDidMount={({ event, el, timeText }) => {
        el.setAttribute("aria-label", [event.title, event.extendedProps.label, timeText].filter(Boolean).join(", "));
      }}
      eventClick={({ event, el, jsEvent }) => {
        if (event.extendedProps.googleId) {
          jsEvent.preventDefault();
          inspectGoogle(event.extendedProps.googleId, el);
        } else if (!event.extendedProps.live) openEntry(jsEvent, event.id, el, inspect);
      }} />
  </div>;
}

export function CalendarList({ range, context, rows, titles, live, inspect, googleEvents, inspectGoogle }: ScheduleProps) {
  const intervals = rows.map(row => ({ row, start: Date.parse(row.start_time), end: Date.parse(row.end_time ?? row.start_time) }));
  const groups = [];
  for (let day = range.start; day < range.end; day = shiftDay(day, 1)) {
    const from = +new Date(`${day}T00:00:00`);
    const before = +new Date(`${shiftDay(day, 1)}T00:00:00`);
    const entries = intervals.filter(({ start, end }) => start < before && (start >= from || end > from));
    const timers = live.filter(row => Date.parse(row.start) < before && Date.parse(row.end) > from);
    const googleRows = googleEvents.filter(row => googleEventOnDay(row, day, shiftDay(day, 1)));
    if (entries.length || timers.length || googleRows.length || context.view === "timeGridThreeDay") groups.push({ day, from, entries, timers, googleRows });
  }
  return <div className="calendar-list" aria-label="Calendar entries by day">
    {groups.map(({ day, from, entries, timers, googleRows }) => {
      const list = (items: typeof entries) => <ul>{items.map(({ row, start, end }) => <li key={row.id}>
        <a href={entryHref(context, row.id)} aria-current={context.entry === row.id ? "true" : undefined}
          onClick={event => openEntry(event, row.id, event.currentTarget, inspect)}>
          <strong>{entryTitle(row, titles)}</strong>
          <span className="muted">{entryKind(row)} · {start < from ? "Continues · " : ""}
            {clock.format(start)}{row.end_time ? ` – ${clock.format(end)}` : " · End unknown"}</span>
        </a>
      </li>)}</ul>;
      return <section key={day} data-date={day}>
        <h3>{dayLabel.format(new Date(`${day}T12:00:00`))}</h3>
        {timers.length > 0 && <ul>{timers.map(timer => <li key={timer.id}>
          <a className="calendar-live-link" href={timer.href}><strong>{timer.title}</strong>
            <span>{timer.label} · {clock.format(new Date(timer.start))} – {clock.format(new Date(timer.end))}</span>
            <span>Open exact timer in {legacyUiEnabled() ? "current Agenda" : "Agenda"}</span></a>
        </li>)}</ul>}
        {googleRows.length > 0 && <ul>{googleRows.map(row => <li key={row.id}>
          <button type="button" className="google-list-event" onClick={event => inspectGoogle(row.id, event.currentTarget)}>
            <strong>{row.title}</strong><span>{row.start_date ? "All day" : row.start_time && clock.format(new Date(row.start_time))} · {googleEventLabel(row)}</span>
          </button>
        </li>)}</ul>}
        {entries.length ? list(entries.slice(0, 4)) : !timers.length && !googleRows.length && <p className="muted">No entries on this date.</p>}
        {entries.length > 4 && <details>
          <summary>{entries.length - 4} more {entries.length === 5 ? "entry" : "entries"}</summary>
          {list(entries.slice(4))}
        </details>}
      </section>;
    })}
  </div>;
}
