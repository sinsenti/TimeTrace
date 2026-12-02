import { useCallback, useEffect, useRef, useState } from "react";
import { hostedTaskWorkspace, hostedTimerWorkspace, taskManagementAvailable } from "../hosted-workspace";
import { TaskToTime } from "../task-to-time";
import { ActiveTimers } from "../active-timers";
import { aiAppliedChanged } from "../assistant/review-events";
import { PreviewNavigation } from "../preview-navigation";
import { previewLinks, previewRoutes } from "../preview-routes";
import { localDay } from "../local-day";
import { TaskWorkspace, type WorkspaceActivity } from "../task-detail/page";
import { deleteCompleted, readBoard, updateStatus, updateTask, writeError, type Board, type Policy } from "./api";
import { TaskBoard } from "./board";
import { CompletionDialog } from "./completion";
import { named, Options, TaskDialog } from "./dialog";
import { TaskEditor } from "./editor";
import { FilterDialog } from "./filter";
import { GroupedSchedule } from "./grouped-schedule";
import { activeFilter, readFilter, taskBoardHref, taskDetailsFromBoard, taskStatus, viewContext, writeFilter,
  type Context, type Filter, type Status, type Task, type View } from "./model";
import { StatusManager } from "./statuses";
import { taskTagCatalog } from "./tag-completion";
import "./page.css";

declare function saveUserSettings(settings: ReturnType<typeof getUserSettings> & { taskView: View }): void;

const compactTaskToolbar = "(max-width: 44rem)";

