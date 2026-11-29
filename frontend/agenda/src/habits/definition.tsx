import { useEffect, useRef, useState } from "react";
import { deleteDefinition, saveDefinition, type Definition, type DefinitionInput } from "./data";
import { Modal } from "./modal";
import type { HabitsData } from "./use-habits";

const frequencies = ["Every day", "Mon Wed Fri", "Weekdays", "Weekends"];
const defaultColor = "#10b981";
const displayColor = (color: string) => /^#[\da-f]{6}$/i.test(color) ? color.toLowerCase() : "#000000";

function fields(habit?: Definition) {
  return {
    name: habit?.name ?? "", habit_type: habit?.habit_type ?? "boolean", target: String(habit?.target_value ?? 1),
    unit: habit?.unit ?? "", frequency: habit?.frequency ?? frequencies[0], reminder_time: habit ? habit.reminder_time ?? "" : "09:00",
    color: habit ? displayColor(habit.color || defaultColor) : defaultColor,
  };
}

export function DefinitionEditor({ habit, data, close, markDirty, notify }: {
  habit?: Definition; data: HabitsData; close: (deleted?: boolean) => void;
  markDirty: (owner: string, dirty: boolean) => void; notify: (message: string) => void;
}) {
  const [saved, setSaved] = useState(habit);
  const [baseline, setBaseline] = useState(() => fields(habit));
  const [draft, setDraft] = useState(baseline);
  const live = useRef(draft);
  const [confirm, setConfirm] = useState(false);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const name = useRef<HTMLInputElement>(null);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const dirty = JSON.stringify(baseline) !== JSON.stringify(draft);
  const scheduleOptions = frequencies.includes(baseline.frequency) ? frequencies : [...frequencies, baseline.frequency];
  useEffect(() => { name.current?.focus(); }, []);
  useEffect(() => { if (confirm) cancelDelete.current?.focus(); }, [confirm]);
  useEffect(() => {
    markDirty("definition", dirty);
    return () => markDirty("definition", false);
  }, [markDirty, dirty]);

  function change(key: keyof typeof draft, value: string) {
    live.current = { ...live.current, [key]: value };
    setDraft(live.current);
    if (!working) setMessage("");
  }
  function save() {
    if (data.pending || confirm) return;
    const submitted = live.current;
    const { target, ...definition } = submitted;
    const value = Number(target);
    if (!submitted.name || !Number.isFinite(value)) {
      setMessage("Enter a name and a finite target.");
      return;
    }
    const body: DefinitionInput = {
      ...definition, target_value: value,
      // Native text/color fields cannot display null or every imported color. An
      // unrelated edit must not normalize metadata the owner did not change.
      reminder_time: saved && submitted.reminder_time === baseline.reminder_time ? saved.reminder_time : submitted.reminder_time,
      color: saved && submitted.color === baseline.color ? saved.color : submitted.color,
    };
    void data.mutate(async () => {
      setWorking(true);
      setMessage("Saving…");
      try {
        const row = await saveDefinition(saved?.id, body);
        data.definitionReceipt(row);
        notify(`Saved habit: ${row.name}.`);
        if (JSON.stringify(live.current) === JSON.stringify(submitted)) close();
        else {
          setSaved(row);
          setBaseline(submitted);
          setMessage("Saved submitted fields. New edits are still unsaved.");
        }
      } catch {
        setMessage("Save was not acknowledged. Draft retained; check before retrying.");
      } finally { setWorking(false); }
    });
  }
  function erase() {
    if (!saved || data.pending) return;
    void data.mutate(async () => {
      setWorking(true);
      setMessage("Deleting…");
      try {
        await deleteDefinition(saved.id);
        data.deleteReceipt(saved.id);
        notify(`Deleted habit: ${saved.name}.`);
        close(true);
      } catch {
        setConfirm(false);
        setMessage("Delete was not acknowledged. Check before retrying.");
      } finally { setWorking(false); }
    });
  }
  function cancel() {
    if (working) return;
    if (!confirm) close();
    else {
      setConfirm(false);
      requestAnimationFrame(() => deleteButton.current?.focus());
    }
  }

  return <Modal title={confirm ? "Delete Habit" : saved ? "Edit Habit" : "Create Habit"} dismiss={cancel}>
    <p role="status">{message}</p>
    {confirm ? <><p>Delete {saved?.name} and all its history?</p><div className="habit-preview-actions">
      <button type="button" ref={cancelDelete} onClick={cancel} disabled={working}>Cancel</button>
      <button type="button" onClick={erase} disabled={data.pending}>Delete habit and history</button>
    </div></> : <form noValidate onSubmit={event => { event.preventDefault(); save(); }} onKeyDown={event => {
      if (event.key !== "Enter") return;
      if (event.ctrlKey) { event.preventDefault(); save(); }
      else if (event.target instanceof HTMLInputElement) event.preventDefault(); // No implicit save while editing.
    }}>
      <label>Habit Name<input ref={name} value={draft.name} onChange={event => change("name", event.currentTarget.value)} required /></label>
      <div className="habit-preview-fields">
        <label>Type<select value={draft.habit_type} onChange={event => change("habit_type", event.currentTarget.value)}>
          <option value="boolean">Done / Fail (Checkmark)</option><option value="numeric">Numeric Count</option>
          {!["boolean", "numeric"].includes(draft.habit_type) && <option value={draft.habit_type}>{draft.habit_type}</option>}
        </select></label>
        <label>Color<input type="color" value={draft.color} onChange={event => change("color", event.currentTarget.value)} /></label>
        {draft.habit_type === "numeric" && <>
          <label>Daily Target<input type="number" step="any" value={draft.target} onChange={event => change("target", event.currentTarget.value)} /></label>
          <label>Unit<input value={draft.unit} onChange={event => change("unit", event.currentTarget.value)} /></label>
        </>}
        <label>Schedule Frequency<select value={draft.frequency} onChange={event => change("frequency", event.currentTarget.value)}>
          {scheduleOptions.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Reminder Time<input value={draft.reminder_time} onChange={event => change("reminder_time", event.currentTarget.value)} /></label>
      </div>
      <div className="habit-preview-actions habit-definition-actions">
        {saved && <button className="habit-definition-delete" type="button" ref={deleteButton} disabled={data.pending} onClick={() => { setMessage(""); setConfirm(true); }}>Delete</button>}
        <button type="button" onClick={cancel} disabled={working}>Cancel</button>
        <button className="habit-create" type="submit" aria-disabled={data.pending}>Save Habit</button>
      </div>
    </form>}
  </Modal>;
}
