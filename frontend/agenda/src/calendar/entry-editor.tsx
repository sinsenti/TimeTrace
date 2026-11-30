import { useRef, useState, type FormEvent } from "react";
import { findPlanTasks, PlanRequestError, unconfirmed } from "../plan-api";
import { PlanDialog, PlanTimeField, usePlanDepartureGuard } from "../plan-shared";
import { planEndpoint, planInputTime, planInterval } from "../plan-times";
import { useRead } from "../use-read";
import type { CalendarPosition } from "./data";
import { deleteLegacy, legacyRecurring, updateLegacy, updateSchedule, type DeleteScope, type EditableEntry, type LegacyEntry } from "./mutations";

import type { ProposedTime } from "./entry-gesture";
import { CalendarTagsField, CalendarTimeControls, submitCalendarDraft } from "./draft-fields";

export type WriteReview = { row: EditableEntry; attempt: string; message: string };
type Failed = (review: WriteReview) => void;

function requiresReview(error: unknown) {
  return unconfirmed(error) || (error instanceof PlanRequestError && [404, 409].includes(error.status));
}

function LegacyTaskPicker({ choose }: { choose: (id: string | null, title: string) => void }) {
  const [query, setQuery] = useState("");
  const { read, retry } = useRead(findPlanTasks, query.trim(), 200);
  return <div>
    <label>Find a task<input type="search" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} /></label>
    <button type="button" onClick={() => choose(null, "No task")}>Clear task association</button>
    {read.status === "loading" && <p role="status">Loading tasks…</p>}
    {read.status === "failed" && <p role="alert">Could not load tasks. <button type="button" onClick={retry}>Retry</button></p>}
    {read.status === "ready" && <ul aria-label="Task choices">{read.data.suggestions.map(task => <li key={task.id}>
      <button type="button" onClick={() => choose(task.id, task.title)}>{task.title}{task.parent_title && ` · ${task.parent_title}`} · {task.id.slice(-8)}</button>
    </li>)}</ul>}
  </div>;
}

function ScopeUnavailable({ failed, retry }: { failed: boolean; retry: () => void }) {
  return failed ? <p role="alert">Could not verify task recurrence. No change was sent.
    <button type="button" onClick={retry}>Retry recurrence lookup</button></p> : <p role="status">Checking task recurrence…</p>;
}

