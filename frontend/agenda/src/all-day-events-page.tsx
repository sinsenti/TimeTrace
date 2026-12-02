import { useState } from "react";
import { LocalEventList, useLocalEvents } from "./all-day-events";
import { localDay, parseLocalDay, shiftDay } from "./local-day";

// A bounded local qualification surface; no Calendar, Google or timer capabilities implied.
export default function AllDayEventsPage() {
  const [day, setDay] = useState(() => parseLocalDay(new URLSearchParams(location.search).get("date")) ?? localDay());
  const local = useLocalEvents(day, shiftDay(day, 1));
  return <main>
    <h1>Local all-day events</h1>
    <nav aria-label="Planning pages"><a href={"/calendar-preview?date=" + day}>Calendar</a>{" · "}
      <a href={"/agenda-preview?date=" + day}>Agenda</a></nav>
    <p>Informational only. These date-only events do not count as recorded work or block availability.</p>
    <p>Local PostgreSQL qualification. Native plans are available on Calendar and Agenda; timer controls are on Tasks. Google Calendar is unavailable.</p>
    <label>Event date <input type="date" required value={day} onChange={event => {
      const next = parseLocalDay(event.target.value);
      if (next) setDay(next);
    }} /></label>
    <section aria-label="All day">
      <h2>{day}</h2>
      <button type="button" onClick={event => local.create(event.currentTarget, day)}>Add all-day event</button>
      {local.error}
      <LocalEventList events={local.events} inspect={local.inspect} />
    </section>
    {local.dialog}
  </main>;
}
