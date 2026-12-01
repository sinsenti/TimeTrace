import { useEffect, useState, type ReactNode } from "react";
import { agendaWeekDays } from "./agenda-day-planner";
import { localDay, shiftDay } from "./local-day";

const month = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const heading = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const fullDay = new Intl.DateTimeFormat(undefined, { dateStyle: "full" });

export function AgendaPlannerHeading({ day }: { day: string }) {
  const date = new Date(`${day}T12:00:00`);
  return <div className="agenda-planner-heading">
    <p className="agenda-planner-month">{month.format(date)}</p>
    <h2 id="planner-day-title">{heading.format(date)} {date.getDate()}</h2>
  </div>;
}

export function AgendaWeekStrip({ day, showDay, dateControls }: {
  day: string; showDay: (day: string) => void; dateControls: ReactNode;
}) {
  const [firstDay, setFirstDay] = useState(() => getUserSettings().firstDayOfWeek);
  useEffect(() => {
    const update = () => setFirstDay(getUserSettings().firstDayOfWeek);
    window.addEventListener("storage", update);
    window.addEventListener("focus", update);
    window.addEventListener("pageshow", update);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("pageshow", update);
    };
  }, []);
  const today = localDay();
  return <nav aria-label="Agenda week" className="agenda-week-navigation">
      <div className="agenda-week-controls">
        <button type="button" aria-label="Previous week" onClick={() => showDay(shiftDay(day, -7))}>‹</button>
        <button type="button" onClick={() => showDay(localDay())}>{day === today ? "Today" : "Back to today"}</button>
        <button type="button" aria-label="Next week" onClick={() => showDay(shiftDay(day, 7))}>›</button>
        <details className="agenda-week-jump"><summary>Go to date</summary>{dateControls}</details>
      </div>
      <div className="agenda-week-strip">
        {agendaWeekDays(day, firstDay).map(value => {
          const date = new Date(`${value}T12:00:00`);
          return <button type="button" key={value} data-day={value} aria-label={fullDay.format(date)}
            aria-pressed={value === day} aria-current={value === today ? "date" : undefined} onClick={() => showDay(value)}>
            <span>{weekday.format(date)}</span><strong>{date.getDate()}</strong>
          </button>;
        })}
      </div>
  </nav>;
}