export function CalendarEntryEditor({ row, title, taskTitle, launcher, close, saved, hold, proposal }: {
  row: EditableEntry; title: string; taskTitle: string; launcher: HTMLElement; close: () => void;
  proposal?: ProposedTime;
  saved: (entry: CalendarPosition) => void; hold: Failed;
}) {
  const baseline = { start: planInputTime(row.start_time), end: row.end_time ? planInputTime(row.end_time) : "" };
  const [start, setStart] = useState(() => proposal ? planInputTime(proposal.start) : baseline.start);
  const [end, setEnd] = useState(() => proposal ? (proposal.end ? planInputTime(proposal.end) : "") : baseline.end);
  const [notes, setNotes] = useState(row.notes ?? "");
  const [tags, setTags] = useState(row.tags);
  const [task, setTask] = useState({ id: row.task_id ?? null, title: taskTitle });
  const [picker, setPicker] = useState(false);
  const [scope, setScope] = useState<"only_this" | "all_future">("only_this");
  const [discard, setDiscard] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const legacy = row.kind === "legacy_uncertain";
  const at = (value: string) => value.length === 16 ? `${value}:00` : value;
  // Matching wall times can still refer to different instants in a repeated hour.
  const moved = at(start) !== baseline.start || Boolean(proposal && at(start) === planInputTime(proposal.start) &&
    proposal.start !== row.start_time);
  const resized = at(end) !== baseline.end || Boolean(proposal?.end && at(end) === planInputTime(proposal.end) &&
    proposal.end !== row.end_time);
  const metadataChanged = notes !== (row.notes ?? "") || tags !== row.tags || task.id !== (row.task_id ?? null);
  const dirty = moved || resized || metadataChanged;
  const scopeEligible = resized && !moved && !metadataChanged;
  const lookupTask = legacy && scopeEligible && !row.series_task_id ? row.task_id ?? "" : "";
  const { read, retry } = useRead(legacyRecurring, lookupTask);
  const scopeUnknown = Boolean(lookupTask) && read.status !== "ready";
  const series = legacy ? Boolean(row.series_task_id || (lookupTask && read.status === "ready" && read.data))
    : Boolean(row.is_virtual || (row.series_task_id && row.series_task_id === row.task_id));
  const scopedResize = scopeEligible && series;
  usePlanDepartureGuard(dirty || pending);

  function cancel() {
    if (lock.current) return;
    if (discard) setDiscard(false);
    else if (dirty) setDiscard(true);
    else close();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!dirty || lock.current || discard || scopeUnknown) return;
    const chosen = scopedResize ? scope : "only_this";
    let from: string, to: string | null;
    try {
      from = planEndpoint(start, proposal && at(start) === planInputTime(proposal.start) ? proposal.start : row.start_time);
      to = end ? planEndpoint(end, proposal?.end && at(end) === planInputTime(proposal.end) ? proposal.end : row.end_time ?? undefined) : null;
      if (to && Date.parse(to) <= Date.parse(from)) throw Error("End must be after Start.");
      if (!legacy && !to) throw Error("A scheduled session needs an end.");
    } catch (failure) { setError((failure as Error).message); return; }
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const entry = row.kind === "scheduled_session" ? await updateSchedule(row, from, to!, chosen)
        : await updateLegacy(row, {
          ...(moved || chosen === "all_future" ? { start_time: from } : {}),
          ...(resized ? { end_time: to } : {}),
          ...(task.id !== row.task_id ? { task_id: task.id } : {}),
          ...(tags !== row.tags ? { tags } : {}),
          ...(notes !== (row.notes ?? "") ? { notes } : {}),
        }, chosen);
      saved(entry);
      close();
    } catch (failure) {
      if (requiresReview(failure)) {
        hold({ row, attempt: `Edit: ${to ? planInterval(from, to) : "interval with no saved end"}${chosen === "all_future" ? " · All future occurrences" : ""}.`,
          message: unconfirmed(failure) ? "Save not confirmed." : (failure as Error).message });
        close();
      } else setError((failure as Error).message);
    } finally { lock.current = false; setPending(false); }
  }

  return <PlanDialog launcher={launcher} title={legacy ? "Edit uncertain legacy entry" : "Edit current schedule"} cancel={cancel}>
    <h3>{title}</h3>
    {proposal && <p>Review the new times. Nothing has changed yet.</p>}
    {legacy ? <p>This edits uncertain legacy history. It does not confirm or create actual work.</p> : <>
      <p>{row.is_virtual ? "Original plan (provisional)" : "Original plan"}: {planInterval(row.original_start, row.original_end)}.</p>
      <p>Changing the current schedule does not change the original plan or recorded work.</p>
    </>}
    {discard ? <div className="plan-actions">
      <p>Discard unsaved changes?</p>
      <button type="button" autoFocus onClick={() => setDiscard(false)}>Keep editing</button>
      <button type="button" onClick={close}>Discard changes</button>
    </div> : <form onSubmit={submit} onKeyDown={submitCalendarDraft}>
      <fieldset disabled={pending}>
        <div className="plan-times">
          <PlanTimeField label="Start" value={start} change={value => { setStart(value); setScope("only_this"); }} />
          <label>End<input type="datetime-local" step="1" required={!legacy || Boolean(row.end_time)} value={end}
            onChange={e => { setEnd(e.currentTarget.value); setScope("only_this"); }} /></label>
        </div>
        <CalendarTimeControls start={start} end={end} update={(from, to) => { setStart(from); setEnd(to); setScope("only_this"); }} />
        {scopeUnknown && <ScopeUnavailable failed={read.status === "failed"} retry={retry} />}
        {scopedResize && <fieldset className="plan-scope">
          <legend>Duration change scope</legend>
          <label><input type="radio" name="calendar-resize-scope" checked={scope === "only_this"} onChange={() => setScope("only_this")} />This occurrence</label>
          <label><input type="radio" name="calendar-resize-scope" checked={scope === "all_future"} onChange={() => setScope("all_future")} />All future occurrences</label>
          {scope === "all_future" && <p>Change the series duration and this occurrence, not other saved overrides.</p>}
        </fieldset>}
        {moved && <p>Changing the start time moves only this entry.</p>}
        {legacy && <>
          <p>Task: <strong>{task.title}</strong></p>
          <button type="button" aria-expanded={picker} onClick={() => setPicker(value => !value)}>Change task association</button>
          {picker && <LegacyTaskPicker choose={(id, title) => { setTask({ id, title }); setScope("only_this"); }} />}
          <CalendarTagsField value={tags} known={row.tags.split(/\s+/).filter(Boolean)}
            change={value => { setTags(value); setScope("only_this"); }} />
          <label>Notes<textarea value={notes} onChange={event => { setNotes(event.currentTarget.value); setScope("only_this"); }} /></label>
        </>}
      </fieldset>
      {pending && <p role="status">Saving…</p>}
      {error && <p role="alert">{error}</p>}
      <div className="plan-actions">
        <button type="submit" disabled={pending || !dirty || scopeUnknown}>{legacy ? "Save legacy changes" : "Save current schedule"}</button>
        <button type="button" disabled={pending} onClick={cancel}>Cancel</button>
      </div>
    </form>}
  </PlanDialog>;
}

