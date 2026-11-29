import { useState, type CSSProperties } from "react";
import { duration, matches, outline, taskDetailsFromBoard, taskStatus, type Context, type Filter, type Status, type Task } from "./model";
import type { Board } from "./api";

function dateBadge(task: Task) {
  const asDate = (value?: string | null) => {
    if (!value) return;
    const date = new Date(/^\d{4}-\d{2}-\d{2}$|[T ](?:23:59:00|00:00:00)/.test(value) ? `${value.slice(0, 10)}T00:00:00` : value);
    if (Number.isFinite(+date)) return date;
  };
  const format = (date: Date) => date.toLocaleDateString(undefined, { month: "short", day: "numeric" }) +
    (date.getHours() || date.getMinutes() ? ` ${date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}` : "");
  const due = asDate(task.due_date);
  if (due) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
    const next = new Date(tomorrow); next.setDate(next.getDate() + 1);
    return { text: `${due < today ? "Overdue" : due < tomorrow ? "Due today" : due < next ? "Due tomorrow" : "Due"} · ${format(due)}`, urgent: due < next };
  }
  const value = task.next_occurrence_date || task.assigned_date;
  const target = asDate(value);
  return value ? { text: `Target: ${target ? format(target) : value}`, urgent: false } : null;
}

export type Actions = {
  edit: (task: Task, launcher: HTMLButtonElement) => void;
  chooseStatus: (task: Task, launcher: HTMLButtonElement) => void;
  schedule: (task: Task, launcher: HTMLButtonElement) => void;
  moveTo: (task: Task, status: Status) => void;
  reorder: (id: string, reference: string) => void;
};

function Summary({ task, parent, context, actions, disabled }: {
  task: Task; parent?: Task; context: Context; actions: Actions; disabled: boolean;
}) {
  const badge = dateBadge(task);
  const href = taskDetailsFromBoard(task.id, context);
  return <article aria-label={task.title} className="tasks-card">
    <h3><a href={href} target="_blank" rel="noopener" draggable={false}>{task.title}</a></h3>
    {task.parent_id && <p className="muted">Subtask of {parent?.title || "another task"}</p>}
    {task.description && <p className="tasks-description">{task.description}</p>}
    {badge && <p className={badge.urgent ? "tasks-urgent" : "muted"}>{badge.text}</p>}
    <p className="metadata">{task.category && <span>{task.category}</span>}
      <span>Priority: {task.priority || "-"}</span>
      {(context.view !== "kanban" || task.status.toLowerCase() !== "ongoing") && <span>Estimate: {duration(task.estimated_minutes)}</span>}
      {task.is_recurring && <span>Recurring</span>}
    </p>
    {task.tags && <p className="tasks-chips" aria-label="Tags">{task.tags.split(/[\s,]+/).filter(Boolean).map((tag, index) => <span key={index}>{tag}</span>)}</p>}
    {context.view !== "kanban" && task.attachments && <p>Links: {task.attachments}</p>}
    <div className="tasks-actions">
      <button disabled={disabled} onClick={event => actions.edit(task, event.currentTarget)}>Edit<span className="tasks-sr"> {task.title}</span></button>
      <button disabled={disabled} onClick={event => actions.chooseStatus(task, event.currentTarget)}>Move<span className="tasks-sr"> {task.title}</span></button>
      {context.view === "grouped" && <>
        <button disabled={disabled} onClick={event => actions.schedule(task, event.currentTarget)}>Schedule session</button>
        <a className="tasks-action-link" href={`/task-inspector/${encodeURIComponent(task.id)}`} target="_blank" rel="noopener">Schedule in current task (new tab)</a>
      </>}
    </div>
  </article>;
}

const taskDragType = "application/x-timetrace-task";
const statusDragType = "application/x-timetrace-status";

