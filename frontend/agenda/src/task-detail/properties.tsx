import { useLayoutEffect, useState, type FormEvent } from "react";
import { useActivityPins } from "../activity-pins";
import { hostedTaskWorkspace } from "../hosted-workspace";
import { usePlanDepartureGuard } from "../plan-shared";
import { displayTaskDue, parseTaskDue } from "../task-due";
import type { Status, Task, TaskUpdate } from "./data";

const presets = ["daily", "weekdays", "weekly", "monthly"];
const fields = (task: Task) => ({
  title: task.title, tags: task.tags, description: task.description ?? "", status: task.status,
  category: task.category, priority: task.priority, estimated_minutes: task.estimated_minutes?.toString() ?? "",
  assigned_date: task.assigned_date ?? "", due_date: displayTaskDue(task.due_date), attachments: task.attachments ?? "",
  is_recurring: task.is_recurring, recurrence_rule: task.recurrence_rule ?? (task.recurrence_rrule ? "custom" : "daily"),
  color: task.color, requires_session_review: task.requires_session_review, parent_id: task.parent_id ?? "",
});
type Fields = ReturnType<typeof fields>;
const keys = (value: Fields) => Object.keys(value) as (keyof Fields)[];
const fieldLabels: Record<keyof Fields, string> = {
  title: "Task title", tags: "Tags", description: "Description", status: "Status", category: "Category",
  priority: "Priority", estimated_minutes: "Estimate (minutes)", assigned_date: "Target day", due_date: "Due day",
  attachments: "Attachments / links", is_recurring: "Recurring task", recurrence_rule: "Recurrence frequency",
  color: "Task color", requires_session_review: "Require session review", parent_id: "Parent task",
};

function parseDate(value: string) {
  value = value.trim();
  if (!value) return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::\d{2})?)?$/.exec(value);
  if (!match) {
    const date = new Date(value);
    if (Number.isFinite(date.getTime())) return value;
    throw Error("Use YYYY-MM-DD or YYYY-MM-DD HH:MM for task dates.");
  }
  if (!Number.isFinite(Date.parse(`${match[1]}T12:00Z`)) ||
    new Date(`${match[1]}T12:00Z`).toISOString().slice(0, 10) !== match[1]) {
    throw Error("Use YYYY-MM-DD or YYYY-MM-DD HH:MM for task dates.");
  }
  const [, day, time] = match;
  return time ? `${day} ${time}` : day;
}

export function parseDuration(value: string) {
  const clean = value.trim().toLowerCase();
  if (["", "-", "none", "null"].includes(clean)) return null;
  const match = /^(-?\d+(?:\.\d+)?)\s*(d|days?|h|hrs?|hours?|m|mins?|minutes?)?$/.exec(clean);
  if (!match) throw Error("Use minutes, hours or days for the estimate, or leave it blank.");
  const unit = match[2]?.[0];
  const minutes = Math.round(Number(match[1]) * (unit === "h" ? 60 : unit === "d" ? 1440 : 1));
  if (!Number.isSafeInteger(minutes)) throw Error("Estimate is outside the supported range.");
  return minutes;
}

function payload(draft: Fields, baseline: Fields): TaskUpdate {
  const changed = <K extends keyof Fields>(key: K) => draft[key] !== baseline[key];
  const body: TaskUpdate = {};
  for (const key of ["description", "tags", "status", "category", "priority", "attachments", "color",
    "requires_session_review", "is_recurring"] as const) {
    if (changed(key)) Object.assign(body, { [key]: draft[key] });
  }
  if (changed("title")) body.title = draft.title.trim();
  if (changed("parent_id")) body.parent_id = draft.parent_id || null;
  if (!draft.title.trim()) throw Error("Task title is required.");
  if (changed("estimated_minutes")) body.estimated_minutes = parseDuration(draft.estimated_minutes);
  if (changed("assigned_date")) body.assigned_date = parseDate(draft.assigned_date);
  if (changed("due_date")) body.due_date = parseTaskDue(draft.due_date);
  if (draft.is_recurring && presets.includes(draft.recurrence_rule) &&
    (changed("recurrence_rule") || changed("is_recurring"))) body.recurrence_rule = draft.recurrence_rule;
  return body;
}