export function LegacyRemoval({ row, title, launcher, close, removed, hold }: {
  row: LegacyEntry; title: string; launcher: HTMLButtonElement; close: () => void;
  removed: (scope: DeleteScope) => void; hold: Failed;
}) {
  const task = row.series_task_id ? "" : row.task_id ?? "";
  const { read, retry } = useRead(legacyRecurring, task);
  const awaiting = Boolean(task) && read.status !== "ready";
  const recurring = Boolean(row.series_task_id || (read.status === "ready" && read.data));
  const [scope, setScope] = useState<DeleteScope>("only_this");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const cancel = () => { if (!lock.current) close(); };
  const options = { only_this: "Only this entry", following: "This and following occurrences", all: "All occurrences" };
  usePlanDepartureGuard(pending);
  async function apply(event: FormEvent) {
    event.preventDefault();
    if (lock.current || awaiting) return;
    lock.current = true;
    setPending(true);
    setError("");
    const chosen = recurring ? scope : "only_this";
    try {
      await deleteLegacy(row.id, chosen);
      removed(chosen);
      close();
    } catch (failure) {
      if (unconfirmed(failure) || failure instanceof PlanRequestError && failure.status === 404) {
        hold({ row, attempt: `Delete: ${options[chosen]}.`, message: unconfirmed(failure) ? "Deletion not confirmed." : (failure as Error).message });
        close();
      } else setError((failure as Error).message);
    } finally { lock.current = false; setPending(false); }
  }
  return <PlanDialog title="Delete uncertain legacy entry?" launcher={launcher} cancel={cancel}>
    <h3>{title}</h3>
    <p>{row.end_time ? planInterval(row.start_time, row.end_time) : `${new Date(row.start_time).toLocaleString()} · End unknown`} · {row.id}</p>
    {awaiting && <ScopeUnavailable failed={read.status === "failed"} retry={retry} />}
    <form onSubmit={apply}>
      {recurring && <fieldset disabled={pending} className="plan-scope"><legend>Deletion scope</legend>
        {(Object.keys(options) as DeleteScope[]).map(value => <label key={value}>
          <input type="radio" name="calendar-delete-scope" checked={scope === value} onChange={() => setScope(value)} />{options[value]}
        </label>)}
      </fieldset>}
      <p>{recurring && scope !== "only_this" ? "Series actions preserve past rows and explicit recorded work. The daemon can refuse protected plans."
        : "Permanently delete this exact legacy entry, not any recorded work or scheduled plan."}</p>
      {error && <p role="alert">{error}</p>}
      {pending && <p role="status">Applying deletion…</p>}
      <div className="plan-actions">
        <button type="button" onClick={cancel} disabled={pending}>Cancel</button>
        <button type="submit" disabled={awaiting || pending}>Confirm deletion</button>
      </div>
    </form>
  </PlanDialog>;
}
