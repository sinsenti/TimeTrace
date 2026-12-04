import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { localDay } from "../local-day";
import { hostedNativePlanning, hostedTaskWorkspace, taskManagementAvailable } from "../hosted-workspace";
import { clearSchedule, deleteTask, readDeletionTarget, staleTaskRevision, uncertain as unconfirmed, updateTask, writeError } from "../tasks/api";
import { usePlanDepartureGuard } from "../plan-shared";
import { PreviewNavigation } from "../preview-navigation";
import { pageHref, previewLinks, previewRoutes } from "../preview-routes";
import { taskDetailContext } from "./context";
import { addChild, readDetail, type Stats, type TaskUpdate, type Node, type Policy } from "./data";
import { Completion } from "./completion";
import { ChildEditor, descendantCompletion, Hierarchy, Parent, type CreateIntent } from "./hierarchy";
import { Properties } from "./properties";
import { Postmortem } from "./review";
import { Schedule } from "./schedule";
import "./style.css";

const confirm = (title: string, message: string, confirmLabel: string) =>
  window.appDialogs?.confirm({ title, message, confirmLabel, cancelLabel: "Cancel", danger: true }) ?? Promise.resolve(false);

function accountingHours(value: number | null, suffix = "") {
  return value == null ? "Unbounded" : `${value} h${value < 0 ? suffix : ""}`;
}

