import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { localDay, shiftDay } from "../local-day";
import { saveLog, type Habit, type Log } from "./data";
import { Modal } from "./modal";
import { covered, logKey, type HabitsData } from "./use-habits";

const choices = [["completed", "Done"], ["failed", "Failed"], ["skipped", "Skipped"]] as const;
const resultLabels: Record<string, string> = {
  completed: "Done", failed: "Failed", skipped: "Skipped", pending: "Pending", in_progress: "In progress",
};

function result(log: Log | null | undefined, date: string) {
  return log ? (resultLabels[log.status] ?? log.status) : covered(date) ? "No record" : "Unknown";
}

export function HabitCard({ habit, data, compact, edit, dayContext, markDirty }: {
  habit: Habit; data: HabitsData; compact: boolean; edit: () => void; dayContext: (day: string) => void;
  markDirty: (owner: string, dirty: boolean) => void;
}) {
  const { id, name } = habit;
  const numeric = habit.habit_type === "numeric";
  const [end, setEnd] = useState(localDay);
  const [date, setDate] = useState(end);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [working, setWorking] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const selectedDay = useRef<HTMLButtonElement>(null);
  const restore = useRef(false);
  const clearButton = useRef<HTMLButtonElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const cancelConfirm = useRef<HTMLButtonElement>(null);
  const logFor = (day: string) => {
    const key = logKey(id, day);
    return !covered(day) && data.older.has(key) ? data.older.get(key) : habit.logs[day];
  };
  const baseline = (day: string) => {
    const log = logFor(day);
    return log ? String(numeric ? log.value : log.status) : "";
  };
  const isDirty = (day: string, value: string) => {
    const saved = baseline(day);
    return numeric && value !== "" && saved !== "" ? Number(value) !== Number(saved) : value !== saved;
  };
  const dirty = Object.entries(drafts).some(([day, value]) => isDirty(day, value));
  const log = logFor(date);
  const input = drafts[date] ?? baseline(date);
  const message = messages[date];
  const pending = working === date;

  useEffect(() => {
    markDirty(id, dirty);
    return () => markDirty(id, false);
  }, [markDirty, id, dirty]);
  // The clear trigger becomes disabled after an acknowledged clear. Keep focus
  // in that card, without pulling it back after the user navigates away.
  useEffect(() => {
    if (!confirm && !pending && restore.current) {
      restore.current = false;
      if (document.activeElement === document.body) (clearButton.current?.disabled ? saveButton : clearButton).current?.focus();
    }
  }, [confirm, pending]);
  useEffect(() => { if (confirm) cancelConfirm.current?.focus(); }, [confirm]);
  useLayoutEffect(() => {
    if (!sheetOpen) return;
    // The same date owner survives a breakpoint change; do not leave focus on
    // a removed dialog or a now-hidden roster launcher.
    selectedDay.current?.focus();
    if (!compact) setSheetOpen(false);
  }, [sheetOpen, compact]);

  function select(day: string) {
    restore.current = false;
    setDate(day);
    dayContext(day);
  }
  function move(day: string) { setEnd(day); select(day); }
  function note(day: string, text: string) { setMessages(previous => ({ ...previous, [day]: text })); }
  function discard(day: string) {
    setDrafts(previous => {
      const copy = { ...previous };
      delete copy[day];
      return copy;
    });
  }
  function stage(value: string) {
    if (isDirty(date, value)) setDrafts(previous => ({ ...previous, [date]: value }));
    else discard(date);
    note(date, "");
  }
  function write(erase = false) {
    if (data.pending || (erase && !log)) return;
    const amount = Number(input);
    if (!erase && (numeric ? input === "" || !Number.isFinite(amount) : !choices.some(([key]) => key === input))) {
      note(date, "Choose a result or enter a finite amount first.");
      return;
    }
    void data.mutate(async () => {
      setWorking(date);
      note(date, "Saving…");
      try {
        const row = await saveLog(id, date, erase ? { status: "erase" } : numeric ? { set_value: amount } : { status: input });
        data.logReceipt(id, date, row);
        discard(date);
        note(date, erase ? "Day cleared." : "Day saved.");
      } catch {
        note(date, `${erase ? "Clear" : "Save"} was not acknowledged. Check the record before retrying.`);
      } finally {
        setWorking(undefined);
      }
    });
  }

  function cancelEntry() {
    if (pending) return;
    discard(date);
    note(date, "");
    if (compact) setSheetOpen(false);
  }

  const controls = <>
    <header className="habit-preview-row"><h3><span className="habit-preview-color" style={{ backgroundColor: habit.color }} />{name}</h3>
      <button className="habit-quiet" type="button" onClick={edit}>Edit</button></header>
    <p className="habit-card-meta"><span>{habit.frequency}</span>
      {numeric && <span>Target {habit.target_value} {habit.unit}</span>}</p>
    <div className="habit-week-nav" role="group" aria-label="Week navigation">
      <button type="button" aria-label="Previous week" title="Previous week" onClick={() => move(shiftDay(end, -7))}>‹</button>
      <button className="habit-today" type="button" onClick={() => move(localDay())}>Today</button>
      <button type="button" aria-label="Next week" title="Next week" onClick={() => move(shiftDay(end, 7))}>›</button>
    </div>
    <div className="habit-preview-week" role="group" aria-label={`Choose a day for ${name}`}>
      {Array.from({ length: 7 }, (_, i) => shiftDay(end, i - 6)).map(day => {
        const dayLog = logFor(day);
        const weekday = new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" });
        return <button type="button" ref={day === date ? selectedDay : undefined} aria-pressed={day === date} aria-current={day === date ? "date" : undefined}
          data-unknown={!dayLog && !covered(day) || undefined} data-result={dayLog?.status}
          aria-label={`${weekday} ${day}: ${result(dayLog, day)}`} key={day} onClick={() => select(day)}>
          <small>{weekday}</small><strong>{Number(day.slice(-2))}</strong>
          <small aria-hidden="true">{dayLog ? ({ completed: "Done", failed: "Fail", skipped: "Skip", pending: "Pending", in_progress: "Active" }[dayLog.status] ?? "Log") : covered(day) ? "—" : "?"}</small>
        </button>;
      })}
    </div>
    <p className="habit-selected-result"><span>Selected day <time dateTime={date}>{date}</time></span>{" "}
      <strong>{result(log, date)}{numeric && log ? ` (${log.value}${habit.unit ? ` ${habit.unit}` : ""})` : ""}
        {isDirty(date, input) && " · Unsaved"}</strong></p>
    {!log && !covered(date) && <p className="habit-history-warning">Outside loaded history; a record may exist. Save explicitly to update this date.</p>}
    <div className="habit-entry-editor" onKeyDown={event => {
      if (event.key === "Escape" && !pending) { event.preventDefault(); cancelEntry(); }
      if (event.key === "Enter" && event.ctrlKey) { event.preventDefault(); write(); }
    }}>
      {numeric ? <label className="habit-entry-field"><span className="habit-entry-label">Amount{habit.unit ? ` (${habit.unit})` : ""}</span><input key={date} type="number" step="any" value={input} readOnly={pending}
        onChange={event => {
          const raw = event.currentTarget.value;
          stage(Number(raw) < 0 ? "0" : raw);
          if (Number(raw) < 0) note(date, "Negative amounts are clamped to zero.");
        }} /></label> : <div className="habit-entry-field">
        <span className="habit-entry-label" aria-hidden="true">Result</span>
        <div className="habit-result-segment" role="group" aria-label="Result">
          {choices.map(([key, label]) => <button type="button" key={key} aria-pressed={input === key} disabled={pending}
            onClick={() => stage(key)}>{label}</button>)}
        </div>
      </div>}
      <div className="habit-entry-actions">
        <button className="habit-save" type="button" ref={saveButton} aria-disabled={data.pending} onClick={() => write()}>{pending ? "Saving…" : "Save"}</button>
        <button className="habit-quiet" type="button" disabled={pending} onClick={cancelEntry}>Cancel</button>
        <button className="habit-quiet habit-clear" type="button" ref={clearButton} disabled={data.pending || !log} onClick={() => { restore.current = true; setConfirm(true); }}>Clear day</button>
      </div>
      {message && <p role="status">{message}</p>}
    </div>
  </>;

  const confirmation = confirm && <Modal title="Clear habit record" dismiss={() => setConfirm(false)}>
      <p>Delete only the record for {name} on {date}?</p>
      <div className="habit-preview-actions"><button ref={cancelConfirm} type="button" onClick={() => setConfirm(false)}>Cancel</button>
        <button type="button" onClick={() => { setConfirm(false); write(true); }}>Clear record</button></div>
    </Modal>;

  return <article className={`habit-preview-card${compact ? " habit-roster-row" : ""}`} aria-label={name}>
    {compact ? <>
      <button className="habit-roster-open" type="button" aria-haspopup="dialog" onClick={() => setSheetOpen(true)}>
        <span className="habit-roster-name"><span className="habit-preview-color" style={{ backgroundColor: habit.color }} />{name}</span>
        <span className="habit-roster-result">{result(log, date)}{numeric && log ? ` (${log.value}${habit.unit ? ` ${habit.unit}` : ""})` : ""}
          {isDirty(date, input) ? " · Unsaved" : dirty ? " · Other unsaved dates" : ""}</span>
        <span className="habit-roster-context"><time dateTime={date}>{date}</time> · {habit.frequency}
          {numeric && ` · Target ${habit.target_value} ${habit.unit ?? ""}`}</span>
        <span className="habit-roster-action">Log / correct <span aria-hidden="true">›</span></span>
      </button>
      {sheetOpen && <Modal title={`Log ${name}`} dismiss={() => {
        if (!pending) cancelEntry();
        else setSheetOpen(false);
      }}>
        <div className="habit-phone-sheet">
          <button className="habit-sheet-close" type="button" onClick={() => setSheetOpen(false)}>Close</button>
          {controls}
          {confirmation}
        </div>
      </Modal>}
    </> : <>{controls}{confirmation}</>}
  </article>;
}
