import { useCallback, useEffect, useRef, useState } from "react";
import { localDay } from "../local-day";
import { PreviewNavigation } from "../preview-navigation";
import { previewLinks, previewRoutes } from "../preview-routes";
import { HabitCard } from "./card";
import type { Habit } from "./data";
import { DefinitionEditor } from "./definition";
import { HabitsInspector } from "./inspector";
import { useHabits } from "./use-habits";
import "./habits.css";

const sections = { cards: "Habit cards", reminders: "Reminders", charts: "Charts & Inspector" } as const;

export default function HabitsPage() {
  const data = useHabits();
  const { habits, reading, error } = data;
  const [view, setView] = useState<keyof typeof sections>("cards");
  const [day, setDay] = useState(localDay);
  const [editor, setEditor] = useState<{ habit?: Habit }>();
  const [notice, setNotice] = useState("");
  const [dirtyOwners, setDirtyOwners] = useState<Set<string>>(() => new Set());
  const newButton = useRef<HTMLButtonElement>(null);
  const markDirty = useCallback((owner: string, dirty: boolean) => {
    setDirtyOwners(previous => {
      if (previous.has(owner) === dirty) return previous;
      const next = new Set(previous);
      if (dirty) next.add(owner);
      else next.delete(owner);
      return next;
    });
  }, []);

  const guardDeparture = data.pending || dirtyOwners.size > 0;
  useEffect(() => {
    if (!guardDeparture) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [guardDeparture]);

  function closeEditor(deleted?: boolean) {
    setEditor(undefined);
    if (deleted) requestAnimationFrame(() => {
      if (document.activeElement === document.body) newButton.current?.focus();
    });
  }

  return <>
    <PreviewNavigation page="habits" fallback={previewRoutes.habits.current} links={previewLinks("habits", day)} />
    <main className="habits-preview">
      <div className="habit-preview-toolbar">
        <div role="group" aria-label="Habit views" className="habit-preview-actions">
          {(Object.keys(sections) as (keyof typeof sections)[]).map(key => <button type="button" key={key} aria-pressed={view === key}
            onClick={() => setView(key)}>{sections[key]}</button>)}
        </div>
        <button className="habit-create" type="button" ref={newButton} onClick={() => { setNotice(""); setEditor({}); }}>
          <span aria-hidden="true">+ </span>New Habit
        </button>
      </div>
      <div className="habit-load-row">
        <p role="status">{reading ? (habits ? "Refreshing habits…" : "Loading habits…")
          : error ? (habits ? "Could not refresh habits. Saved writes are not replayed; drafts are retained." : "Could not load habits.")
            : "Recent 365 days loaded."}</p>
        {error && <button type="button" onClick={() => void data.refresh()}>Retry refresh</button>}
        <details><summary>History coverage</summary><p>The habit list includes recent 365-day history. An absent older date is unknown; the card will warn before editing it. Charts keep their existing data windows.</p></details>
      </div>
      {notice && <p role="status">{notice}</p>}
      {habits && <>
        <section hidden={view !== "cards"} aria-label="Habit cards">
          <h2>Habits</h2>
          <p>Choose a day on each card. Edits are not saved until Save; Cancel discards only that day's edits.</p>
          {habits.length === 0 ? <p>No habits yet. Choose New Habit to start.</p> : <div className="habit-preview-grid">
            {habits.map(habit => <HabitCard key={habit.id} habit={habit} data={data} edit={() => setEditor({ habit })}
              dayContext={setDay} markDirty={markDirty} />)}
          </div>}
        </section>
        {view === "reminders" && <section aria-label="Reminders and schedule">
          <h2>Habit Reminders &amp; Schedule</h2>
          <p>Stored reminder settings</p>
          {habits.length === 0 ? <p>No habit reminders active.</p> : <div className="habit-preview-grid">
            {habits.map(habit => <article className="habit-preview-card" aria-label={`${habit.name} reminder`} key={habit.id}>
              <header className="habit-preview-row"><h3><span className="habit-preview-color" style={{ backgroundColor: habit.color }} />{habit.name}</h3>
                <button type="button" onClick={() => setEditor({ habit })}>Edit</button></header>
              <p>{habit.frequency} · Time: {habit.reminder_time || "09:00 AM"}</p>
            </article>)}
          </div>}
        </section>}
        <HabitsInspector habits={habits} revision={data.revision} visible={view === "charts"} edit={habit => setEditor({ habit })} />
      </>}
      {editor && <DefinitionEditor habit={editor.habit} data={data} close={closeEditor} markDirty={markDirty} notify={setNotice} />}
    </main>
  </>;
}
