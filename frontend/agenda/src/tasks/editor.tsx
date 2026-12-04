import { useRef, useState, type FormEvent } from "react";
import { hostedTaskManagement, hostedTaskWorkspace, taskManagementAvailable } from "../hosted-workspace";
import { displayTaskDue, parseTaskDue } from "../task-due";
import { useRead } from "../use-read";
import { usePlanDepartureGuard } from "../plan-shared";
import { createTask, deleteTask, obtainTask, readDeletionTarget, uncertain, updateTask, writeError,
  type NewTask, type Policy, type TaskFields } from "./api";
import { named, Options, SaveShortcut, TaskDialog } from "./dialog";
import { TaskDateInput, TaskTagInput } from "./editor-fields";
import { categories, duration, priorities, type Status, type Task } from "./model";

const presets = ["daily", "weekdays", "weekly", "monthly"];
const defaultFields = {
  title: "", description: "", tags: "", status: "To Do", priority: "-", category: "work", estimate: "15m",
  assigned: "", due: "", attachments: "", recurring: false, preset: "daily", review: true, color: "auto", parent: "",
};

function initialFields(task?: TaskFields): typeof defaultFields {
  if (!task) return defaultFields;
  const preset = task.recurrence_rule;
  const editablePreset = preset && presets.includes(preset);
  return { title: task.title, description: task.description ?? "", tags: task.tags ?? "", status: task.status ?? "",
    priority: task.priority ?? "-", category: task.category ?? "", estimate: duration(task.estimated_minutes),
    assigned: task.assigned_date ?? "", due: displayTaskDue(task.due_date), attachments: task.attachments ?? "",
    recurring: task.is_recurring, preset: task.is_recurring || (hostedTaskManagement && task.recurrence_rrule) ? editablePreset ? preset! : "custom" : "daily",
    review: task.requires_session_review, color: task.color ?? "auto", parent: task.parent_id ?? "" };
}

function parseEstimate(text: string) {
  const value = text.trim().toLowerCase();
  if (["", "-", "none", "null"].includes(value)) return null;
  const match = value.match(/^(-?\d+(?:\.\d+)?)\s*(d|days?|h|hrs?|hours?|m|mins?|minutes?)?$/);
  if (!match) throw new Error("Enter an estimate such as 45m, 2h, 1d, or -.");
  return Math.round(Number(match[1]) * (match[2]?.startsWith("d") ? 1440 : match[2]?.startsWith("h") ? 60 : 1));
}

function dates(text: string) {
  const value = text.trim();
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const minute = value.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2})?$/);
  if (minute && Number.isFinite(+new Date(`${minute[1]}T${minute[2]}:00`))) {
    return `${minute[1]} ${minute[2]}`;
  }
  const date = new Date(value);
  if (!Number.isFinite(+date)) throw new Error("Enter a valid date (YYYY-MM-DD or YYYY-MM-DD HH:MM).");
  return value;
}

type CreatedTask = { id: string; title: string };
type Finish = (notice?: string, policy?: Policy | null, created?: CreatedTask) => void;

type EditorStatuses = Pick<Status, "name">[];
type CreateForEditor = (body: NewTask, revision?: string) => Promise<CreatedTask & { category: string; tags: string; workspaceRevision?: string }>;
type TaskFormProps = {
  statuses: EditorStatuses; finish: Finish; forAttachment?: boolean; guardDraft?: boolean; readOnly?: boolean;
  create: CreateForEditor; knownTags?: readonly string[]; tasks?: readonly Task[]; revision?: string;
};
export function TaskEditor({ id, create = createTask, ...props }: Omit<TaskFormProps, "create"> & {
  id?: string; create?: CreateForEditor;
}) {
  if (!id) return <TaskForm {...props} create={create} />;
  return <ExistingTaskEditor {...props} id={id} create={create} />;
}

