import { useState } from "react";
import { PlanDialog, usePlanDepartureGuard } from "../plan-shared";
import { useRead } from "../use-read";
import { taskDetailHref } from "./context";
import { readTask, type Node, type Status } from "./data";
import { parseDuration } from "./properties";

export function Parent({ id, returnTo, newTab }: { id: string; returnTo: string; newTab?: boolean }) {
  const { read, retry } = useRead(readTask, id);
  return <p>Subtask of <a href={taskDetailHref(id, returnTo)} target={newTab ? "_blank" : undefined} rel={newTab ? "noopener" : undefined}>{read.status === "ready" ? read.data.title : `Task · ${id.slice(-8)}`}</a>
    {read.status === "failed" && <> · Parent name unavailable <button type="button" onClick={retry}>Retry parent</button></>}</p>;
}

export type CreateIntent = { parent: Node; launcher: HTMLButtonElement };
export type ChildFields = { title: string; tags: string; priority: string; status: string; estimated_minutes: number | null };

export function ChildEditor({ intent, statuses, pending, blocked, close, submit }: {
  intent: CreateIntent; statuses: Status[]; pending: boolean; blocked: boolean; close: () => void;
  submit: (body: ChildFields) => Promise<boolean>;
}) {
  const [title, setTitle] = useState("");
  const [estimate, setEstimate] = useState("15m");
  const [tags, setTags] = useState(intent.parent.tags);
  const [priority, setPriority] = useState("-");
  const [status, setStatus] = useState("To Do");
  const [error, setError] = useState("");
  const dirty = Boolean(title || tags !== intent.parent.tags || estimate !== "15m" || priority !== "-" || status !== "To Do");
  usePlanDepartureGuard(dirty);
  function cancel() {
    if (!pending && (!dirty || window.confirm("Discard unsaved subtask?"))) close();
  }
  return <PlanDialog title="Add subtask" launcher={intent.launcher} cancel={cancel}>
    <p>Under <strong>{intent.parent.title}</strong> · {intent.parent.id.slice(-8)}. The daemon inherits the parent’s tags.</p>
    <form onSubmit={async event => {
      event.preventDefault();
      if (blocked) return;
      let estimated_minutes: number | null;
      try {
        if (!title.trim()) throw Error("Enter a subtask title.");
        estimated_minutes = parseDuration(estimate);
      } catch (failure) { setError((failure as Error).message); return; }
      setError("");
      if (await submit({ title: title.trim(), tags, priority, status, estimated_minutes })) close();
      else setError("Subtask save was not confirmed. See task feedback after closing; do not repeat an uncertain create.");
    }}>
      <fieldset disabled={pending} className="td-fields">
        <label>Subtask title<input required value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label>Subtask tags<input value={tags} onChange={e => setTags(e.target.value)} /></label>
        <label>Subtask estimate<input value={estimate} onChange={e => setEstimate(e.target.value)} /></label>
        <label>Subtask priority<select value={priority} onChange={e => setPriority(e.target.value)}>
          {["-", "low", "medium", "high"].map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>Subtask status<select value={status} onChange={e => setStatus(e.target.value)}>
          {[...new Set(["To Do", ...statuses.map(row => row.name), "Done"])].map(value => <option key={value}>{value}</option>)}
        </select></label>
      </fieldset>
      <div className="plan-actions"><button type="button" disabled={pending} onClick={cancel}>Cancel</button>
        <button type="submit" disabled={blocked}>Save subtask</button></div>
      {error && <p role="alert">{error}</p>}
    </form>
  </PlanDialog>;
}

type TreeActions = {
  blocked: boolean; returnTo: string; select?: (id: string) => void; isCompleted: (status: string) => boolean;
  add: (node: Node, launcher: HTMLButtonElement) => void;
  toggle: (node: Node, launcher: HTMLButtonElement) => void;
  remove: (node: Node) => void;
};
function Children({ nodes, actions }: { nodes: Node[]; actions: TreeActions }) {
  return <ul className="td-tree">{nodes.map(node => <li key={node.id}>
    <div>{actions.select
      ? <button type="button" disabled={actions.blocked} onClick={() => actions.select?.(node.id)}>{node.title}</button>
      : <a href={taskDetailHref(node.id, actions.returnTo)}>{node.title}</a>} · {node.status}
      {node.estimated_minutes != null && ` · ${node.estimated_minutes} min`}</div>
    <div className="td-actions">
      <button type="button" disabled={actions.blocked} onClick={e => actions.toggle(node, e.currentTarget)}>
        {actions.isCompleted(node.status) ? "Reopen" : "Complete"}<span className="td-sr"> {node.title}</span></button>
      <button type="button" disabled={actions.blocked} onClick={e => actions.add(node, e.currentTarget)}>Add child<span className="td-sr"> to {node.title}</span></button>
      <button type="button" disabled={actions.blocked} onClick={() => actions.remove(node)}>Delete<span className="td-sr"> {node.title}</span></button>
    </div>
    {!!node.subtasks.length && <Children nodes={node.subtasks} actions={actions} />}
  </li>)}</ul>;
}

export function descendantCompletion(root: Node, isCompleted: TreeActions["isCompleted"]) {
  let completed = 0, total = 0;
  const count = (node: Node) => { total++; if (isCompleted(node.status)) completed++; node.subtasks.forEach(count); };
  root.subtasks.forEach(count);
  return { completed, total };
}

export function Hierarchy({ root, actions, mobileCompletion }: {
  root: Node; actions: TreeActions; mobileCompletion?: ReturnType<typeof descendantCompletion>;
}) {
  return <section className="panel td-panel" aria-labelledby="task-hierarchy">
    <h2 id="task-hierarchy" tabIndex={-1}>Subtasks hierarchy</h2>
    {mobileCompletion && mobileCompletion.total > 0 && <div className="td-mobile-only td-descendant-progress">
      <p id="td-mobile-subtask-progress">Subtasks completion · {mobileCompletion.completed} of {mobileCompletion.total} descendants complete</p>
      <progress className="td-progress" aria-labelledby="td-mobile-subtask-progress" max={mobileCompletion.total} value={mobileCompletion.completed} />
    </div>}
    <button type="button" disabled={actions.blocked} onClick={e => actions.add(root, e.currentTarget)}>Add subtask</button>
    {root.subtasks.length ? <Children nodes={root.subtasks} actions={actions} /> : <p>No subtasks.</p>}
  </section>;
}
