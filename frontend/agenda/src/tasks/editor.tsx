import { useRef, useState, type FormEvent } from "react";
import { useRead } from "../use-read";
import { usePlanDepartureGuard } from "../plan-shared";
import { createTask, deleteTask, obtainTask, uncertain, updateTask, writeError,
  type NewTask, type Policy, type TaskFields } from "./api";
import { named, Options, SaveShortcut, TaskDialog } from "./dialog";
import { categories, duration, priorities, type Status } from "./model";

const presets = ["daily", "weekdays", "weekly", "monthly"];
const defaultFields = {
  title: "", description: "", tags: "", status: "To Do", priority: "-", category: "work", estimate: "15m",
  assigned: "", due: "", attachments: "", recurring: false, preset: "daily", review: true, color: "auto",
};

function dueDisplay(value?: string | null) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}[T ](?:23:59|00:00)/.test(value)) return value.slice(0, 10);
  const date = new Date(value);
  if (!Number.isFinite(+date)) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function initialFields(task?: TaskFields): typeof defaultFields {
  if (!task) return defaultFields;
  const preset = task.recurrence_rule;
  const editablePreset = preset && presets.includes(preset);
  return { title: task.title, description: task.description ?? "", tags: task.tags ?? "", status: task.status ?? "",
    priority: task.priority ?? "-", category: task.category ?? "", estimate: duration(task.estimated_minutes),
    assigned: task.assigned_date ?? "", due: dueDisplay(task.due_date), attachments: task.attachments ?? "",
    recurring: task.is_recurring, preset: task.is_recurring ? editablePreset ? preset! : "custom" : "daily",
    review: task.requires_session_review, color: task.color ?? "auto" };
}

function parseEstimate(text: string) {
  const value = text.trim().toLowerCase();
  if (["", "-", "none", "null"].includes(value)) return null;
  const match = value.match(/^(-?\d+(?:\.\d+)?)\s*(d|days?|h|hrs?|hours?|m|mins?|minutes?)?$/);
  if (!match) throw new Error("Enter an estimate such as 45m, 2h, 1d, or -.");
  return Math.round(Number(match[1]) * (match[2]?.startsWith("d") ? 1440 : match[2]?.startsWith("h") ? 60 : 1));
}

function dates(text: string, due = false) {
  const value = text.trim();
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return due ? `${value}T23:59:00` : value;
  const minute = value.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2})?$/);
  if (minute && Number.isFinite(+new Date(`${minute[1]}T${minute[2]}:00`))) {
    return due ? `${minute[1]}T${minute[2]}:00` : `${minute[1]} ${minute[2]}`;
  }
  const date = new Date(value);
  if (!Number.isFinite(+date)) throw new Error("Enter a valid date (YYYY-MM-DD or YYYY-MM-DD HH:MM).");
  return due ? date.toISOString() : value;
}

type CreatedTask = { id: string; title: string };
type Finish = (notice?: string, policy?: Policy | null, created?: CreatedTask) => void;

export function TaskEditor({ id, statuses, finish, forAttachment }: {
  id?: string; statuses: Status[]; finish: Finish; forAttachment?: boolean;
}) {
  if (!id) return <TaskForm statuses={statuses} finish={finish} forAttachment={forAttachment} />;
  return <ExistingTaskEditor id={id} statuses={statuses} finish={finish} />;
}

function ExistingTaskEditor({ id, statuses, finish }: { id: string; statuses: Status[]; finish: Finish }) {
  const { read, retry } = useRead(obtainTask, id);
  if (read.status === "ready") return <TaskForm task={read.data} statuses={statuses} finish={finish} />;
  return <TaskDialog title="Edit task" onClose={() => finish()}>
    <p role="status">{read.status === "failed" ? "Could not load the saved task." : "Loading task…"}</p>
    {read.status === "failed" && <button onClick={retry}>Retry task read</button>}
    <button onClick={() => finish()}>Cancel</button>
  </TaskDialog>;
}