export function TaskBoard({ board, context, filter, actions, disabled, selectOutline }: {
  board: Board; context: Context; filter: Filter; actions: Actions; disabled: boolean;
  selectOutline: (id: string) => void;
}) {
  const { tasks, statuses } = board;
  const [collapsed, setCollapsed] = useState(() => new Set<string>());
  const visible = statuses.filter(status => !status.is_hide_by_default);
  const found = tasks.filter(task => matches(task, context.q, filter));
  const byId = new Map(tasks.map(task => [task.id, task]));
  const statusByTask = new Map(found.map(task => [task.id, taskStatus(task, statuses)]));
  const hidden = found.filter(task => statusByTask.get(task.id)?.is_hide_by_default).length;
  const summary = (task: Task) => <Summary task={task} parent={byId.get(task.parent_id ?? "")}
    context={context} actions={actions} disabled={disabled} />;
  if (context.view === "outline") {
    const matched = found.filter(task => !statusByTask.get(task.id)?.is_hide_by_default);
    const matchedIds = new Set(matched.map(task => task.id));
    const closed = (id: string) => matchedIds.has(id) && collapsed.has(id);
    const nodes = outline(tasks, matched).filter(node => !node.ancestors.some(closed));
    const outside = context.selected && !nodes.some(node => node.task.id === context.selected);
    return <section aria-label="Task hierarchy">
      <h2 id="outline-hierarchy" tabIndex={-1}>Task hierarchy</h2>
      <p className="muted">{matched.length} matching tasks. Choose a task to edit it here.</p>
      {outside && <p role="status">The selected task is outside the filter or collapsed hierarchy. Its editor is retained.</p>}
      {!nodes.length ? <p>No matching tasks</p> : <ul className="tasks-outline">
        {nodes.map(({ task, level, branch }) => <li key={task.id} style={{ "--task-depth": Math.min(8, level) } as CSSProperties}>
          {branch && <button aria-expanded={!closed(task.id)} disabled={!matchedIds.has(task.id)} onClick={() => setCollapsed(prev => {
            const next = new Set(prev); if (next.has(task.id)) next.delete(task.id); else next.add(task.id); return next;
          })}>{closed(task.id) ? "Expand" : "Collapse"} {task.title}</button>}
          <button className="tasks-outline-select" id={`outline-node-${task.id}`} aria-current={context.selected === task.id}
            onClick={() => selectOutline(task.id)}>{task.title}</button>
          <p className="muted">{taskStatus(task, statuses)?.name ?? task.status}{!matchedIds.has(task.id) && " · Parent context"}</p>
        </li>)}
      </ul>}
    </section>;
  }
  const kanban = context.view === "kanban";
  const unknown = found.filter(task => !statusByTask.get(task.id));
  return <section aria-label={kanban ? "Kanban board" : "Grouped task list"}>
    {!kanban && <p className="muted">Grouped by status. {hidden} {hidden === 1 ? "task" : "tasks"} in hidden statuses excluded.</p>}
    {visible.length === 0 && (kanban || !unknown.length) && <p>No visible statuses configured. Use Statuses Config to show or create a status.</p>}
    <div className={kanban ? "tasks-columns" : "tasks-groups"}>
      {visible.map(status => {
        const rows = found.filter(task => kanban ? task.status_id === status.id || task.status === status.name : statusByTask.get(task.id)?.id === status.id);
        return <section key={status.id} className="tasks-group panel" aria-label={status.name} onDragOver={event => {
          if (kanban && !disabled && [taskDragType, statusDragType].some(type => event.dataTransfer.types.includes(type))) event.preventDefault();
        }} onDrop={event => {
          if (!kanban || disabled) return;
          event.preventDefault();
          const task = byId.get(event.dataTransfer.getData(taskDragType));
          const source = event.dataTransfer.getData(statusDragType);
          if (task && task.status !== status.name) actions.moveTo(task, status);
          if (source && source !== status.id) actions.reorder(source, status.id);
        }}>
          <h2 draggable={kanban && !disabled} onDragStart={event => event.dataTransfer.setData(statusDragType, status.id)}>
            <span className="tasks-swatch" aria-hidden="true" style={{ backgroundColor: /^#[\da-f]{3,8}$/i.test(status.color) ? status.color : undefined }} />
            {status.name} ({rows.length}){status.is_completed && " · Completed"}
          </h2>
          {rows.length ? <ul>{rows.map(task => <li key={task.id} draggable={kanban && !disabled}
            onDragStart={event => event.dataTransfer.setData(taskDragType, task.id)}>{summary(task)}</li>)}</ul> : <p>No matching tasks</p>}
        </section>;
      })}
      {!kanban && unknown.length > 0 && <section className="tasks-group panel" aria-label="Unknown status">
        <h2>Unknown status ({unknown.length})</h2><ul>{unknown.map(task => <li key={task.id}>{summary(task)}</li>)}</ul>
      </section>}
    </div>
  </section>;
}