type Modal = { kind: "filter" | "statuses" | "clear" } | { kind: "edit"; id?: string } |
  { kind: "move"; task: Task } | { kind: "policy"; policy: Policy } |
  { kind: "schedule"; task: Task; launcher: HTMLButtonElement; openedAt: Date };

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
  const timerIdle = useRef(false);
  const [context, setContext] = useState(() => {
    const context = viewContext();
    return hostedTaskWorkspace ? { ...context, view: context.view === "outline" ? "grouped" as const : context.view, selected: null } : context;
  });
  const [{ filter, warning }, setFilter] = useState(readFilter);
  const [prefWarning, setPrefWarning] = useState("");
  const [modal, setModal] = useState<Modal>();
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [compact, setCompact] = useState(() => matchMedia(compactTaskToolbar).matches);
  const [manageOpen, setManageOpen] = useState(false);
  useEffect(() => {
    const media = matchMedia(compactTaskToolbar);
    const update = () => setCompact(matchMedia(compactTaskToolbar).matches);
    media.addEventListener("change", update);
    window.addEventListener("resize", update);
    update();
    return () => { media.removeEventListener("change", update); window.removeEventListener("resize", update); };
  }, []);
  const lock = useRef(false);
  const showingModal = useRef(false);
  showingModal.current = Boolean(modal);
  const workspace = useRef<WorkspaceActivity>(null);
  const selectionIntent = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const [detailVersion, setDetailVersion] = useState(0);
  const [outlineNotice, setOutlineNotice] = useState("");
  const current = useRef(context);
  current.current = context;
  const readBoardAndDetails = useCallback(() => {
    setDetailVersion(n => n + 1);
    return refresh();
  }, [refresh]);

  useEffect(() => {
    // The initial entry must keep its original view even after changing the saved default.
    const initial = current.current;
    history.replaceState(history.state, "", taskBoardHref(previewRoutes.tasks.preview, initial));
    const restore = () => {
      const previous = current.current;
      // In-page Back/Forward restores view/search without replacing a live inspector owner.
      const next = { ...viewContext(), selected: previous.selected };
      if (hostedTaskWorkspace && next.view === "outline") next.view = "grouped";
      if (workspace.current?.().busy && next.view !== previous.view) next.view = previous.view;
      history.replaceState(history.state, "", taskBoardHref(previewRoutes.tasks.preview, next));
      setContext(next);
    };
    const readOnReturn = () => {
      if (!lock.current && !showingModal.current && !workspace.current?.().busy) void readBoardAndDetails();
    };
    const visibility = () => { if (document.visibilityState === "visible") readOnReturn(); };
    addEventListener("popstate", restore);
    addEventListener("pageshow", readOnReturn);
    addEventListener(aiAppliedChanged, readOnReturn);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      removeEventListener("popstate", restore);
      removeEventListener("pageshow", readOnReturn);
      removeEventListener(aiAppliedChanged, readOnReturn);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [readBoardAndDetails]);

  const close = () => { if (!lock.current) setModal(undefined); };
  const disabled = state !== "ready" || pending;
  const open = (next: Modal, launcher: HTMLButtonElement) => {
    if (lock.current || workspace.current?.().busy) {
      setNotice("Wait for the inline task action to finish.");
      return;
    }
    launcher.focus({ preventScroll: true });
    setNotice(""); setModal(next);
  };
  function navigate(update: Context, mode: "pushState" | "replaceState") {
    setContext(update);
    history[mode](null, "", taskBoardHref(previewRoutes.tasks.preview, update));
  }
  function chooseView(view: View) {
    if (context.view === view) return;
    if (workspace.current?.().busy) { setOutlineNotice("Finish the current task action before changing views."); return; }
    setOutlineNotice("");
    navigate({ ...context, view }, "pushState");
    try { saveUserSettings({ ...getUserSettings(), taskView: view }); setPrefWarning(""); }
    catch { setPrefWarning("Could not save the default view in this browser."); }
  }
  function focusHierarchy(id?: string | null) {
    requestAnimationFrame(() => (document.getElementById(`outline-node-${id}`) ?? document.getElementById("outline-hierarchy"))?.focus());
  }
  async function selectOutline(id: string | null) {
    const intent = ++selectionIntent.current;
    if (id === current.current.selected) { heading.current?.focus(); return; }
    const activity = workspace.current?.();
    if (activity?.busy || showingModal.current || lock.current) {
      setOutlineNotice("Wait for the current task action before changing or closing the inspector.");
      return;
    }
    if (activity?.dirty && !await window.appDialogs?.confirm({
      title: "Change task selection?", message: "Discard unsaved edits in the inline inspector?",
      confirmLabel: "Discard changes", cancelLabel: "Cancel", danger: true,
    })) return;
    if (intent !== selectionIntent.current || workspace.current?.().busy || lock.current || showingModal.current) return;
    const previous = current.current.selected;
    setOutlineNotice("");
    navigate({ ...current.current, selected: id }, "replaceState");
    if (id) requestAnimationFrame(() => heading.current?.focus());
    else focusHierarchy(previous);
  }
  function applyFilter(value: Filter) {
    let warning = "";
    try { writeFilter(value); }
    catch { warning = "Could not save in this browser. Filters apply for this visit only."; }
    setFilter({ filter: value, warning }); close();
  }
  function finishEditor(message?: string, policy?: Policy | null) {
    setModal(policy ? { kind: "policy", policy } : undefined);
    if (message) { setNotice(message); void readBoardAndDetails(); }
  }
  async function mutate(write: () => Promise<Policy | null | undefined>, success: string) {
    if (lock.current || disabled || workspace.current?.().busy) return;
    lock.current = true;
    setPending(true); setNotice("Saving…");
    try {
      const policy = await write();
      setModal(policy ? { kind: "policy", policy } : undefined);
      setNotice(success);
    } catch (e) { setModal(undefined); setNotice(writeError(e)); }
    finally {
      await readBoardAndDetails();
      lock.current = false; setPending(false);
    }
  }
  const move = (task: Task, status: Status) => void mutate(async () => (await updateTask(task.id, { status: status.name }, task.workspaceRevision)).completion_policy, "Task status saved.");
  async function order(ids: string[]) {
    if (lock.current || !board || disabled || workspace.current?.().busy) throw new Error("Refresh task statuses or finish the inline task action before trying again.");
    const byId = new Map(board.statuses.map(status => [status.id, status]));
    if (ids.length !== byId.size || new Set(ids).size !== ids.length || ids.some(id => !byId.has(id))) return;
    lock.current = true;
    setPending(true); setNotice("Saving order…");
    let acknowledged = 0;
    let revision = board.workspaceRevision;
    try {
      for (const [position, id] of ids.entries()) {
        if (byId.get(id)?.position === position) continue;
        revision = (await updateStatus(id, { position }, revision)).workspaceRevision;
        acknowledged++;
      }
    } catch (e) {
      await readBoardAndDetails();
      throw new Error(`Order write stopped after ${acknowledged} confirmed changes. ${writeError(e)} No writes will be replayed.`);
    } finally { lock.current = false; setPending(false); }
    if (!await readBoardAndDetails()) throw new Error("Order saved. Refresh failed. Retry reads only.");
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

  const filters = <div key="filters" className="tasks-actions tasks-toolbar-filters">
    <label>View<select id="tasks-view" value={context.view} onChange={event => chooseView(event.target.value as View)}>
      <Options current={context.view} values={hostedTaskWorkspace ? [["kanban", "Kanban"], ["grouped", "Grouped list"]] : [["kanban", "Kanban"], ["grouped", "Grouped list"], ["outline", "Outline"]]} />
    </select></label>
    <label className="tasks-toolbar-search"><span className="tasks-sr">Search tasks</span><input type="search" value={context.q} placeholder="Search tasks or tags"
      onChange={event => navigate({ ...context, q: event.target.value }, "replaceState")} /></label>
    <button className={activeFilter(filter) ? "tasks-filter-active" : undefined} onClick={event => open({ kind: "filter" }, event.currentTarget)}>{activeFilter(filter) ? "Filter · ON" : "Filter"}</button>
  </div>;
  const create = <button key="create" className="tasks-primary" disabled={disabled}
    onClick={event => open({ kind: "edit" }, event.currentTarget)}>Create task</button>;
  const options = <details key="options" className="tasks-toolbar-options" open={!compact || manageOpen}
    onToggle={event => { if (compact) setManageOpen(event.currentTarget.open); }}>
    <summary>Manage tasks</summary>
    <div className="tasks-actions tasks-toolbar-option-buttons">
      <button onClick={event => open({ kind: "statuses" }, event.currentTarget)}>Statuses Config</button>
      {!hostedTaskWorkspace && <button className="tasks-urgent" disabled={disabled} onClick={event => open({ kind: "clear" }, event.currentTarget)}>Clear Completed</button>}
    </div>
  </details>;
  const management = <div key="management" className="tasks-actions tasks-toolbar-manage">
    {!taskManagementAvailable ? create : compact ? [create, options] : [options, create]}
  </div>;
  return <main className={`tasks-page tasks-page--${context.view}`}>
    <PreviewNavigation page="tasks" links={previewLinks("tasks", localDay())} />
    <section className="tasks-toolbar" aria-label="Task controls">
      <div className="tasks-toolbar-row">
        <p className="tasks-toolbar-hint">{hostedTaskWorkspace ? taskManagementAvailable ? "Local PostgreSQL qualification: manage tasks, subtasks, tags and statuses. Deletion of tasks with saved history or unfinished work is unavailable. Native plans, reviews and supported Preferences are available in Calendar, Agenda, Revision and Preferences; recurrence edits remain unavailable." : "Local PostgreSQL qualification: create tasks and reopen saved values. Task management is unavailable." : "Plan work, then open a task for details."}</p>
        {compact ? [management, filters] : [filters, management]}
      </div>
      {(warning || prefWarning) && <p role="status">{[warning, prefWarning].filter(Boolean).join(" ")}</p>}
      {notice && <p role="status">{notice}</p>}
      {state === "loading" && <p role="status">Loading tasks…</p>}
      {state === "failed" && <div className="read-error"><p role="alert">Task refresh failed.{board && " Showing the last saved snapshot; editing is paused."}</p>
        <button onClick={() => void readBoardAndDetails()}>Retry task read</button></div>}
    </section>
    {hostedTimerWorkspace && <>
      <TaskToTime shortcuts={null} idleValue={timerIdle} />
      <ActiveTimers shortcuts={null} holdPlanActions={false} onTimerPlanChanged={() => {}} />
    </>}
    <div className={`tasks-workspace${context.view === "outline" ? " tasks-outline-workspace" : ""}`}>
      {board && <TaskBoard board={board} context={context} filter={filter} disabled={disabled} selectOutline={selectOutline} actions={{
        edit: (task, launcher) => open({ kind: "edit", id: task.id }, launcher),
        chooseStatus: (task, launcher) => open({ kind: "move", task }, launcher),
        schedule: (task, launcher) => open({ kind: "schedule", task, launcher, openedAt: new Date() }, launcher),
        moveTo: move, reorder,
      }} />}
      <aside className="tasks-outline-inspector tasks-outline-rail" aria-label="Inline task inspector" hidden={context.view !== "outline"}>
        <div className="tasks-outline-header">
          <h2 tabIndex={-1} ref={heading}>Task inspector</h2>
          {context.selected && <div className="tasks-actions">
            <a className="tasks-action-link" href={taskDetailsFromBoard(context.selected, context)} target="_blank" rel="noopener">Open full Task details (new tab)</a>
            <button type="button" onClick={() => void selectOutline(null)}>Close inspector</button>
          </div>}
        </div>
        <div className="tasks-outline-body">
          {outlineNotice && <p role="status">{outlineNotice}</p>}
          {context.selected ? <>
            <div className="tasks-actions tasks-inspector-support">
              <button type="button" onClick={() => focusHierarchy(context.selected)}>Back to hierarchy</button>
            </div>
            <TaskWorkspace key={context.selected} id={context.selected}
              returnTo={taskBoardHref(previewRoutes.tasks.preview, context)} inline={{
                activity: workspace, readVersion: detailVersion, boardBusy: Boolean(modal) || pending,
                select: id => void selectOutline(id), changed: () => void refresh(),
                deleted: () => {
                  setNotice("Task deleted. Saved history was not erased.");
                  navigate({ ...current.current, selected: null }, "replaceState");
                  focusHierarchy();
                },
              }} />
          </> : <p className="tasks-inspector-empty">Select a task to view and edit its properties, hierarchy and history.</p>}
        </div>
      </aside>
    </div>
    {modal?.kind === "filter" && <FilterDialog value={filter} statuses={board?.statuses ?? []} apply={applyFilter} close={close} />}
    {modal?.kind === "statuses" && <StatusManager statuses={board?.statuses ?? []} revision={board?.workspaceRevision} order={order} refresh={readBoardAndDetails} close={close} stale={disabled} />}
    {modal?.kind === "schedule" && board && <GroupedSchedule task={modal.task} launcher={modal.launcher} openedAt={modal.openedAt}
      tasks={board.tasks} statuses={board.statuses} close={close} changed={readBoardAndDetails} />}
    {modal?.kind === "edit" && <TaskEditor id={modal.id} statuses={board?.statuses ?? []}
      knownTags={taskTagCatalog(board?.tasks ?? [])} tasks={board?.tasks} revision={board?.workspaceRevision} finish={finishEditor} readOnly={!taskManagementAvailable && Boolean(modal.id)} />}
    {modal?.kind === "policy" && <CompletionDialog policy={modal.policy} finish={finishEditor} />}
    {modal?.kind === "move" && <MoveDialog task={modal.task} statuses={board?.statuses ?? []} busy={pending} close={close} move={status => move(modal.task, status)} />}
    {modal?.kind === "clear" && <TaskDialog title="Clear completed tasks?" onClose={close} busy={pending}>
      <p>Remove completed tasks and their subtasks, including ones hidden by filters? Saved sessions remain, but lose their task links.</p>
      <div className="tasks-actions"><button disabled={pending} data-task-initial onClick={close}>Cancel</button>
        <button disabled={pending} onClick={() => void mutate(async () => { await deleteCompleted(); return null; }, "Completed tasks cleared.")}>Confirm clear</button></div>
    </TaskDialog>}
  </main>;
}
