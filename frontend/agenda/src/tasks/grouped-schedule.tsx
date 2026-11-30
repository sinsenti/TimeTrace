import { useId, useRef, useState } from "react";
import { PlanCreate, type PlanAttachment } from "../plan-create";
import { planInputTime } from "../plan-times";
import { TaskEditor } from "./editor";
import { taskTagCatalog } from "./tag-completion";
import type { Status, Task } from "./model";

// The current grouped launcher uses the browser's wall minute. Its usual duration falls
// back to 15 minutes, while estimates over two hours open a 30-minute draft.
const wallMinute = (date: Date) => planInputTime(date.toISOString()).slice(0, 16);
const endMinute = (start: Date, task: Task) => {
  const estimate = task.estimated_minutes || 15;
  return wallMinute(new Date(start.getTime() + (estimate > 120 ? 30 : estimate) * 60_000));
};
const rowTags = (tags: string) => [...new Set(tags.split(" ").map(tag => tag.trim()).filter(tag => tag.startsWith("#")))].join(" ");

function GroupedAttachment({ draft, tasks, create, notice }: {
  draft: PlanAttachment; tasks: Task[]; create: (accept: PlanAttachment["attach"]) => void; notice: string;
}) {
  const [choose, setChoose] = useState(false);
  const [query, setQuery] = useState("");
  const toggle = useRef<HTMLButtonElement>(null);
  const pickerId = useId();
  const text = query.trim().toLowerCase();
  const choices = choose ? tasks.filter(task => !["done", "completed"].includes(task.status.toLowerCase()) &&
    (!text || task.title.toLowerCase().includes(text) || task.description?.toLowerCase().includes(text))) : [];

  function select(task: Task) {
    const start = new Date(draft.start), end = new Date(draft.end);
    draft.attach(task, {
      ...(task.tags && { tags: rowTags(task.tags) }),
      ...(Number.isFinite(+start) && !(end > start) && { end: endMinute(start, task) }),
    });
    setChoose(false);
    setQuery("");
    toggle.current?.focus();
  }

  return <>
    <div className="plan-actions">
      <span>Task: {draft.task?.title ?? "No task"}{draft.task && ` · ${draft.task.id.slice(-8)}`}</span>
      <button type="button" ref={toggle} aria-expanded={choose} aria-controls={choose ? pickerId : undefined}
        onClick={() => setChoose(value => !value)}>{choose ? "Hide task search" : "Choose a task"}</button>
      {draft.task && <button type="button" onClick={() => { draft.attach(); toggle.current?.focus(); }}>Use no task</button>}
      <button type="button" onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        create(draft.attach);
      }}>Create and attach task</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {choose && <div className="plan-picker" id={pickerId}>
      <label>Find a task<input type="search" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (choices[0]) select(choices[0]);
        }} /></label>
      {choices.length ? <ul aria-label="Tasks for this plan">{choices.map(task => <li key={task.id}>
        <button type="button" onClick={() => select(task)}>{task.title} · {task.id.slice(-8)}</button>
      </li>)}</ul> : <p>No matching tasks.</p>}
    </div>}
  </>;
}

export function GroupedSchedule({ task, openedAt, launcher, tasks, statuses, close, changed }: {
  task: Task; openedAt: Date; launcher: HTMLButtonElement; tasks: Task[]; statuses: Status[];
  close: () => void; changed: () => void;
}) {
  const [seed] = useState(() => ({ start: wallMinute(openedAt), end: endMinute(openedAt, task), tags: rowTags(task.tags), task }));
  const [nested, setNested] = useState<PlanAttachment["attach"]>();
  const [notice, setNotice] = useState("");
  return <>
    <PlanCreate day={seed.start.slice(0, 10)} launcher={launcher} close={close} acknowledge={changed} options={{
      title: "Schedule session", seed,
      attachment: draft => <GroupedAttachment draft={draft} tasks={tasks} notice={notice} create={attach => setNested(() => attach)} />,
    }} />
    {nested && <TaskEditor forAttachment statuses={statuses} knownTags={taskTagCatalog(tasks)} finish={(message, _policy, created) => {
      // Acknowledged task creation changes only the attachment. The suspended times,
      // tags and notes stay untouched, including after cancel or a missing receipt.
      if (created) nested(created);
      setNotice(message ?? "");
      setNested(undefined);
      if (message) changed();
    }} />}
  </>;
}
