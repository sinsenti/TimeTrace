import { useCallback, useEffect, useRef, useState } from "react";
import { PreviewNavigation } from "../preview-navigation";
import { previewLinks, previewRoutes } from "../preview-routes";
import { localDay } from "../local-day";
import { deleteCompleted, readBoard, updateStatus, updateTask, writeError, type Board, type Policy } from "./api";
import { TaskBoard } from "./board";
import { CompletionDialog } from "./completion";
import { named, Options, TaskDialog } from "./dialog";
import { TaskEditor } from "./editor";
import { FilterDialog } from "./filter";
import { activeFilter, readFilter, taskBoardHref, taskStatus, viewContext, writeFilter,
  type Context, type Filter, type Status, type Task, type View } from "./model";
import { StatusManager } from "./statuses";
import "./page.css";

declare function saveUserSettings(settings: ReturnType<typeof getUserSettings> & { taskView: View }): void;

type Modal = { kind: "filter" | "statuses" | "clear" } | { kind: "edit"; id?: string } |
  { kind: "move"; task: Task } | { kind: "policy"; policy: Policy };

function useBoard() {
  const [board, setBoard] = useState<Board>();
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const owner = useRef<AbortController>(null);
  const refresh = useCallback(async () => {
    owner.current?.abort();
    const request = new AbortController();
    owner.current = request;
    setState("loading");
    try {
      const fresh = await readBoard(request.signal);
      if (request.signal.aborted) return false;
      setBoard(fresh); setState("ready");
      return true;
    } catch {
      if (!request.signal.aborted) setState("failed");
      return false;
    }
  }, []);
  useEffect(() => {
    void refresh();
    return () => owner.current?.abort();
  }, [refresh]);
  return { board, state, refresh };
}

function MoveDialog({ task, statuses, busy, move, close }: {
  task: Task; statuses: Status[]; busy: boolean; move: (status: Status) => void; close: () => void;
}) {
  const original = taskStatus(task, statuses)?.id ?? "";
  const [picked, setPicked] = useState(original);
  return <TaskDialog title="Move task" busy={busy} onClose={close}>
    <p>{task.title}</p>
    <form className="tasks-fields" onSubmit={event => {
      event.preventDefault();
      const status = statuses.find(row => row.id === picked);
      if (status && picked !== original) move(status);
    }}>
      <label>Destination status<select data-task-initial disabled={busy} value={picked} onChange={event => setPicked(event.target.value)}>
        <Options values={statuses.map(row => [row.id, `${row.name}${row.is_hide_by_default ? " (hidden)" : ""}`])} current={picked} />
      </select></label>
      <div className="tasks-actions">
        <button type="button" onClick={close} disabled={busy}>Cancel</button>
        <button disabled={busy || !picked || picked === original}>{busy ? "Moving…" : "Move task"}</button>
      </div>
    </form>
  </TaskDialog>;
}

