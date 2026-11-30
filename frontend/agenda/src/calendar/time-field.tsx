import { useId, useRef, useState } from "react";
import "./time-field.css";

const hours = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"));
const quarters = ["00", "15", "30", "45"];
const pattern = "([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?";

export function CalendarTimeField({ label, value, change, required = true }: {
  label: string; value: string; change: (value: string) => void; required?: boolean;
}) {
  const heading = useId();
  const clockField = useRef<HTMLInputElement>(null);
  const [day = "", clock = ""] = value.split("T");
  const shown = clock.replace(/^(\d{2}:\d{2}):00$/, "$1");
  const [hour, setHour] = useState("09");

  function update(date: string, time: string) {
    change(date || time ? `${date}T${time}` : "");
  }

  return <div className="calendar-endpoint" role="group" aria-labelledby={heading}>
    <span id={heading} className="calendar-endpoint-heading">{label}</span>
    <div className="calendar-endpoint-fields">
      <label>Date<input type="date" aria-label={`${label} date`} required={required || Boolean(clock)} value={day}
        onChange={event => update(event.currentTarget.value, clock)} /></label>
      <label>Time<input ref={clockField} type="text" aria-label={`${label} time`} autoComplete="off" placeholder="HH:mm"
        required={required || Boolean(day)} pattern={pattern} title="24-hour time: HH:mm or HH:mm:ss" value={shown}
        onChange={event => update(day, event.currentTarget.value)} /></label>
    </div>
    <details className="calendar-clock-picker" onToggle={event => {
      if (event.currentTarget.open) setHour(hours.includes(shown.slice(0, 2)) ? shown.slice(0, 2) : "09");
    }}>
      <summary aria-label={`Pick ${label.toLowerCase()} time`}>Pick time</summary>
      <div className="calendar-clock-options">
        <label>Hour<select aria-label={`${label} hour`} value={hour} onChange={event => setHour(event.currentTarget.value)}>
          {hours.map(option => <option key={option} value={option}>{option}</option>)}
        </select></label>
        <div role="group" aria-label="Quarter-hour choices">{quarters.map(minute => <button key={minute} type="button"
          onClick={event => {
            update(day, `${hour}:${minute}`);
            clockField.current?.focus({ preventScroll: true });
            const picker = event.currentTarget.closest("details");
            if (picker) picker.open = false;
          }}>:{minute}</button>)}</div>
      </div>
    </details>
  </div>;
}
