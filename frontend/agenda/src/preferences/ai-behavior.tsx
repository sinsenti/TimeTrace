import { useEffect, useState } from "react";
import { aiSettingsChanged } from "../assistant/review-events";
import { aiData, type AI } from "../assistant/api";
import { usePlanDepartureGuard } from "../plan-shared";
import { client } from "../reads";
import { useRead } from "../use-read";

const readBehavior = (_: string, signal: AbortSignal) => aiData(client.GET("/api/ai/settings", { signal, cache: "no-store" }));
const numbers = [["scheduling_window_days", "Scheduling window (days)", 1, 90],
  ["batch_undo_retention_days", "Undo retention (days)", 1, 3650],
  ["minimum_break_minutes", "Minimum break (minutes)", 0, 1440],
  ["maximum_daily_minutes", "Maximum daily minutes (blank for unlimited)", 1, 1440]] as const;
const flags = [["redact_before_send", "Redact personal information before sending"],
  ["preview_on_calendar", "Show proposal previews on Calendar"],
  ["quickadd_fallback_enabled", "Allow fallback for legacy Quick Add"]] as const;
const domains = [["tasks", "Tasks"], ["sessions", "Sessions"], ["habits", "Habits"], ["reviews", "Reviews"],
  ["ratings", "Ratings"], ["timer", "Timer context"]] as const;
const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
type Settings = AI["AISettingsResponse"];
type Changes = AI["AISettingsUpdateRequest"];

export function AIBehavior() {
  const { read, retry } = useRead(readBehavior, "settings");
  return <section className="preferences-browser" aria-labelledby="ai-behavior-heading">
    <h2 id="ai-behavior-heading">AI behavior</h2>
    {read.status === "ready" ? <BehaviorForm initial={read.data} /> : read.status === "failed" ?
      <p role="alert">Could not load AI settings. <button onClick={retry}>Retry</button></p> : <p role="status">Loading AI settings…</p>}
  </section>;
}

