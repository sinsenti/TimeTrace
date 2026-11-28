import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { components } from "./api.generated";
import { dayWindow, localDay, shiftDay } from "./local-day";
import { readDay } from "./reads";
import { ActiveTimers } from "./active-timers";
import { TaskDiscovery } from "./task-discovery";
import { TimerWorkspaceProvider } from "./timer-workspace";
import { useRead } from "./use-read";
import "./styles.css";

type AgendaItem = components["schemas"]["AgendaRead"]["items"][number];
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const fullTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const preciseTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset",
});

function interval(start: string, end: string | null, day?: string) {
  const format = (value: string) => {
    const date = new Date(value);
    if (!day) return preciseTime.format(date);
    return day === localDay(date) ? time.format(date) : fullTime.format(date);
  };
  return `${format(start)} – ${end ? format(end) : "End unknown"}`;
}

function kindLabel(row: AgendaItem) {
  if (row.kind === "scheduled_session") return row.is_virtual ? "Projected occurrence" : "Scheduled plan";
  return row.kind === "recorded_work" ? "Recorded work" : "Uncertain legacy";
}

function taskTitle(taskId: string | null, title?: string | null) {
  return title ?? (taskId ? `Task unavailable · ${taskId.slice(-8)}` : "Unassigned");
}

function rowTitle(row: AgendaItem, titles: Record<string, string> | null | undefined) {
  return taskTitle(row.task_id ?? null, row.task_id ? titles?.[row.task_id] : null);
}

function Retry({ noun, action }: { noun: string; action: () => void }) {
  return <div className="read-error">
    <p role="alert">Could not load {noun}.</p>
    <button type="button" onClick={action} aria-label={`Retry ${noun}`}>Retry</button>
  </div>;
}

function Inspector({ row, title, goBack }: {
  row: AgendaItem; title: string; goBack: () => void;
}) {
  return <>
    <h3>{title}</h3>
    <p>{kindLabel(row)}</p>
    <dl>
      <dt>{row.kind === "scheduled_session" ? "Current schedule" : "Full interval"}</dt>
      <dd>{interval(row.start_time, row.end_time)}</dd>
      {row.kind === "scheduled_session" && <>
        <dt>Original schedule</dt><dd>{interval(row.original_start, row.original_end)}</dd>
      </>}
      {row.kind === "recorded_work" && <>
        <dt>Source</dt><dd>{row.provenance === "timer" ? "Timer" : "Manual recording"}</dd>
        <dt>Plan link</dt><dd>{row.scheduled_session_id ? "Linked to a scheduled plan" : "No linked plan"}</dd>
      </>}
      {row.notes && <><dt>Notes</dt><dd className="notes">{row.notes}</dd></>}
    </dl>
    {row.kind === "legacy_uncertain" && <p className="muted">This entry is not confirmed recorded work.</p>}
    <button type="button" onClick={goBack}>Back to selected entry</button>
  </>;
}

function History({ day }: { day: string }) {
  const { read, retry } = useRead(readDay, day);
  const [selection, setSelection] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const selectedButton = useRef<HTMLButtonElement | null>(null);
  const selected = read.status === "ready" ? read.data.items.find((row) => row.id === selection) : undefined;
  const start = dayWindow(day).start;
  return <section aria-labelledby="history-title" className="history">
    <div className="panel">
      <h2 id="history-title">History &amp; Plans</h2>
      {read.status === "loading" && <p role="status">Loading day…</p>}
      {read.status === "failed" && <Retry noun="this day" action={retry} />}
      {read.status === "ready" && (read.data.items.length === 0 ?
        <p role="status">No history or plans for this day.</p> :
        <>
          <p className="muted">{read.data.items.length} {read.data.items.length === 1 ? "entry" : "entries"}</p>
          <ul className="ledger" aria-label="Day entries">
            {read.data.items.map((row) => <li key={row.id}>
              <button type="button" aria-pressed={row.id === selection} aria-controls="entry-details"
                onClick={(event) => {
                  selectedButton.current = event.currentTarget;
                  setSelection(row.id);
                  requestAnimationFrame(() => {
                    heading.current?.focus();
                    if (matchMedia("(max-width: 44rem)").matches) {
                      heading.current?.scrollIntoView({ block: "start" });
                    }
                  });
                }}>
                <strong>{rowTitle(row, read.data.task_titles)}</strong>
                <span className="kind" data-kind={row.kind} data-projected={row.is_virtual}>{kindLabel(row)}</span>
                <span>{interval(row.start_time, row.end_time, day)}
                  {new Date(row.start_time) < new Date(start) && <> · <span className="carry-in">Carry-in</span></>}
                </span>
              </button>
            </li>)}
          </ul>
        </>)}
    </div>
    <aside id="entry-details" className="panel" aria-labelledby="details-title">
      <h2 id="details-title" tabIndex={-1} ref={heading}>Entry details</h2>
      {read.status === "ready" && selected ?
        <Inspector row={selected} title={rowTitle(selected, read.data.task_titles)}
          goBack={() => selectedButton.current?.focus()} /> :
        <p className="muted">Select an entry to inspect it.</p>}
    </aside>
  </section>;
}

function App() {
  const [day, setDay] = useState(localDay);
  return <main>
    <header className="masthead">
      <div>
        <p className="eyebrow">TimeTrace · Preview</p>
        <h1>Agenda</h1>
      </div>
      <a href="/agenda-view">Back to current Agenda</a>
    </header>
    <ActiveTimers />
    <section className="panel" aria-labelledby="day-title">
      <h2 id="day-title">Activity</h2>
      <div className="day-controls">
        <label className="day-field">Local date
          <input type="date" value={day} onChange={(e) => {
            const value = e.target.value;
            if (/^\d{4}-\d{2}-\d{2}$/.test(value)) setDay(value);
          }} />
        </label>
        <div className="day-buttons">
          <button type="button" onClick={() => setDay((date) => shiftDay(date, -1))}>Previous day</button>
          <button type="button" onClick={() => setDay(localDay())}>Today</button>
          <button type="button" onClick={() => setDay((date) => shiftDay(date, 1))}>Next day</button>
        </div>
      </div>
    </section>
    <TaskDiscovery />
    <History key={day} day={day} />
  </main>;
}

createRoot(document.getElementById("root")!).render(<TimerWorkspaceProvider><App /></TimerWorkspaceProvider>);