export default function TasksPage() {
  const { board, state, refresh } = useBoard();
  const [context, setContext] = useState(viewContext);
  const [{ filter, warning }, setFilter] = useState(readFilter);
  const [prefWarning, setPrefWarning] = useState("");
  const [modal, setModal] = useState<Modal>();
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const showingModal = useRef(false);
  showingModal.current = Boolean(modal);

  useEffect(() => {
    // The initial entry must keep its original view even after changing the saved default.
    const initial = viewContext();
    history.replaceState(history.state, "", taskBoardHref(previewRoutes.tasks.preview, initial));
    const restore = () => setContext(viewContext());
    const readOnReturn = () => { if (!lock.current && !showingModal.current) void refresh(); };
    const visibility = () => { if (document.visibilityState === "visible") readOnReturn(); };
    addEventListener("popstate", restore);
    addEventListener("pageshow", readOnReturn);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      removeEventListener("popstate", restore);
      removeEventListener("pageshow", readOnReturn);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [refresh]);

  const close = () => { if (!lock.current) setModal(undefined); };
  const disabled = state !== "ready" || pending;
  const open = (next: Modal, launcher: HTMLButtonElement) => {
    if (lock.current) return;
    launcher.focus({ preventScroll: true });
    setNotice(""); setModal(next);
  };
  function navigate(update: Context, mode: "pushState" | "replaceState") {
    setContext(update);
    history[mode](null, "", taskBoardHref(previewRoutes.tasks.preview, update));
  }
  function chooseView(view: View) {
    if (context.view === view) return;
    navigate({ ...context, view }, "pushState");
    try { saveUserSettings({ ...getUserSettings(), taskView: view }); setPrefWarning(""); }
    catch { setPrefWarning("Could not save the default view in this browser."); }
  }
  function applyFilter(value: Filter) {
    let warning = "";
    try { writeFilter(value); }
    catch { warning = "Could not save in this browser. Filters apply for this visit only."; }
    setFilter({ filter: value, warning }); close();
  }
  function finishEditor(message?: string, policy?: Policy | null) {
    setModal(policy ? { kind: "policy", policy } : undefined);
    if (message) { setNotice(message); void refresh(); }
  }
  async function mutate(write: () => Promise<Policy | null | undefined>, success: string) {
    if (lock.current || disabled) return;
    lock.current = true;
    setPending(true); setNotice("Saving…");
    try {
      const policy = await write();
      setModal(policy ? { kind: "policy", policy } : undefined);
      setNotice(success);
    } catch (e) { setModal(undefined); setNotice(writeError(e)); }
    finally {
      await refresh();
      lock.current = false; setPending(false);
    }
  }
  const move = (task: Task, status: Status) => void mutate(async () => (await updateTask(task.id, { status: status.name })).completion_policy, "Task status saved.");
  async function order(ids: string[]) {
    if (lock.current || !board || disabled) throw new Error("Refresh task statuses before trying again.");
    const byId = new Map(board.statuses.map(status => [status.id, status]));
    if (ids.length !== byId.size || new Set(ids).size !== ids.length || ids.some(id => !byId.has(id))) return;
    lock.current = true;
    setPending(true); setNotice("Saving order…");
    let acknowledged = 0;
    try {
      for (const [position, id] of ids.entries()) {
        if (byId.get(id)?.position === position) continue;
        await updateStatus(id, { position });
        acknowledged++;
      }
    } catch (e) {
      await refresh();
      throw new Error(`Order write stopped after ${acknowledged} confirmed changes. ${writeError(e)} No writes will be replayed.`);
    } finally { lock.current = false; setPending(false); }
    if (!await refresh()) throw new Error("Order saved. Refresh failed. Retry reads only.");
    setNotice("Status order saved.");
  }
  function reorder(id: string, reference: string) {
    if (!board || disabled) return;
    const visible = board.statuses.filter(status => !status.is_hide_by_default).map(status => status.id);
    const from = visible.indexOf(id), to = visible.indexOf(reference);
    if (from < 0 || to < 0 || from === to) return;
    visible.splice(from, 1); visible.splice(to, 0, id);
    let cursor = 0;
    const ids = board.statuses.map(status => status.is_hide_by_default ? status.id : visible[cursor++]);
    void order(ids).catch((error: Error) => setNotice(error.message));
  }

  return <main className="tasks-page">
    <PreviewNavigation page="tasks" links={previewLinks("tasks", localDay())} fallback={taskBoardHref(previewRoutes.tasks.current, context)} />
    <section className="panel tasks-toolbar" aria-label="Task controls">
      <div className="tasks-actions">
        <label>View<select id="tasks-view" value={context.view} onChange={event => chooseView(event.target.value as View)}>
          <Options current={context.view} values={[["kanban", "Kanban"], ["grouped", "Grouped list"], ["outline", "Outline"]]} />
        </select></label>
        <label>Search tasks<input type="search" value={context.q} placeholder="Tasks or tags" onChange={event => navigate({ ...context, q: event.target.value }, "replaceState")} /></label>
        <button onClick={event => open({ kind: "filter" }, event.currentTarget)}>{activeFilter(filter) ? "Filter · ON" : "Filter"}</button>
        <button onClick={event => open({ kind: "statuses" }, event.currentTarget)}>Statuses Config</button>
        <button disabled={disabled} onClick={event => open({ kind: "clear" }, event.currentTarget)}>Clear Completed</button>
        <button disabled={disabled} onClick={event => open({ kind: "edit" }, event.currentTarget)}>Create task</button>
      </div>
      {(warning || prefWarning) && <p role="status">{[warning, prefWarning].filter(Boolean).join(" ")}</p>}
      {notice && <p role="status">{notice}</p>}
      {state === "loading" && <p role="status">Loading tasks…</p>}
      {state === "failed" && <div className="read-error"><p role="alert">Task refresh failed.{board && " Showing the last saved snapshot; editing is paused."}</p>
        <button onClick={() => void refresh()}>Retry task read</button></div>}
    </section>
    {board && <TaskBoard board={board} context={context} filter={filter} disabled={disabled} actions={{
      edit: (task, launcher) => open({ kind: "edit", id: task.id }, launcher),
      chooseStatus: (task, launcher) => open({ kind: "move", task }, launcher), moveTo: move, reorder,
    }} />}
    {modal?.kind === "filter" && <FilterDialog value={filter} statuses={board?.statuses ?? []} apply={applyFilter} close={close} />}
    {modal?.kind === "statuses" && <StatusManager statuses={board?.statuses ?? []} order={order} refresh={refresh} close={close} stale={disabled} />}
    {modal?.kind === "edit" && <TaskEditor id={modal.id} statuses={board?.statuses ?? []} finish={finishEditor} />}
    {modal?.kind === "policy" && <CompletionDialog policy={modal.policy} finish={finishEditor} />}
    {modal?.kind === "move" && <MoveDialog task={modal.task} statuses={board?.statuses ?? []} busy={pending} close={close} move={status => move(modal.task, status)} />}
    {modal?.kind === "clear" && <TaskDialog title="Clear completed tasks?" onClose={close} busy={pending}>
      <p>Remove completed tasks and their subtasks, including ones hidden by filters? Saved sessions remain, but lose their task links.</p>
      <div className="tasks-actions"><button disabled={pending} data-task-initial onClick={close}>Cancel</button>
        <button disabled={pending} onClick={() => void mutate(async () => { await deleteCompleted(); return null; }, "Completed tasks cleared.")}>Confirm clear</button></div>
    </TaskDialog>}
  </main>;
}