function Accounting({ stats, focus, statusColor, completion }: {
  stats: Stats; focus: Ref<HTMLHeadingElement>; statusColor?: string; completion: ReturnType<typeof descendantCompletion>;
}) {
  const task = stats.task;
  return <section className="panel td-panel td-summary" aria-labelledby="details-title">
    <header className="td-summary-header">
      <div><p className="td-kicker">Task details</p><h2 id="details-title" ref={focus} tabIndex={-1}>{task.title}</h2></div>
      <div className="td-badges">
        <span className="td-badge td-status">
          {statusColor && /^#[\da-f]{3,8}$/i.test(statusColor) && <span className="td-status-dot" aria-hidden="true" style={{ backgroundColor: statusColor }} />}
          {task.status}
        </span>
        <span className="td-badge td-priority"><span className="td-sr">Priority </span>{task.priority || "-"}</span>
      </div>
    </header>
    <p className="td-mobile-only td-breakdown-label">Task time breakdown · Own task only</p>
    <dl className="td-accounting">
      <div><dt>{task.is_recurring ? "Estimate per occurrence" : "Estimate"}</dt><dd>{task.estimated_minutes == null ? "—" : `${task.estimated_minutes} min`}</dd></div>
      <div><dt>Logged</dt><dd className="td-logged">{stats.logged_hours} h</dd></div>
      <div><dt>Logged / estimate</dt><dd>{stats.progress_pct == null ? "N/A" : `${stats.progress_pct}%`}</dd></div>
      <div><dt>Scheduled ahead</dt><dd>{stats.scheduled_hours} h</dd></div>
      <div><dt>Remaining</dt><dd>{accountingHours(stats.remaining_hours, " (over estimate)")}</dd></div>
      {!stats.is_unbounded && <div><dt>Unscheduled</dt><dd>{accountingHours(stats.unscheduled_hours, " (overallocated)")}</dd></div>}
      {completion.total > 0 && <div className="td-subtask-completion"><dt id="td-subtask-progress">Subtasks completion</dt>
        <dd>{completion.completed} of {completion.total} descendants complete</dd></div>}
    </dl>
    {completion.total > 0 && <progress className="td-progress" aria-labelledby="td-subtask-progress" max={completion.total} value={completion.completed} />}
    <p className="td-summary-context">{task.category} · Task {task.id.slice(-8)}</p>
  </section>;
}

const taskSections = [["details-title", "Summary"], ["task-properties", "Properties"], ["task-hierarchy", "Subtasks"],
  ["task-history", "History"], ["td-postmortem", "Review"]] as const;

function requestedSection() {
  try {
    const id = decodeURIComponent(location.hash.slice(1));
    return taskSections.find(([section]) => section === id)?.[0];
  } catch { return undefined; }
}

function SectionJumps() {
  return <nav className="td-section-jumps" aria-label="Task sections">
    {taskSections.filter(([id]) => taskManagementAvailable || (id !== "task-properties" && id !== "task-hierarchy")).map(([id, label]) =>
      <a key={id} href={`#${id}`} onClick={() => document.getElementById(id)?.focus({ preventScroll: true })}>{label}</a>)}
  </nav>;
}

function History({ stats }: { stats: Stats }) {
  const timeZone = hostedNativePlanning ? getUserSettings().reportingTimezone : undefined;
  const clock = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  return <section className="panel td-panel" aria-labelledby="task-history">
    <h2 id="task-history" tabIndex={-1}>Own session history</h2>
    <p>Only rows linked directly to this task, not its descendants or projected occurrences. Not every row represents performed work.</p>
    {stats.sessions.length === 0 ? <p>No own history.</p> : <ul className="td-history">{stats.sessions.map(row => {
      const parsed = row.start_time ? new Date(row.start_time) : null;
      const start = parsed && Number.isFinite(+parsed) ? parsed : null;
      const parts = start && Object.fromEntries(clock.formatToParts(start).map(({ type, value }) => [type, value]));
      // Agenda excludes points exactly at midnight, not positive intervals or points just after it.
      // Task stats serialize both endpoints as UTC ISO strings; compare before Date truncates microseconds.
      const isMidnightPoint = parts && parts.hour === "00" && parts.minute === "00" && parts.second === "00" &&
        row.start_time === row.end_time && !/\.\d*[1-9]/.test(row.start_time ?? "");
      const href = parts && pageHref(previewRoutes.agenda.preview, {
        date: `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}`, ...(!isMidnightPoint && { entry: row.id }),
      });
      return <li key={row.id}>
        <strong>{start ? start.toLocaleString(undefined, { timeZone }) : "Start unavailable"}</strong> · {row.duration_seconds == null ? "Open / duration unavailable" : `${Math.round(row.duration_seconds / 6) / 10} min`}
        {row.kind === "legacy_uncertain" && " · Legacy (uncertain)"}
        {row.notes && <p className="td-note">{row.notes}</p>}{row.tags && <p>{row.tags}</p>}
        {(!hostedTaskWorkspace || hostedNativePlanning) && href && <a href={href} target="_blank" rel="noopener">{isMidnightPoint ? "Open Agenda day" : "Open exact entry in Agenda"}<span className="td-sr"> · {row.id.slice(-8)} (new tab)</span></a>}
      </li>;
    })}</ul>}
  </section>;
}

export type WorkspaceActivity = () => { dirty: boolean; busy: boolean };

export function TaskWorkspace({ id, returnTo, inline }: {
  id: string; returnTo: string;
  inline?: {
    activity: Ref<WorkspaceActivity>;
    boardBusy: boolean;
    readVersion: number;
    changed: () => void;
    deleted: (notice: string) => void;
    select: (id: string) => void;
  };
}) {
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof readDetail>>>();
  const [readState, setReadState] = useState<"loading" | "ready" | "failed">("loading");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [recovery, setRecovery] = useState<"check" | "review">();
  const [deleteTarget, setDeleteTarget] = useState<string>();
  const [deleteReadFailed, setDeleteReadFailed] = useState(false);
  const uncertain = Boolean(recovery);
  const [stale, setStale] = useState(false);
  const [policy, setPolicy] = useState<{ result: Policy; launcher: HTMLButtonElement }>();
  const [child, setChild] = useState<CreateIntent>();
  const [schedule, setSchedule] = useState<HTMLButtonElement>();
  const [propertiesDirty, setPropertiesDirty] = useState(false);
  const [review, setReview] = useState({ dirty: false, pending: false });
  const request = useRef<AbortController>(null);
  const writing = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const coldSection = useRef(inline ? undefined : requestedSection());
  useLayoutEffect(() => {
    const section = coldSection.current;
    if (!section) return;
    if (snapshot) {
      coldSection.current = undefined;
      const active = document.activeElement;
      if (requestedSection() !== section || (active !== document.body && active !== document.documentElement && active !== refreshButton.current)) return;
      const target = document.getElementById(section);
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "start", behavior: "instant" });
      return;
    }
    function yieldToInteraction(event: Event) {
      // Retry explicitly requests the still-pending section; other interaction owns focus/scroll.
      const retry = readState === "failed" && event.target instanceof Element && refreshButton.current?.contains(event.target);
      if (retry && (event.type === "pointerdown" || event.type === "touchstart" || event.type === "click" || event.type === "focusin" ||
        (event.type === "keydown" && ["Enter", " "].includes((event as KeyboardEvent).key)))) return;
      coldSection.current = undefined;
    }
    const events = ["pointerdown", "click", "keydown", "wheel", "touchstart", "focusin", "hashchange"] as const;
    events.forEach(event => window.addEventListener(event, yieldToInteraction, true));
    return () => events.forEach(event => window.removeEventListener(event, yieldToInteraction, true));
  }, [snapshot, readState]);
  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setReadState("loading");
    try {
      const fresh = await readDetail(id, controller.signal);
      if (controller.signal.aborted) return false;
      setSnapshot(fresh);
      setStale(false);
      setReadState("ready");
      return true;
    } catch {
      if (!controller.signal.aborted) setReadState("failed");
      return false;
    }
  }, [id]);
  const readVersion = inline?.readVersion;
  useEffect(() => {
    void refresh();
    return () => request.current?.abort();
  }, [refresh, readVersion]);
  usePlanDepartureGuard(pending || (hostedTaskWorkspace && uncertain));

  useImperativeHandle(inline?.activity, () => () => ({
    dirty: propertiesDirty || review.dirty || (hostedTaskWorkspace && uncertain),
    busy: writing.current || pending || review.pending || !!policy || !!child || !!schedule,
  }), [propertiesDirty, review, pending, policy, child, schedule, uncertain]);

  const revision = snapshot?.board?.workspaceRevision;
  const blocked = readState !== "ready" || pending || review.pending || uncertain || stale || !!policy || !!child || !!schedule || !!inline?.boardBusy;
  async function mutate<T>(action: () => Promise<T>, accepted: (result: T) => string, refreshAfter = true, deleting?: string) {
    if (!taskManagementAvailable || writing.current || uncertain || stale || readState !== "ready" || review.pending || inline?.boardBusy) return;
    writing.current = true;
    setPending(true);
    setNotice("Saving…");
    try {
      const result = await action();
      setNotice(accepted(result));
      if (refreshAfter) void refresh();
      inline?.changed();
      return result;
    } catch (error) {
      if (!unconfirmed(error)) {
        if (staleTaskRevision(error)) {
          setStale(true);
          setNotice("Saved workspace changed. Refresh task to read saved values without discarding your draft.");
        } else setNotice(writeError(error));
      } else {
        setDeleteTarget(deleting);
        setRecovery("check");
        setNotice("Write not confirmed. Check the saved task and its schedules before allowing another write. Nothing will be replayed.");
      }
    } finally {
      writing.current = false;
      setPending(false);
    }
  }
  function update(target: string, body: TaskUpdate, launcher: HTMLButtonElement | null) {
    return mutate(() => updateTask(target, body, revision), result => {
      // Adopt confirmed task/display data before requesting any fallible follow-up reads.
      setSnapshot(old => old && ({ ...old, ...(target === id
        ? { stats: { ...old.stats, task: result } }
        : { tree: replaceNode(old.tree, target, result.title, result.status) }) }));
      if (result.completion_policy) setPolicy({ result: result.completion_policy, launcher: launcher ?? refreshButton.current! });
      return "Task saved. Refresh reads only; it does not resubmit changes.";
    });
  }
  async function remove(target: Pick<Node, "id" | "title">) {
    const consequence = hostedTaskWorkspace
      ? "Saved plans, recorded work, reviews, recurrence and unfinished timers can block deletion. No history or links will be detached."
      : "Saved history is kept without those task links, and saved plans are detached.";
    if (blocked || !await confirm("Delete task?", `Delete “${target.title}” and its descendants? ${consequence}`, "Delete task")) return;
    await mutate(() => deleteTask(target.id, revision), () =>
      finishDeletion(target.id, "Task deleted. Saved history was not erased."), target.id !== id, target.id);
  }

  function finishDeletion(target: string, message: string) {
    if (target === id) {
      request.current?.abort();
      setSnapshot(undefined);
      setReadState("failed");
      inline?.deleted(message);
    } else heading.current?.focus();
    return message;
  }

  async function checkSavedTask() {
    if (writing.current) return;
    if (!deleteTarget) {
      if (await refresh()) setRecovery("review");
      return;
    }
    writing.current = true;
    setPending(true);
    setDeleteReadFailed(false);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const target = await readDeletionTarget(deleteTarget, controller.signal);
      if (controller.signal.aborted) return;
      if (target) {
        if (await refresh()) setRecovery("review");
        return;
      }
      setRecovery(undefined);
      setDeleteTarget(undefined);
      setNotice(finishDeletion(deleteTarget, "The exact task no longer exists. No write was repeated."));
      if (deleteTarget !== id) void refresh();
      inline?.changed();
    } catch {
      if (!controller.signal.aborted) setDeleteReadFailed(true);
    } finally {
      writing.current = false;
      setPending(false);
    }
  }

  const ready = snapshot?.stats;
  const task = ready?.task;
  const day = task?.assigned_date?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] || localDay();
  const isCompleted = (label: string) => snapshot?.statuses.find(row => row.name === label)?.is_completed
    ?? /^(done|completed)$/i.test(label);
  const Surface = inline ? "div" : "main";
  return <>
    {!inline && <PreviewNavigation page="taskDetail" links={previewLinks("taskDetail", day,
      { calendar: pageHref(previewRoutes.calendar.preview, { date: day, view: "timeGridDay", task: id }) })} />}
    <Surface className={inline ? "td-root td-inline" : "preview-page-frame preview-centered-content td-root"}>
      {!inline && <nav className="td-return" aria-label="Task context"><a href={returnTo}>Return to source</a></nav>}
      {notice && <p role="status">{notice}</p>}
      {readState === "loading" && <p role="status">{snapshot ? "Refreshing task…" : "Loading exact task…"}</p>}
      {readState === "failed" && <p role="alert">{snapshot ? "Refresh unavailable. Last saved details and drafts were kept. Checking again only reads." : "This exact task is unavailable or was deleted."}</p>}
      {uncertain && <section className="panel td-panel" aria-label="Check unconfirmed task change">
        <p>Inspect the saved values and schedules. Readback cannot recover a lost completion prompt or prove which client wrote the values.</p>
        {deleteReadFailed && <p role="alert">Task read unavailable. Last saved details and drafts were kept. No deletion was retried.</p>}
        {recovery === "review" && readState === "ready" ? <>
          <p role="status">Saved task read back. Compare it with your draft before allowing a new action.</p>
          <button type="button" onClick={() => {
            setRecovery(undefined);
            setDeleteTarget(undefined);
            setNotice("Saved values reviewed. No write was repeated.");
          }}>Allow new actions</button>
        </> : <button type="button" disabled={readState === "loading" || pending || !!policy || !!child}
          onClick={() => void checkSavedTask()}>Check saved task</button>}
      </section>}
      {ready && snapshot && task && <>
        {task.parent_id && <Parent key={task.parent_id} id={task.parent_id} returnTo={returnTo} newTab={Boolean(inline)} />}
        <Accounting stats={ready} focus={heading} statusColor={snapshot.statuses.find(row => row.name === task.status)?.color}
          completion={descendantCompletion(snapshot.tree, isCompleted)} />
        {!inline && <SectionJumps />}
        <p className="td-accounting-note">Own-task totals only. Logged counts closed session rows ended by the measurement time. Scheduled ahead includes future closed rows and saved plans. Open or straddling rows, running timers and virtual occurrences are excluded. These totals do not certify individual legacy rows as performed work.</p>
      </>}
      <div className="td-actions td-context-actions">
        {task && !hostedTaskWorkspace && <>
          <button type="button" disabled={blocked} onClick={e => setSchedule(e.currentTarget)}>Schedule session</button>
          <a href={pageHref(previewRoutes.calendar.preview, { date: day, view: "timeGridDay", task: id })}
            target="_blank" rel="noopener">Task schedule in Calendar (new tab)</a>
        </>}
        {!uncertain && <button type="button" ref={refreshButton} disabled={pending || review.pending || readState === "loading" || !!policy || !!child || !!schedule || !!inline?.boardBusy}
          onClick={async () => {
            if (await refresh() && stale) setNotice("Saved task refreshed. Your draft was kept.");
          }}>{readState === "failed" ? "Retry refresh" : "Refresh task"}</button>}
      </div>
      {ready && snapshot && task && <>
        {!taskManagementAvailable ? <section className="panel td-panel" aria-label="Saved task properties">
          <h2>Saved task properties</h2><p>{task.description || "No description provided"}</p>
          <p>{task.tags}</p><p>Task properties are read only in this hosted workspace.</p>
        </section> : <Properties task={task} statuses={snapshot.statuses} parentChoices={snapshot.board?.tasks}
          blocked={blocked} checking={recovery === "review"} onDirty={setPropertiesDirty}
          submit={(body, launcher) => update(id, body, launcher)} />}
        {taskManagementAvailable && <Hierarchy root={snapshot.tree} mobileCompletion={!inline ? descendantCompletion(snapshot.tree, isCompleted) : undefined}
          actions={{ blocked, isCompleted, returnTo, select: inline?.select,
          add: (parent, launcher) => setChild({ parent, launcher }), remove: node => void remove(node),
          toggle: (node, launcher) => void update(node.id, { status: isCompleted(node.status)
            ? snapshot.statuses.find(row => !row.is_completed && !row.is_scheduled_trigger)?.name ?? "To Do"
            : snapshot.statuses.find(row => row.is_completed)?.name ?? "Done" }, launcher) }} />}
        <History stats={ready} />
        <Postmortem stats={ready} blocked={blocked} onActivity={setReview} />
        {taskManagementAvailable && <section className="panel td-panel" aria-label="Delete task"><button className="td-danger" type="button" disabled={blocked} onClick={() => void remove(task)}>Delete task</button></section>}
        {schedule && <Schedule task={task} launcher={schedule} close={() => setSchedule(undefined)} refresh={() => { void refresh(); inline?.changed(); }} />}
        {child && <ChildEditor intent={child} statuses={snapshot.statuses} pending={pending} blocked={pending || uncertain || stale || readState !== "ready"} close={() => setChild(undefined)}
          submit={async body => Boolean(await mutate(() => addChild(child.parent.id, { ...body, category: child.parent.category }, revision),
            saved => {
              setSnapshot(old => old && ({ ...old, tree: appendNode(old.tree, child.parent.id, { ...saved, subtasks: [] }) }));
              return `Subtask saved · ${saved.id.slice(-8)}.`;
            }))} />}
        {policy && <Completion policy={policy.result} launcher={policy.launcher} pending={pending} keep={() => {
          setPolicy(undefined);
          setNotice(uncertain ? "The schedule clear was not confirmed. Check saved schedules before starting another action."
            : stale ? "The schedule changed. Nothing was cleared by this attempt. Refresh task to read the current schedule."
            : "Schedules kept. The task status remains saved.");
        }} clear={async (ids, include) => {
          if (writing.current) return;
          writing.current = true;
          setPending(true);
          try {
            const { deleted_count: count } = await clearSchedule(policy.result.task_id,
              { session_ids: ids, include_subtasks: include }, policy.result.workspaceRevision);
            setPolicy(undefined);
            setNotice(`Cleared ${count} future ${count === 1 ? "session" : "sessions"}. Task status remains saved.`);
            void refresh();
            inline?.changed();
          } catch (error) {
            const rejected = !unconfirmed(error);
            const stalePolicy = staleTaskRevision(error);
            if (stalePolicy) setStale(true);
            else if (!rejected) setRecovery("check");
            return { error: rejected ? writeError(error) : "Clear not confirmed. Check Calendar before any further action. This clear cannot be repeated here.", uncertain: !rejected || stalePolicy };
          } finally { writing.current = false; setPending(false); }
        }} />}
      </>}
    </Surface>
  </>;
}

function replaceNode(node: Node, id: string, title: string, status: string): Node {
  return node.id === id ? { ...node, title, status } : { ...node, subtasks: node.subtasks.map(child => replaceNode(child, id, title, status)) };
}

function appendNode(node: Node, parent: string, child: Node): Node {
  if (node.id === parent) return { ...node, subtasks: [...node.subtasks, child] };
  return { ...node, subtasks: node.subtasks.map(node => appendNode(node, parent, child)) };
}

export default function TaskDetailPage() {
  const context = taskDetailContext(location.href);
  if (context.id) return <TaskWorkspace key={context.id} {...context} id={context.id} />;
  return <><PreviewNavigation page="taskDetail" links={previewLinks("taskDetail", localDay())} />
    <main className="preview-page-frame preview-centered-content td-root"><p role="alert">Open Task details from a task link with an exact task ID.</p><a href={context.returnTo}>Return to source</a></main></>;
}
