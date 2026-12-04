import { useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { PlanDialog } from "../plan-shared";
import { localDay, parseLocalDay, shiftDay } from "../local-day";
import { calendarRange, moveCalendarDate, viewLabels, type CalendarContext, type CalendarView } from "./context";
import { CalendarMarkdownExport } from "./markdown-export";

const rangeDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const monthDate = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const phoneDayDate = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const phoneRangeDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const noon = (day: string) => new Date(`${day}T12:00:00`);
const phoneQuery = "(max-width: 44rem)";
const phoneMatches = () => matchMedia(phoneQuery).matches;
function subscribePhone(change: () => void) {
  const media = matchMedia(phoneQuery);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

function GoToDate({ date, launcher, close, go, jumpToday, fallbackFocus }: {
  date: string; launcher: HTMLElement; close: () => void; go: (date: string) => void;
  jumpToday: () => void; fallbackFocus: () => HTMLElement | null;
}) {
  const [value, setValue] = useState(date);
  const day = parseLocalDay(value);
  return <PlanDialog title="Go to date" launcher={launcher} cancel={close} className="calendar-date-dialog" fallbackFocus={fallbackFocus}>
    <form onSubmit={event => {
      event.preventDefault();
      if (day) { go(day); close(); }
    }}>
      <label>Local date <input type="date" required value={value} onChange={event => setValue(event.currentTarget.value)} /></label>
      <div className="plan-actions"><button type="submit" disabled={!day}>Go to date</button>
        <button type="button" onClick={() => { jumpToday(); close(); }}>Today</button>
        <button type="button" onClick={close}>Cancel</button></div>
    </form>
  </PlanDialog>;
}

export const useCalendarPhone = () => useSyncExternalStore(subscribePhone, phoneMatches);

export function CalendarToolbar({ context, firstDay, showDate, showView, today, dateField, dateButton, dateControl, mobile, options, setOptions, setOptionsBody, createControls }: {
  context: CalendarContext; firstDay: number; showDate: (date: string) => void; showView: (view: CalendarView) => void;
  today: () => void; dateField: RefObject<HTMLInputElement | null>; dateButton: RefObject<HTMLButtonElement | null>;
  dateControl: () => HTMLElement | null; mobile: boolean; options?: HTMLElement; setOptions: (value: HTMLElement | undefined) => void;
  setOptionsBody: (node: HTMLDivElement | null) => void; createControls: ReactNode;
}) {
  const [datePicker, setDatePicker] = useState<HTMLElement>();
  const range = calendarRange(context.date, context.view, firstDay);
  const lastDay = noon(shiftDay(range.end, -1));
  const monthView = context.view === "dayGridMonth";
  const rangeLabel = monthView ? monthDate.format(noon(context.date)) : rangeDate.formatRange(noon(range.start), lastDay);
  const phoneDateLabel = monthView ? rangeLabel : context.view === "timeGridDay" ? phoneDayDate.format(noon(context.date))
    : phoneRangeDate.formatRange(noon(range.start), lastDay);
  return <>        {mobile ? <div className="calendar-phone-toolbar" role="group" aria-label="Calendar controls">
          <button type="button" aria-label="Previous" onClick={() => showDate(moveCalendarDate(context.date, context.view, -1, firstDay))}>‹</button>
          <button ref={dateButton} type="button" className="calendar-phone-date" aria-haspopup="dialog"
            aria-label={`Go to date: ${phoneDateLabel}`} onClick={event => setDatePicker(event.currentTarget)}>
            <span>{phoneDateLabel}</span><span aria-hidden="true">▾</span>
          </button>
          <button type="button" aria-label="Next" onClick={() => showDate(moveCalendarDate(context.date, context.view, 1, firstDay))}>›</button>
          <button type="button" aria-label="Calendar options" aria-haspopup="dialog"
            onClick={event => setOptions(event.currentTarget)}>···</button>
        </div> : <div className="calendar-controls" role="group" aria-label="Calendar controls">
          <div className="calendar-view-switch" role="group" aria-label="Calendar view">
            {(Object.entries(viewLabels) as [CalendarView, string][]).map(([view, label]) =>
              <button key={view} type="button" aria-pressed={context.view === view} onClick={() => showView(view)}>{label}</button>)}
          </div>
          <div className="calendar-date-switch" role="group" aria-label="Calendar date">
            <button type="button" onClick={() => showDate(moveCalendarDate(context.date, context.view, -1, firstDay))}>Previous</button>
            <button type="button" onClick={() => showDate(moveCalendarDate(context.date, context.view, 1, firstDay))}>Next</button>
            <input type="date" aria-label="Local date" ref={dateField} value={context.date} onChange={event => {
              const day = parseLocalDay(event.currentTarget.value);
              if (day) showDate(day);
            }} />
          </div>
          <button type="button" onClick={today}>Today</button>
          <h2 id="calendar-range" className={context.view === "timeGridDay" ? "preview-visually-hidden" : undefined}>{rangeLabel}</h2>
          <div className="calendar-primary-actions">
            {!options && createControls}
            <details className="calendar-more">
              <summary>More</summary>
              <div className="calendar-more-actions"><CalendarMarkdownExport /></div>
            </details>
          </div>
        </div>}
        {mobile && <h2 id="calendar-range" className="preview-visually-hidden">{rangeLabel}</h2>}
        {datePicker && <GoToDate date={context.date} launcher={datePicker} close={() => setDatePicker(undefined)}
          go={showDate} jumpToday={today} fallbackFocus={dateControl} />}
        {options && <PlanDialog title="Calendar options" launcher={options} cancel={() => setOptions(undefined)}
          className="calendar-options-sheet" fallbackFocus={dateControl}>
          <button type="button" className="calendar-options-close" aria-label="Close Calendar options" onClick={() => setOptions(undefined)}>×</button>
          <div className="calendar-options-views" role="group" aria-label="Calendar view">
            {(Object.entries(viewLabels) as [CalendarView, string][]).map(([view, label]) =>
              <button key={view} type="button" aria-pressed={context.view === view} onClick={() => { showView(view); setOptions(undefined); }}>{label}</button>)}
          </div>
          {createControls}
          <div className="calendar-options-range" ref={setOptionsBody} />
          <CalendarMarkdownExport />
        </PlanDialog>}
  </>;
}
