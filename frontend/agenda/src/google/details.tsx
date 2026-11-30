import { useState } from "react";
import { LocalEventList, useLocalEvents } from "../all-day-events";
import { PlanDialog } from "../plan-shared";
import { shiftDay } from "../local-day";
import { interval } from "../ledger";
import { googleEventLabel, googleEventOnDay, googleEventPath } from "./events";
import { useGoogle, useGoogleRead } from "./state";
import type { GoogleEvent, PublishedFields } from "./api";

export function PublishedEvent({ fields }: { fields: PublishedFields }) {
  return <><p><strong>{fields.title}</strong> · {interval(fields.start.dateTime, fields.end.dateTime)}</p>
    {fields.description && <p className="notes">{fields.description}</p>}</>;
}

export function useGoogleEvents(start: string, end: string) {
  const { status } = useGoogle();
  const sources = status?.calendars.filter(source => source.selected) ?? [];
  const read = useGoogleRead<{ events: GoogleEvent[] }>(sources.length ? googleEventPath(start, end) : null);
  const events = read.data?.events.filter(event => sources.some(source => source.id === event.source_id));
  return { ...read, data: events ? { events } : undefined };
}

export function GoogleEventDetails({ event }: { event: GoogleEvent }) {
  return <>
    <p>{googleEventLabel(event)}</p>
    <p>{event.start_date && event.end_date
      ? `All day · ${event.start_date}${shiftDay(event.end_date, -1) !== event.start_date ? ` – ${shiftDay(event.end_date, -1)}` : ""}`
      : event.start_time ? interval(event.start_time, event.end_time) : ""}</p>
    {event.description && <p className="notes">{event.description}</p>}
    <p>Informational only. This event does not count as recorded work or block availability.</p>
  </>;
}

export function AgendaDayEvents({ day }: { day: string }) {
  const next = shiftDay(day, 1);
  const { data, error } = useGoogleEvents(day, next);
  const local = useLocalEvents(day, next);
  const rows = data?.events.filter(event => googleEventOnDay(event, day, next)) ?? [];
  const allDay = rows.filter(event => event.kind === "google_all_day_event");
  const timed = rows.filter(event => event.kind !== "google_all_day_event");
  const details = (event: GoogleEvent) => <details key={event.id}>
    <summary><strong>{event.title}</strong> · {event.start_date ? "All day" : event.start_time &&
      interval(event.start_time, event.end_time, day)} · {googleEventLabel(event)}</summary>
    <GoogleEventDetails event={event} />
  </details>;
  return <>
    <section className="panel google-events" aria-label="All day">
      <h2>All day</h2>
      <button type="button" onClick={event => local.create(event.currentTarget, day)}>Add all-day event</button>
      {local.error}
      <LocalEventList events={local.events} inspect={local.inspect} />
      {allDay.map(details)}
    </section>
    {(error || timed.length > 0) && <section className="panel google-events" aria-label="Google Calendar events">
      <h2>Google Calendar</h2>
      {error && <p role="alert">Could not load Google Calendar events.</p>}
      {timed.map(details)}
    </section>}
    {local.dialog}
  </>;
}

export function useGoogleEventInspector(events: GoogleEvent[]) {
  const [selection, setSelection] = useState<{ id: string; launcher: HTMLElement }>();
  const event = events.find(row => row.id === selection?.id);
  // The launcher is an anchor in FullCalendar and a button in list view.
  const dialog = event && selection && <PlanDialog title={event.title} launcher={selection.launcher} cancel={() => setSelection(undefined)}>
    <GoogleEventDetails event={event} /><button type="button" onClick={() => setSelection(undefined)}>Close</button>
  </PlanDialog>;
  return { dialog, inspectGoogle: (id: string, launcher: HTMLElement) => setSelection({ id, launcher }) };
}