function BehaviorForm({ initial }: { initial: Settings }) {
  const [base, setBase] = useState(initial);
  const [changes, setChanges] = useState<Changes>({});
  const [tags, setTags] = useState(initial.preferred_tags.join(", "));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [needsRead, setNeedsRead] = useState(false);
  const current = { ...base, ...changes };
  const dirty = Object.keys(changes).length > 0 || tags !== base.preferred_tags.join(", ");
  usePlanDepartureGuard(dirty || busy);
  useEffect(() => {
    if (dirty || busy) return; // A deliberate save checks edited fields against the latest settings.
    const controller = new AbortController();
    const refresh = () => { void readBehavior("settings", controller.signal).then(latest => {
      if (!controller.signal.aborted) { setBase(latest); setTags(latest.preferred_tags.join(", ")); }
    }, () => { if (!controller.signal.aborted) setMessage("Assistant settings changed. Reload to see the saved instructions."); }); };
    window.addEventListener(aiSettingsChanged, refresh);
    return () => { controller.abort(); window.removeEventListener(aiSettingsChanged, refresh); };
  }, [dirty, busy]);

  function change<K extends keyof Changes>(key: K, value: Changes[K]) {
    setChanges(previous => {
      const next = { ...previous };
      if (JSON.stringify(value) === JSON.stringify(base[key])) delete next[key];
      else next[key] = value;
      return next;
    });
  }
  async function save() {
    if (!dirty || busy || needsRead) return;
    const body = { ...changes, ...(tags !== base.preferred_tags.join(", ") && { preferred_tags: tags.split(",").map(tag => tag.trim()).filter(Boolean) }) };
    setBusy(true); setMessage("");
    let sent = false;
    try {
      const latest = await readBehavior("settings", new AbortController().signal);
      if ((Object.keys(body) as (keyof Changes)[]).some(key => JSON.stringify(base[key]) !== JSON.stringify(latest[key]))) {
        setNeedsRead(true); setMessage("A setting you edited changed elsewhere. Reload the saved settings before saving again."); return;
      }
      sent = true;
      const saved = await aiData(client.PUT("/api/ai/settings", { body }));
      setBase(saved); setChanges({}); setTags(saved.preferred_tags.join(", ")); setMessage("AI settings saved.");
    } catch (error) {
      if (sent && !(error instanceof Error && "status" in error && typeof error.status === "number" && [400, 422].includes(error.status))) {
        setNeedsRead(true); setMessage("Save was not confirmed. Reload saved settings before making another change.");
      } else setMessage(sent ? "Settings were rejected. Check scheduling hours and limits." : "Could not check the saved settings. Try again.");
    } finally { setBusy(false); }
  }
  async function reload() {
    setBusy(true);
    try {
      const latest = await readBehavior("settings", new AbortController().signal);
      setBase(latest); setChanges({}); setTags(latest.preferred_tags.join(", ")); setNeedsRead(false); setMessage("Reloaded saved AI settings.");
    } catch { setMessage("Could not load saved AI settings. Try again."); }
    finally { setBusy(false); }
  }

  return <form onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={busy} className="preferences-checks">
      <legend>Behavior</legend>
      {flags.map(([key, label]) => <label key={key} className="preferences-check"><input type="checkbox" checked={Boolean(current[key])}
        onChange={event => change(key, event.currentTarget.checked)} />{label}</label>)}
    </fieldset>
    <fieldset disabled={busy} className="preferences-checks">
      <legend>Data the Assistant may read</legend>
      <p className="muted">Grant access only to the data you want the Assistant to use.</p>
      {domains.map(([key, label]) => <label key={key} className="preferences-check"><input type="checkbox" checked={Boolean(current.data_scope?.[key])}
        onChange={event => change("data_scope", { ...current.data_scope, [key]: event.currentTarget.checked })} />{label}</label>)}
    </fieldset>
    <fieldset disabled={busy}>
      <legend>Scheduling</legend>
      <div className="preferences-grid">
        {numbers.map(([key, label, min, max]) => <label key={key}>{label}<input type="number" min={min} max={max} required={key !== "maximum_daily_minutes"}
          value={current[key] ?? ""} onChange={event => change(key, event.currentTarget.value === "" ? null : event.currentTarget.valueAsNumber)} /></label>)}
        <label>Start of scheduling day<input required type="time" value={current.scheduling_day_start ?? ""} onChange={event => change("scheduling_day_start", event.currentTarget.value)} /></label>
        <label>End of scheduling day<input required type="time" value={current.scheduling_day_end ?? ""} onChange={event => change("scheduling_day_end", event.currentTarget.value)} /></label>
        <label>Preferred tags (comma separated)<input value={tags} onChange={event => setTags(event.currentTarget.value)} /></label>
      </div>
      <p>Allowed days (none selected means every day)</p>
      <div className="preferences-actions">{days.map(day => <label key={day} className="preferences-check"><input type="checkbox" checked={Boolean(current.scheduling_days?.includes(day))}
        onChange={event => change("scheduling_days", days.filter(item => item === day ? event.currentTarget.checked : current.scheduling_days?.includes(item)))} />{day}</label>)}</div>
    </fieldset>
    <fieldset disabled={busy} className="preferences-grid">
      <legend>Custom instructions</legend>
      <label>Instructions for the Assistant<textarea rows={5} maxLength={4000} value={current.custom_instructions ?? ""}
        onChange={event => change("custom_instructions", event.currentTarget.value)} /></label>
    </fieldset>
    <div className="preferences-actions">
      <button type="button" disabled={busy || !dirty} onClick={() => { setChanges({}); setTags(base.preferred_tags.join(", ")); setMessage(""); }}>Cancel changes</button>
      <button disabled={busy || !dirty || needsRead}>Save behavior settings</button>
      {needsRead && <button type="button" disabled={busy} onClick={() => void reload()}>Discard edits and reload saved settings</button>}
    </div>
    <p role="status">{message}</p>
  </form>;
}