function TaskForm({ task, statuses, finish, forAttachment }: {
  task?: TaskFields; statuses: Status[]; finish: Finish; forAttachment?: boolean;
}) {
  const [initial] = useState(() => initialFields(task));
  const [fields, setFields] = useState(initial);
  const [child, setChild] = useState("");
  const [queue, setQueue] = useState<{ title: string; id?: string }[]>([]);
  const [savedParent, setSavedParent] = useState<CreatedTask & { tags: string; category: string; policy?: Policy | null }>();
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const unsavedChild = Boolean(child.trim() || queue.some(row => !row.id));
  const unsavedTask = !savedParent && (Object.keys(initial) as (keyof typeof fields)[]).some(key => fields[key] !== initial[key]);
  usePlanDepartureGuard(Boolean(forAttachment && (busy || unsavedTask || unsavedChild)));

  const change = <K extends keyof typeof fields>(key: K, value: (typeof fields)[K]) => setFields(prev => ({ ...prev, [key]: value }));
  const input = (key: "title" | "tags" | "estimate" | "assigned" | "due" | "attachments", label: string) =>
    <label>{label}<input value={fields[key]} required={key === "title"} data-task-initial={key === "title" ? "" : undefined}
      onChange={event => change(key, event.target.value)} /></label>;
  const choices = (key: "status" | "category" | "priority" | "preset", label: string, values: string[]) =>
    <label>{label}<select value={fields[key]} onChange={event => change(key, event.target.value)}>
      <Options values={named(values)} current={fields[key]} />
    </select></label>;
  function addChild() {
    if (!child.trim()) return;
    setQueue(rows => [...rows, { title: child.trim() }]);
    setChild("");
  }
  async function close() {
    if (lock.current) return;
    if (deleting && !blocked) { setDeleting(false); return; }
    if (forAttachment && savedParent && unsavedChild) {
      const discard = await window.appDialogs?.confirm({ title: "Discard unsaved subtasks?",
        message: "The parent and any saved subtasks will remain saved.", confirmLabel: "Discard changes", cancelLabel: "Cancel", danger: true });
      if (!discard || lock.current) return;
    }
    finish(savedParent ? "Task saved. Unsaved subtasks were not sent again." : blocked ? "Check saved tasks before trying again." : undefined,
      savedParent?.policy, !task ? savedParent : undefined);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (lock.current || blocked || deleting) return;
    if (!fields.title.trim()) { setError("Task title is required."); return; }
    const body: Partial<NewTask> = {};
    const title = fields.title.trim();
    if (!savedParent) {
      try {
        const changed = (key: keyof typeof fields) => !task || fields[key] !== initial[key];
        for (const key of ["description", "tags", "status", "priority", "category", "attachments", "color"] as const) {
          if (changed(key)) body[key] = fields[key];
        }
        if (changed("estimate")) body.estimated_minutes = parseEstimate(fields.estimate);
        if (changed("assigned")) body.assigned_date = dates(fields.assigned);
        if (changed("due")) body.due_date = dates(fields.due, true);
        if (changed("recurring")) body.is_recurring = fields.recurring;
        if (fields.recurring && fields.preset !== "custom" && (changed("recurring") || changed("preset"))) body.recurrence_rule = fields.preset;
        if (changed("review")) body.requires_session_review = fields.review;
      } catch (e) { setError((e as Error).message); return; }
    }
    lock.current = true; setBusy(true); setError("");
    const children = child.trim() ? [...queue, { title: child.trim() }] : [...queue];
    setChild(""); setQueue(children);
    let parent = savedParent;
    try {
      if (!parent) {
        const updated = task ? await updateTask(task.id, { ...body, ...(fields.title !== initial.title ? { title } : {}) }) : null;
        const receipt = updated ?? await createTask({ ...body, title });
        parent = { id: receipt.id, title: receipt.title, category: receipt.category, tags: receipt.tags, policy: updated?.completion_policy };
        setSavedParent(parent);
      }
      for (const [i, row] of children.entries()) {
        if (row.id) continue;
        const receipt = await createTask({ title: row.title, parent_id: parent.id, category: parent.category, tags: parent.tags });
        children[i] = { ...row, id: receipt.id };
        setQueue([...children]);
      }
      finish("Task saved.", parent.policy, !task ? parent : undefined);
    } catch (e) {
      setBlocked(uncertain(e));
      const count = children.filter(row => row.id).length;
      setError(`${parent ? `Parent saved. ${count} of ${children.length} subtasks confirmed. ` : ""}${writeError(e)}`);
    } finally { lock.current = false; setBusy(false); }
  }

  async function remove() {
    if (!task || lock.current || blocked || savedParent) return;
    lock.current = true; setBusy(true); setError("");
    try { await deleteTask(task.id); finish("Task deleted."); }
    catch (e) { setBlocked(uncertain(e)); setError(writeError(e)); }
    finally { lock.current = false; setBusy(false); }
  }

  return <TaskDialog title={deleting ? "Delete task?" : task ? "Edit task" : "Create task"} onClose={close} busy={busy}>
    <SaveShortcut submit={() => form.current?.requestSubmit()}>
      {deleting ? <>
        <p>Delete {task?.title} and its subtasks? Attached sessions remain, but lose their task links.</p>
        <div className="tasks-actions"><button onClick={close} disabled={busy}>{blocked ? "Close" : "Cancel"}</button>
          <button onClick={() => void remove()} disabled={busy || blocked}>Confirm delete</button></div>
      </> : <form ref={form} className="tasks-fields" onSubmit={save}>
        <fieldset className="tasks-fields" disabled={busy || blocked || Boolean(savedParent)}>
          {input("title", "Task title")}
          <p className="muted">Quick-add syntax is parsed by TimeTrace, for example: Prepare notes [45m] #writing !high</p>
          <label>Description<textarea value={fields.description} onChange={event => change("description", event.target.value)} /></label>
          {input("tags", "Default tags")}
          {choices("status", "Status", [...new Set(statuses.map(status => status.name))])}
          {choices("category", "Category", ["", ...categories])}
          {choices("priority", "Priority", priorities)}
          {input("estimate", "Estimated duration")}
          {input("assigned", "Target day")}{input("due", "Due day")}
          {input("attachments", "Attachments / links")}
          <label className="tasks-check"><input type="checkbox" checked={fields.recurring} onChange={event => change("recurring", event.target.checked)} /> Recurring task</label>
          {fields.recurring && choices("preset", "Recurrence frequency", initial.preset === "custom" ? [...presets, "custom"] : presets)}
          <label className="tasks-check"><input type="checkbox" checked={fields.review} onChange={event => change("review", event.target.checked)} /> Require session review</label>
          <label className="tasks-check"><input type="checkbox" checked={fields.color !== "auto"} onChange={event => change("color", event.target.checked ? "#7c3aed" : "auto")} /> Use custom color</label>
          {fields.color !== "auto" && <label>Task color<input type="color" value={/^#[\da-f]{6}$/i.test(fields.color) ? fields.color : "#7c3aed"} onChange={event => change("color", event.target.value)} /></label>}
        </fieldset>
        <fieldset className="tasks-fields" disabled={busy || blocked}>
          <legend>Subtasks</legend>
          <label>Subtask title<input value={child} onChange={event => setChild(event.target.value)} onKeyDown={event => {
            if (event.key === "Enter" && !event.ctrlKey) { event.preventDefault(); addChild(); }
          }} /></label>
          <button type="button" onClick={addChild}>Add subtask</button>
          <ul>{queue.map((row, i) => <li key={i}>{row.title}{row.id ? " (saved)" : <button type="button" onClick={() => setQueue(rows => rows.filter((_, index) => index !== i))} aria-label={`Remove queued ${row.title}`}>Remove</button>}</li>)}</ul>
          <p className="muted">Queued until Save. Children use the saved parent’s tags and category.</p>
        </fieldset>
        <div className="tasks-actions">
          {task && !savedParent && <button type="button" disabled={busy || blocked} onClick={() => { setError(""); setDeleting(true); }}>Delete task</button>}
          <button type="button" disabled={busy} onClick={close}>{blocked ? "Close" : "Cancel"}</button>
          <button disabled={busy || blocked}>{busy ? "Saving…" : savedParent ? "Retry unsaved subtasks" : "Save task"}</button>
        </div>
      </form>}
      {error && <p role="alert">{error}</p>}
    </SaveShortcut>
  </TaskDialog>;
}
