import { useRef, useState, type CSSProperties } from "react";
import { duration, matches, outline, taskDetailsFromBoard, taskStatus, type Context, type Filter, type Status, type Task } from "./model";
import type { Board } from "./api";
import { hostedTaskWorkspace, taskManagementAvailable } from "../hosted-workspace";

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

function Summary({ task, parent, status, context, actions, disabled }: {
  task: Task; parent?: Task; status?: Status; context: Context; actions: Actions; disabled: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const grouped = context.view === "grouped";
  const badge = dateBadge(task);
  const href = taskDetailsFromBoard(task.id, context);
  return <article aria-label={task.title} className={`tasks-card${expanded ? " tasks-card--expanded" : ""}`}>
    <div className="tasks-card-copy">
      <div className="tasks-card-title">
        <h3>{hostedTaskWorkspace ? task.title : <a href={href} target="_blank" rel="noopener" draggable={false}>{task.title}</a>}</h3>
        {grouped && <span className="tasks-chip tasks-row-status"><span className="tasks-sr">Status: </span>{status?.name ?? task.status}</span>}
        {(context.view !== "kanban" || task.status.toLowerCase() !== "ongoing") && <span className="tasks-chip tasks-estimate">
          <span className="tasks-sr">Estimate: </span>{duration(task.estimated_minutes)}
        </span>}
      </div>
      {task.parent_id && <p className="muted tasks-secondary">Subtask of {parent?.title || "another task"}</p>}
      {task.description && <p className="tasks-description tasks-secondary">{task.description}</p>}
      {(task.tags || badge) && <div className="tasks-chips">
        {task.tags && <span className="tasks-tags tasks-secondary" role="group" aria-label="Tags">
          {task.tags.split(/[\s,]+/).filter(Boolean).map((tag, index) => <span className="tasks-chip" key={index}>{tag}</span>)}
        </span>}
        {badge && <span className={`tasks-chip${badge.urgent ? " tasks-urgent" : ""}`}>{badge.text}</span>}
      </div>}
      {context.view !== "kanban" && task.attachments && <p className="tasks-secondary">Links: {task.attachments}</p>}
    </div>
    <div className="tasks-card-footer">
      <p className="tasks-card-meta tasks-secondary">{task.category && <span>{task.category}</span>}
        {task.is_recurring && <span>Recurring</span>}
        <span className="tasks-chip tasks-priority"><span className="tasks-sr">Priority: </span>{task.priority || "-"}</span>
      </p>
      <div className="tasks-actions tasks-card-actions">
        {!taskManagementAvailable ? <button disabled={disabled} onClick={event => actions.edit(task, event.currentTarget)}>View {task.title}</button> : <>
        <button className="tasks-secondary" disabled={disabled} onClick={event => actions.edit(task, event.currentTarget)}>Edit<span className="tasks-sr"> {task.title}</span></button>
        <button disabled={disabled} onClick={event => actions.chooseStatus(task, event.currentTarget)}>Move<span className="tasks-sr"> {task.title}</span></button>
        {context.view === "grouped" && <>
          {!hostedTaskWorkspace && <button className="tasks-secondary" disabled={disabled} onClick={event => actions.schedule(task, event.currentTarget)}>Schedule session</button>}
          <button type="button" className="tasks-row-disclosure" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
            {expanded ? "Less" : "More"}<span className="tasks-sr"> about {task.title}</span>
          </button>
        </>}
        </>}
      </div>
    </div>
  </article>;
}

const taskDragType = "application/x-timetrace-task";
const statusDragType = "application/x-timetrace-status";
const statusHeadingId = (statusId: string) => `kanban-status-${statusId}`;

export function TaskBoard({ board, context, filter, actions, disabled, selectOutline }: {
  board: Board; context: Context; filter: Filter; actions: Actions; disabled: boolean;
  selectOutline: (id: string) => void;
}) {
  const { tasks, statuses } = board;
  const [collapsed, setCollapsed] = useState(() => new Set<string>());
  const statusPicker = useRef<HTMLSelectElement>(null);
  const visible = statuses.filter(status => !status.is_hide_by_default);
  const found = tasks.filter(task => matches(task, context.q, filter));
  const byId = new Map(tasks.map(task => [task.id, task]));
  const statusByTask = new Map(found.map(task => [task.id, taskStatus(task, statuses)]));
  const hidden = found.filter(task => statusByTask.get(task.id)?.is_hide_by_default).length;
  const summary = (task: Task) => <Summary task={task} parent={byId.get(task.parent_id ?? "")} status={statusByTask.get(task.id)}
    context={context} actions={actions} disabled={disabled} />;
  if (context.view === "outline") {
    const matched = found.filter(task => !statusByTask.get(task.id)?.is_hide_by_default);
    const matchedIds = new Set(matched.map(task => task.id));
    const closed = (id: string) => matchedIds.has(id) && collapsed.has(id);
    const nodes = outline(tasks, matched).filter(node => !node.ancestors.some(closed));
    const outside = context.selected && !nodes.some(node => node.task.id === context.selected);
    return <section className="tasks-outline-rail" aria-label="Task hierarchy">
      <div className="tasks-outline-header">
        <div><h2 id="outline-hierarchy" tabIndex={-1}>Task hierarchy</h2><p>Choose a task to edit it here.</p></div>
        <span className="tasks-chip">{matched.length} matching tasks</span>
      </div>
      <div className="tasks-outline-body">
        {outside && <p role="status">The selected task is outside the filter or collapsed hierarchy. Its editor is retained.</p>}
        {!nodes.length ? <p>No matching tasks</p> : <ul className="tasks-outline">
          {nodes.map(({ task, level, branch }) => <li key={task.id} className="tasks-outline-row"
            style={{ "--task-depth": Math.min(8, level) } as CSSProperties}>
            {branch && <button type="button" className="tasks-disclosure" aria-expanded={!closed(task.id)}
              disabled={!matchedIds.has(task.id)} onClick={() => setCollapsed(prev => {
                const next = new Set(prev); if (next.has(task.id)) next.delete(task.id); else next.add(task.id); return next;
              })}><span aria-hidden="true" /><span className="tasks-sr">{closed(task.id) ? "Expand" : "Collapse"} {task.title}</span></button>}
            <button type="button" className="tasks-outline-select" id={`outline-node-${task.id}`} aria-current={context.selected === task.id}
              onClick={() => selectOutline(task.id)}>{task.title}</button>
            <span className="tasks-chip tasks-outline-status">{taskStatus(task, statuses)?.name ?? task.status}{!matchedIds.has(task.id) && " · Parent context"}</span>
          </li>)}
        </ul>}
      </div>
    </section>;
  }
  const kanban = context.view === "kanban";
  const unknown = found.filter(task => !statusByTask.get(task.id));
  return <section className={kanban ? "tasks-board" : "tasks-list"} aria-label={kanban ? "Kanban board" : "Grouped task list"}>
    {!kanban && <p className="tasks-list-summary muted">Grouped by status. {hidden} {hidden === 1 ? "task" : "tasks"} in hidden statuses excluded.</p>}
    {visible.length === 0 && (kanban || !unknown.length) && <p>No visible statuses configured. Use Statuses Config to show or create a status.</p>}
    {kanban && visible.length > 1 && <nav className="tasks-status-nav" aria-label="Kanban statuses">
      <form onSubmit={event => {
        event.preventDefault();
        const heading = document.getElementById(statusHeadingId(statusPicker.current?.value ?? ""));
        heading?.focus({ preventScroll: true });
        heading?.scrollIntoView({ block: "start" });
      }}>
        <label>Jump to status<select ref={statusPicker}>
          {visible.map(status => <option key={status.id} value={status.id}>{status.name}</option>)}
        </select></label>
        <button type="submit">Go</button>
      </form>
    </nav>}
    <div className={kanban ? "tasks-columns" : "tasks-groups"}>
      {visible.map(status => {
        const rows = found.filter(task => kanban ? task.status_id === status.id || task.status === status.name : statusByTask.get(task.id)?.id === status.id);
        return <section key={status.id} className="tasks-group panel" aria-label={status.name} onDragOver={event => {
          if (kanban && !disabled && taskManagementAvailable && [taskDragType, statusDragType].some(type => event.dataTransfer.types.includes(type))) event.preventDefault();
        }} onDrop={event => {
          if (!kanban || disabled || !taskManagementAvailable) return;
          event.preventDefault();
          const task = byId.get(event.dataTransfer.getData(taskDragType));
          const source = event.dataTransfer.getData(statusDragType);
          if (task && task.status !== status.name) actions.moveTo(task, status);
          if (source && source !== status.id) actions.reorder(source, status.id);
        }}>
          <h2 className="tasks-group-heading" id={kanban ? statusHeadingId(status.id) : undefined} tabIndex={kanban ? -1 : undefined}
            draggable={kanban && !disabled && taskManagementAvailable} onDragStart={event => event.dataTransfer.setData(statusDragType, status.id)}>
            <span className="tasks-swatch" aria-hidden="true" style={{ backgroundColor: /^#[\da-f]{3,8}$/i.test(status.color) ? status.color : undefined }} />
            <span>{status.name}</span> <span className="tasks-count">({rows.length})</span>
            {status.is_completed && <span className="tasks-chip tasks-completed">Completed</span>}
          </h2>
          {kanban && visible.length > 1 && <button type="button" className="tasks-status-return" onClick={() => statusPicker.current?.focus()}>
            Back to status navigation
          </button>}
          {rows.length ? <ul className={kanban ? "tasks-column-cards" : undefined} tabIndex={kanban ? 0 : undefined}
            aria-label={kanban ? `${status.name} tasks` : undefined}>{rows.map(task => <li key={task.id} draggable={kanban && !disabled && taskManagementAvailable}
            onDragStart={event => event.dataTransfer.setData(taskDragType, task.id)}>{summary(task)}</li>)}</ul> : <p className="tasks-group-empty">No matching tasks</p>}
        </section>;
      })}
      {!kanban && unknown.length > 0 && <section className="tasks-group panel" aria-label="Unknown status">
        <h2 className="tasks-group-heading">Unknown status <span className="tasks-count">({unknown.length})</span></h2><ul>{unknown.map(task => <li key={task.id}>{summary(task)}</li>)}</ul>
      </section>}
    </div>
  </section>;
}
