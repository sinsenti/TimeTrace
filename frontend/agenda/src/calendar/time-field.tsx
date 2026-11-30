import { useId, useRef, useState } from "react";
import "./time-field.css";

const hours = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0"));
const quarters = ["00", "15", "30", "45"];
const pattern = "([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?";

export function CalendarTimeField({ label, value, change, required = true, compact = false }: {
  label: string; value: string; change: (value: string) => void; required?: boolean; compact?: boolean;
}) {
  const heading = useId();
  const clockField = useRef<HTMLInputElement>(null);
  const [day = "", clock = ""] = value.split("T");
  const shown = clock.replace(/^(\d{2}:\d{2}):00$/, "$1");
  const [hour, setHour] = useState("09");
  const [open, setOpen] = useState(false);
  const pickerId = useId();
  const pickerLabel = `Pick ${label.toLowerCase()} time`;
  const seedHour = () => setHour(hours.includes(shown.slice(0, 2)) ? shown.slice(0, 2) : "09");

  function update(date: string, time: string) {
    change(date || time ? `${date}T${time}` : "");
  }

  const picker = <div className="calendar-clock-options" id={pickerId}>
    <label>Hour<select aria-label={`${label} hour`} value={hour} onChange={event => setHour(event.currentTarget.value)}>
      {hours.map(option => <option key={option} value={option}>{option}</option>)}
    </select></label>
    <div role="group" aria-label="Quarter-hour choices">{quarters.map(minute => <button key={minute} type="button"
      onClick={event => {
        update(day, `${hour}:${minute}`);
        setOpen(false);
        clockField.current?.focus({ preventScroll: true });
        const disclosure = !compact && event.currentTarget.closest("details");
        if (disclosure) disclosure.open = false;
      }}>:{minute}</button>)}</div>
  </div>;

  return <div className={compact ? "calendar-endpoint calendar-endpoint-compact" : "calendar-endpoint"} role="group" aria-labelledby={heading}>
    <span id={heading} className="calendar-endpoint-heading">{label}</span>
    <div className="calendar-endpoint-fields">
      <label><span>Date</span><input type="date" aria-label={`${label} date`} required={required || Boolean(clock)} value={day}
        onChange={event => update(event.currentTarget.value, clock)} /></label>
      <label><span>Time</span><input ref={clockField} type="text" aria-label={`${label} time`} autoComplete="off" placeholder="HH:mm"
        required={required || Boolean(day)} pattern={pattern} title="24-hour time: HH:mm or HH:mm:ss" value={shown}
        onChange={event => update(day, event.currentTarget.value)} /></label>
    </div>
    {compact ? <>
      <button type="button" className="calendar-compact-clock-button" aria-label={pickerLabel}
        aria-expanded={open} aria-controls={open ? pickerId : undefined} onClick={() => {
          if (!open) seedHour();
          setOpen(!open);
        }}>Pick</button>
      {open && picker}
    </> : <details className="calendar-clock-picker" onToggle={event => { if (event.currentTarget.open) seedHour(); }}>
      <summary aria-label={pickerLabel}>Pick time</summary>
      {picker}
    </details>}
  </div>;
}