function reconcile(draft: Fields, prior: Fields, next: Fields) {
  return Object.fromEntries(keys(next).map(key => [key, draft[key] === prior[key] ? next[key] : draft[key]])) as Fields;
}

function DateField({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0] ?? "";
  return <div className="td-date-fields">
    <label>{label}<input value={value} placeholder="YYYY-MM-DD or YYYY-MM-DD HH:MM" onChange={e => change(e.target.value)} /></label>
    <label>Pick {label.toLowerCase()}<input type="date" min="0001-01-01" value={day} onChange={e => change(e.target.value)} /></label>
  </div>;
}

export function Properties({ task, statuses, parentChoices, blocked, checking, submit, onDirty }: {
  task: Task; statuses: Status[]; parentChoices?: readonly Pick<Task, "id" | "title">[]; blocked: boolean;
  checking: boolean; onDirty?: (dirty: boolean) => void;
  submit: (body: TaskUpdate, launcher: HTMLButtonElement | null) => Promise<Task | undefined>;
}) {
  const [{ baseline, draft, conflicts }, setFields] = useState(() => {
    const baseline = fields(task);
    return { baseline, draft: baseline, conflicts: [] as (keyof Fields)[] };
  });
  const [error, setError] = useState("");
  const [scopeConfirmation, setScopeConfirmation] = useState("");
  const scope = hostedTaskWorkspace && task.recurrence_rrule &&
    (draft.is_recurring !== baseline.is_recurring || (draft.is_recurring && draft.recurrence_rule !== baseline.recurrence_rule))
    ? JSON.stringify([task.workspaceRevision, draft.is_recurring, draft.recurrence_rule]) : "";
  const needsScope = Boolean(scope && scope !== scopeConfirmation);
  const pins = useActivityPins();
  const pinned = pins.ids.includes(task.id);
  const dirty = keys(draft).some(key => draft[key] !== baseline[key]);
  const review = (checking ? keys(draft) : conflicts).filter(key => draft[key] !== baseline[key]);
  usePlanDepartureGuard(dirty);
  useLayoutEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  useLayoutEffect(() => {
    const next = fields(task);
    setFields(previous => ({
      baseline: next,
      draft: reconcile(previous.draft, previous.baseline, next),
      // A newer revision never silently authorizes overwriting overlapping edits.
      conflicts: hostedTaskWorkspace ? keys(next).filter(key => previous.conflicts.includes(key) ||
        (previous.draft[key] !== previous.baseline[key] && previous.baseline[key] !== next[key] && previous.draft[key] !== next[key])) : [],
    }));
  }, [task]);

  function change<K extends keyof Fields>(key: K, value: Fields[K]) {
    if (key === "is_recurring" || key === "recurrence_rule") setScopeConfirmation("");
    setFields(previous => ({ ...previous, draft: { ...previous.draft, [key]: value } }));
  }
  function text(key: "title" | "tags" | "estimated_minutes" | "attachments" | "color", label: string) {
    return <label>{label}<input value={draft[key]} onChange={e => change(key, e.target.value)} /></label>;
  }
  function select(key: "status" | "category" | "priority" | "recurrence_rule", label: string, options: string[]) {
    return <label>{label}<select value={draft[key]} onChange={e => change(key, e.target.value)}>
      {[...new Set([...options, draft[key]])].map(value => <option key={value} value={value}>
        {key === "recurrence_rule" && value === "custom" ? "Custom rule (keep as saved)" : value}
      </option>)}
    </select></label>;
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || !dirty || review.length || needsScope) return;
    const launcher = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    setError("");
    let body: TaskUpdate;
    try { body = payload(draft, baseline); }
    catch (failure) { setError((failure as Error).message); return; }
    const saved = await submit(body, launcher);
    if (!saved) return;
    const next = fields(saved);
    setFields(previous => ({ baseline: next, draft: reconcile(previous.draft, draft, next), conflicts: [] }));
  }

  return <section className="panel td-panel td-properties" aria-labelledby="task-properties">
    <h2 id="task-properties" tabIndex={-1}>Edit task properties</h2>
    <form onSubmit={save} onKeyDown={event => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.repeat && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.currentTarget.requestSubmit();
      }
    }}>
      <div className="td-fields">
        {text("title", "Task title (quick syntax supported)")}
        {text("tags", "Tags")}
        {parentChoices && <label>Parent task<select value={draft.parent_id} onChange={e => change("parent_id", e.target.value)}>
          <option value="">No parent</option>
          {draft.parent_id && !parentChoices.some(row => row.id === draft.parent_id) && <option value={draft.parent_id}>Unavailable task · {draft.parent_id.slice(-8)}</option>}
          {parentChoices.filter(row => row.id !== task.id).map(row => <option key={row.id} value={row.id}>{row.title} · {row.id.slice(-8)}</option>)}
        </select></label>}
        <label className="td-wide">Description<textarea rows={3} value={draft.description} onChange={e => change("description", e.target.value)} /></label>
        <div className="td-wide td-core-fields">
          {select("status", "Status", statuses.length ? statuses.map(item => item.name) : ["To Do", "Ongoing", "Scheduled", "Done", "Backlog"])}
          {select("category", "Category", ["work", "family", "personal", "study"])}
          {select("priority", "Priority", ["-", "low", "medium", "high"])}
          {text("estimated_minutes", "Estimate (minutes, 2h, 1d or blank)")}
        </div>
        <DateField label="Target day" value={draft.assigned_date} change={v => change("assigned_date", v)} />
        <DateField label="Due day (local time)" value={draft.due_date} change={v => change("due_date", v)} />
        {text("attachments", "Attachments / links")}
        {text("color", "Task color (auto or custom)")}
        <div className="td-date-fields">
          <label>Pick task color<input type="color" value={/^#[0-9a-f]{6}$/i.test(draft.color) ? draft.color : "#7c3aed"}
            onChange={e => change("color", e.target.value)} /></label>
          <button type="button" disabled={draft.color === "auto"} onClick={() => change("color", "auto")}>Use automatic color</button>
        </div>
        {!hostedTaskWorkspace && <label className="td-check"><input type="checkbox" checked={draft.requires_session_review} onChange={e => change("requires_session_review", e.target.checked)} />Require session review</label>}
        <label className="td-check"><input type="checkbox" checked={draft.is_recurring} onChange={e => change("is_recurring", e.target.checked)} />Recurring task</label>
        {draft.is_recurring && select("recurrence_rule", "Recurrence frequency", [...presets, ...(baseline.recurrence_rule === "custom" ? ["custom"] : [])])}
      </div>
      {task.is_recurring && <p className="td-note">Saved rule: {task.recurrence_rrule ?? "None"} · {task.recurrence_timezone ?? "No timezone"}{task.recurrence_duration_minutes != null && ` · ${task.recurrence_duration_minutes} min per occurrence`}</p>}
      {scope && <>
        <p>Only future projections change. Moved and skipped anchors, original plans, explicit work links and recorded history are kept.</p>
        <label className="td-check"><input type="checkbox" checked={!needsScope}
          onChange={event => setScopeConfirmation(event.target.checked ? scope : "")} />Apply to future projections only</label>
      </>}
      {review.length > 0 && <div role="status" className="td-note">
        <p>{checking ? "Current saved values for your remaining draft edits:" : "These saved fields changed while you were editing. Compare them with your draft before saving."}</p>
        <ul>{review.map(key => <li key={key}>{fieldLabels[key]}: <strong>{key === "parent_id" && baseline.parent_id
          ? parentChoices?.find(row => row.id === baseline.parent_id)?.title ?? baseline.parent_id
          : String(baseline[key] === "" ? "(empty)" : baseline[key])}</strong></li>)}</ul>
        {!checking && <button type="button" disabled={blocked} onClick={() => setFields(previous => ({ ...previous, conflicts: [] }))}>Keep my edits</button>}
      </div>}
      <div className="td-actions td-property-actions">
        <button type="submit" className="td-primary" disabled={blocked || !dirty || Boolean(review.length) || needsScope}>Save task changes</button>
        <button type="button" disabled={blocked || !dirty} onClick={() => { setFields({ baseline, draft: baseline, conflicts: [] }); setScopeConfirmation(""); setError(""); }}>Cancel property edits</button>
        <button type="button" disabled={!pins.readable} onClick={() => pins.change(task.id, !pinned)}>{pinned ? "Unpin task" : "Pin task"}</button>
      </div>
      {pins.failure && <p role="alert">Could not change this browser’s task pins.</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  </section>;
}