function ExistingTaskEditor({ id, ...props }: TaskFormProps & { id: string }) {
  const [openingContext] = useState(props);
  const context = hostedTaskManagement ? openingContext : props;
  const { read, retry } = useRead(obtainTask, id);
  const mismatched = hostedTaskManagement && read.status === "ready" &&
    (!context.revision || read.data.workspaceRevision !== context.revision);
  if (read.status === "ready" && !mismatched) return <TaskForm {...context} task={read.data} />;
  const close = () => context.finish(mismatched ? "Task context changed. Refreshing saved tasks; reopen the editor." : undefined);
  return <TaskDialog title={context.readOnly ? "Saved task" : "Edit task"} onClose={close}>
    {mismatched ? <p role="alert">Saved workspace changed. Close this editor, refresh tasks and reopen it before editing.</p>
      : <p role="status">{read.status === "failed" ? "Could not load the saved task." : "Loading task…"}</p>}
    {read.status === "failed" && <button onClick={retry}>Retry task read</button>}
    <button onClick={close}>{mismatched ? "Close and refresh tasks" : "Cancel"}</button>
  </TaskDialog>;
}

function TaskForm({ task, statuses, finish, forAttachment, guardDraft, readOnly = false, create, knownTags = [], tasks = [], revision }: TaskFormProps & { task?: TaskFields }) {
  const [initial] = useState(() => initialFields(task));
  const [fields, setFields] = useState(initial);
  const [child, setChild] = useState("");
  const [queue, setQueue] = useState<{ title: string; id?: string }[]>([]);
  const [savedParent, setSavedParent] = useState<CreatedTask & { tags: string; category: string; policy?: Policy | null; workspaceRevision?: string }>();
  const [deleting, setDeleting] = useState(false);
  const [deleteUnconfirmed, setDeleteUnconfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [futureScopeConfirmed, setFutureScopeConfirmed] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const unsavedChild = Boolean(child.trim() || queue.some(row => !row.id));
  const unsavedTask = !savedParent && (Object.keys(initial) as (keyof typeof fields)[]).some(key => fields[key] !== initial[key]);
  usePlanDepartureGuard(Boolean((forAttachment || guardDraft) && (busy || unsavedTask || unsavedChild)));

  const recurrenceChanged = Boolean(hostedTaskManagement && task?.recurrence_rrule &&
    (fields.recurring !== initial.recurring || (fields.recurring && fields.preset !== initial.preset)));
  const needsFutureScope = recurrenceChanged && !futureScopeConfirmed;
  const change = <K extends keyof typeof fields>(key: K, value: (typeof fields)[K]) => {
    if (key === "recurring" || key === "preset") setFutureScopeConfirmed(false);
    setFields(prev => ({ ...prev, [key]: value }));
  };
  const input = (key: "estimate" | "attachments", label: string) =>
    <label>{label}<input value={fields[key]} onChange={event => change(key, event.target.value)} /></label>;
  const choices = (key: "status" | "category" | "priority" | "preset", label: string, values: string[]) =>
    <label>{label}<select value={fields[key]} onChange={event => change(key, event.target.value)}>
      <Options values={named(values).map(([value, name]) => [value, key === "preset" && value === "custom" ? "Custom rule (keep as saved)" : name])} current={fields[key]} />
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
    if (guardDraft && !blocked && (unsavedTask || unsavedChild)) {
      const discard = await window.appDialogs?.confirm({ title: "Discard unsaved task changes?",
        message: "Only acknowledged task changes are kept.", confirmLabel: "Discard changes", cancelLabel: "Keep editing", danger: true });
      if (!discard || lock.current) return;
    }
    finish(savedParent ? "Task saved. Unsaved subtasks were not sent again." : blocked ? "Check saved tasks before trying again." : undefined,
      savedParent?.policy, !task ? savedParent : undefined);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (lock.current || blocked || deleting || readOnly || needsFutureScope) return;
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
        if (changed("due")) body.due_date = parseTaskDue(fields.due);
        if (changed("recurring")) body.is_recurring = fields.recurring;
        if (fields.recurring && fields.preset !== "custom" && (changed("recurring") || changed("preset"))) body.recurrence_rule = fields.preset;
        if (changed("review")) body.requires_session_review = fields.review;
        if (hostedTaskWorkspace && changed("parent")) body.parent_id = fields.parent || null;
      } catch (e) {
        if (details.current) details.current.open = true;
        setError((e as Error).message);
        return;
      }
    }
    lock.current = true; setBusy(true); setError("");
    const children = child.trim() ? [...queue, { title: child.trim() }] : [...queue];
    setChild(""); setQueue(children);
    let parent = savedParent;
    try {
      if (!parent) {
        const updated = task ? await updateTask(task.id, { ...body, ...(fields.title !== initial.title ? { title } : {}) }, task.workspaceRevision) : null;
        const receipt = updated ?? await create({ ...body, title }, revision);
        parent = { id: receipt.id, title: receipt.title, category: receipt.category, tags: receipt.tags, policy: updated?.completion_policy, workspaceRevision: receipt.workspaceRevision };
        setSavedParent(parent);
      }
      for (const [i, row] of children.entries()) {
        if (row.id) continue;
        const receipt = await create({ title: row.title, parent_id: parent.id, category: parent.category, tags: parent.tags }, parent.workspaceRevision);
        parent = { ...parent, workspaceRevision: receipt.workspaceRevision, policy: parent.policy ? { ...parent.policy, workspaceRevision: receipt.workspaceRevision } : null };
        setSavedParent(parent);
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
    try { await deleteTask(task.id, task.workspaceRevision); finish("Task deleted."); }
    catch (e) {
      setBlocked(uncertain(e));
      setDeleteUnconfirmed(uncertain(e));
      setError(writeError(e));
    }
    finally { lock.current = false; setBusy(false); }
  }

  async function checkDeleted() {
    if (!task || !deleteUnconfirmed || lock.current) return;
    lock.current = true; setBusy(true); setError("");
    try {
      const saved = await readDeletionTarget(task.id, new AbortController().signal);
      finish(saved ? "The task still exists. Reopen it to review the saved state. No write was repeated."
        : "The exact task no longer exists. No write was repeated.");
    } catch { setError("Task read unavailable. No deletion was retried."); }
    finally { lock.current = false; setBusy(false); }
  }

  const deleteAction = !readOnly && task && !savedParent && <button type="button" disabled={busy || blocked}
    onClick={() => { setError(""); setDeleting(true); }}>Delete task</button>;

  return <TaskDialog title={readOnly ? "Saved task" : deleting ? "Delete task?" : task ? "Edit task" : "Create task"} onClose={close} busy={busy}
    className={deleting ? undefined : "task-editor-dialog"}>
    <SaveShortcut className={deleting ? undefined : "task-editor-content"} submit={() => form.current?.requestSubmit()}>
      {deleting ? <>
        <p>{hostedTaskWorkspace ? `Delete ${task?.title} and its empty subtasks? Any saved plans, sessions, reviews, recurrence or unfinished timer work block deletion; history and links are never detached.` : `Delete ${task?.title} and its subtasks? Attached sessions remain, but lose their task links.`}</p>
        <div className="tasks-actions"><button onClick={close} disabled={busy}>{blocked ? "Close" : "Cancel"}</button>
          {deleteUnconfirmed ? <button onClick={() => void checkDeleted()} disabled={busy}>Check saved task</button>
            : <button onClick={() => void remove()} disabled={busy || blocked}>Confirm delete</button>}</div>
      </> : <form ref={form} className="task-editor-form" onSubmit={save}>
        <div className="task-editor-scroll tasks-fields">
          <fieldset className="task-editor-basics tasks-fields" disabled={readOnly || busy || blocked || Boolean(savedParent)}>
            <TaskTagInput label="Task title" value={fields.title} change={value => change("title", value)} tags={knownTags} inTitle />
            {hostedTaskWorkspace && taskManagementAvailable && <label>Parent task<select value={fields.parent} onChange={event => change("parent", event.target.value)}>
              <Options current={fields.parent} values={[["", "No parent"], ...tasks.filter(row => row.id !== task?.id).map(row => [row.id, row.title] as [string, string])]} />
            </select></label>}
            {!task && <p className="muted task-editor-example">Quick add: <code>Prepare notes [45m] #writing !high</code></p>}
            <TaskTagInput label="Default tags" value={fields.tags} change={value => change("tags", value)} tags={knownTags} />
            <div className="task-editor-pair">
              {choices("status", "Status", [...new Set(statuses.map(status => status.name))])}
              {input("estimate", "Estimated duration")}
            </div>
          </fieldset>
          <details className="task-editor-section" ref={details} open={task ? true : undefined}>
            <summary>More task details</summary>
            <fieldset className="tasks-fields" disabled={readOnly || busy || blocked || Boolean(savedParent)}>
              <label>Description<textarea className="task-editor-description" rows={2} value={fields.description}
                onChange={event => change("description", event.target.value)} /></label>
              <div className="task-editor-pair">
                {choices("category", "Category", ["", ...categories])}
                {choices("priority", "Priority", priorities)}
              </div>
              <div className="task-editor-pair">
                <TaskDateInput label="Target day" value={fields.assigned} change={value => change("assigned", value)} />
                <TaskDateInput label="Due day (local time)" value={fields.due} change={value => change("due", value)} />
              </div>
              {input("attachments", "Attachments / links")}
              {hostedTaskWorkspace && taskManagementAvailable && <>
                <label className="tasks-check"><input type="checkbox" checked={fields.color !== "auto"} onChange={event => change("color", event.target.checked ? "#7c3aed" : "auto")} /> Custom color</label>
                {fields.color !== "auto" && <label>Task color<input type="color" value={/^#[\da-f]{6}$/i.test(fields.color) ? fields.color : "#7c3aed"} onChange={event => change("color", event.target.value)} /></label>}
              </>}
            </fieldset>
          </details>
          {taskManagementAvailable && <details className="task-editor-section">
            <summary>{hostedTaskWorkspace ? "Recurrence" : "Recurrence, review & color"}</summary>
            <fieldset className="tasks-fields" disabled={readOnly || busy || blocked || Boolean(savedParent)}>
              <div className="task-editor-settings">
                <label className="tasks-check"><input type="checkbox" checked={fields.recurring} onChange={event => change("recurring", event.target.checked)} /> Recurring</label>
                {!hostedTaskWorkspace && <>
                  <label className="tasks-check"><input type="checkbox" checked={fields.review} onChange={event => change("review", event.target.checked)} /> Require review</label>
                  <label className="tasks-check"><input type="checkbox" checked={fields.color !== "auto"} onChange={event => change("color", event.target.checked ? "#7c3aed" : "auto")} /> Custom color</label>
                </>}
              </div>
              {fields.recurring && choices("preset", "Recurrence frequency", initial.preset === "custom" ? [...presets, "custom"] : presets)}
              {hostedTaskManagement && task?.recurrence_rrule && <p>Saved rule: {task.recurrence_rrule} · {task.recurrence_timezone} · {task.recurrence_duration_minutes} min per occurrence. The saved anchor is retained; Target day does not re-anchor this series.</p>}
              {recurrenceChanged && <>
                <p>Only future projections change. Moved and skipped anchors, Original plans, explicit work links and recorded history are kept.</p>
                <label className="tasks-check"><input type="checkbox" checked={futureScopeConfirmed} onChange={event => setFutureScopeConfirmed(event.target.checked)} /> Apply to future projections only</label>
              </>}
              {!hostedTaskWorkspace && fields.color !== "auto" && <label>Task color<input type="color" value={/^#[\da-f]{6}$/i.test(fields.color) ? fields.color : "#7c3aed"} onChange={event => change("color", event.target.value)} /></label>}
            </fieldset>
          </details>}
          {taskManagementAvailable && !readOnly && <details className="task-editor-section" open={task ? true : undefined}>
            <summary>Subtasks{queue.length > 0 && ` (${queue.length})`}</summary>
            <fieldset className="tasks-fields" disabled={busy || blocked}>
              <label>Subtask title<input value={child} onChange={event => setChild(event.target.value)} onKeyDown={event => {
                if (event.key === "Enter" && !event.ctrlKey) { event.preventDefault(); addChild(); }
              }} /></label>
              <button type="button" onClick={addChild}>Add subtask</button>
              <ul>{queue.map((row, i) => <li key={i}>{row.title}{row.id ? " (saved)" : <button type="button" onClick={() => setQueue(rows => rows.filter((_, index) => index !== i))} aria-label={`Remove queued ${row.title}`}>Remove</button>}</li>)}</ul>
              <p className="muted">Queued until Save. Children use the saved parent’s tags and category.</p>
            </fieldset>
          </details>}
          {deleteAction && <div className="task-editor-delete-phone">{deleteAction}</div>}
        </div>
        <div className="task-editor-footer">
          {error && <p role="alert">{error}</p>}
          <div className="tasks-actions">
            {deleteAction && <span className="task-editor-delete-desktop">{deleteAction}</span>}
            <button type="button" disabled={busy} onClick={close}>{readOnly || blocked ? "Close" : "Cancel"}</button>
            {!readOnly && <button type="submit" className="tasks-primary" disabled={busy || blocked || needsFutureScope}>{busy ? "Saving…" : savedParent ? "Retry unsaved subtasks" : "Save task"}</button>}
          </div>
        </div>
      </form>}
      {deleting && error && <p role="alert">{error}</p>}
    </SaveShortcut>
  </TaskDialog>;
}
