import type { GoogleEvent } from "./api";

// Preserve the local date label for date-only Google events while giving the server
// the exact instant for timed events, including offset changes across the range.
export function googleBoundary(day: string) {
  const local = new Date(`${day}T00:00:00`);
  const offset = -local.getTimezoneOffset();
  const magnitude = Math.abs(offset);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${day}T00:00:00${offset < 0 ? "-" : "+"}${pad(Math.floor(magnitude / 60))}:${pad(magnitude % 60)}`;
}

export function googleEventPath(start: string, end: string) {
  return `/events?${new URLSearchParams({ start: googleBoundary(start), end: googleBoundary(end) })}`;
}

export function googleEventLabel(event: GoogleEvent) {
  return [event.calendar_name, "Google Calendar · Read-only", event.recurring_event_id && "Recurring", event.stale && "Stale"].filter(Boolean).join(" · ");
}

export function googleEventOnDay(event: GoogleEvent, day: string, next: string) {
  return event.start_date && event.end_date ? event.start_date < next && event.end_date > day
    : Boolean(event.start_time && event.end_time && Date.parse(event.start_time) < Date.parse(googleBoundary(next))
      && Date.parse(event.end_time) > Date.parse(googleBoundary(day)));
}
