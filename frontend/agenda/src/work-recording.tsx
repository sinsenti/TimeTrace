import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type { components } from "./api.generated";
import { localDay } from "./local-day";
import { hostedNativePlanning } from "./hosted-workspace";
import { findPlanTasks } from "./plan-api";
import type { CreateDraftTask } from "./plan-create";
import { CalendarTagsField, readCalendarTaskTags, submitCalendarDraft } from "./calendar/draft-fields";
import { CalendarTimeField } from "./calendar/time-field";
import { needsCalendarRecordingReview } from "./calendar/recording-review";
import { findCalendarDraftTasks } from "./calendar/draft-task-suggestions";
import { planEndpoint, planInputTime } from "./plan-times";
import { useRead } from "./use-read";
import type { TimerResult } from "./timer-workspace";
import { type PlanRow, type RecordingDraft, type RecordingPreview, type WorkRow, WorkHttpError, workApi } from "./work-api";
import { useDestinations, useGoogle } from "./google/state";
import { WorkDialog, WorkInterval, localWorkInput, workError } from "./work-fields";

export type SlotRecordingSeed = { task: { id: string | null; title: string }; start: string; end: string; tags: string };
type Capture = { day: string; plan?: PlanRow; title?: string; slot?: SlotRecordingSeed };
type RecordingAck = WorkRow & Partial<Pick<components["schemas"]["RecordedWorkCreated"], "warnings">> & { publicationMessage?: string };
type OnSaved = (row: RecordingAck) => void;
export type WorkUpdate = { message: string; id: string | null; focus?: boolean };

export function useAgendaWork(day: string) {
  const [recording, setRecording] = useState<Capture>();
  const [update, setUpdate] = useState<WorkUpdate>();
  const [, setJournalVersion] = useState(0);
  let recordingBlocked: boolean;
  try { recordingBlocked = Boolean(workApi.recordingAttempt()); } catch { recordingBlocked = true; }

  useEffect(() => {
    function recovered(event: Event) {
      const result = (event as CustomEvent<TimerResult & { correction?: { changed_work_ids?: string[] } }>).detail;
      if (result?.timer?.state === "stopped" && result.timer.discarded) {
        setUpdate({ message: "Timer discarded. No new intervals were recorded.", id: null, focus: false });
      } else if (result?.timer?.state === "stopped" && result.recorded_work_ids) {
        const count = result.recorded_work_ids.length;
        setUpdate({
          message: count ? `Stop confirmed. Saved ${count} recorded ${count === 1 ? "interval" : "intervals"}.` :
            "Stop confirmed. No new intervals were recorded.",
          id: null,
          focus: false,
        });
      } else if (result?.correction?.changed_work_ids?.length) {
        setUpdate({ message: "Saved work correction acknowledged.", id: null, focus: false });
      }
    }
    window.addEventListener("timetrace:timer-mutated", recovered);
    return () => window.removeEventListener("timetrace:timer-mutated", recovered);
  }, []);

  const changed = (message: string, id: string | null) => setUpdate({ message, id });
  function recordingSaved(row: RecordingAck) {
    const startDay = localDay(new Date(row.start_time));
    const warnings = row.warnings?.map((entry) => {
      const ids = entry.record_ids.map((id) => id.slice(-8)).join(", ");
      return ` Same-task overlap: ${entry.overlap_seconds} seconds with ${ids}. Both raw entries retained.`;
    }).join("") ?? "";
    changed(`Recorded work saved. Start date: ${startDay}.${warnings}${row.publicationMessage ? ` ${row.publicationMessage}` : ""}`, row.id);
  }
  return {
    update, changed, recording, recordingSaved, recordingBlocked,
    journalChanged: () => setJournalVersion((version) => version + 1),
    openRecording: () => { if (!recordingBlocked) setRecording({ day }); },
    closeRecording: () => setRecording(undefined),
    recordFromPlan: recordingBlocked ? undefined : (plan: PlanRow, title: string) => setRecording({ day, plan, title }),
  };
}

function TaskPicker({ choose, suggest = false }: { choose: (task: { id: string | null; title: string }) => void; suggest?: boolean }) {
  const [query, setQuery] = useState("");
  const { read, retry } = useRead(hostedNativePlanning ? findPlanTasks : suggest ? findCalendarDraftTasks : workApi.findTasks, query.trim(), 200);
  return <div>
    <label>Find a task for this entry<input data-draft-task-search type="search" value={query} maxLength={200}
      onChange={(event) => setQuery(event.target.value)} /></label>
    <button type="button" onClick={() => choose({ id: null, title: "Unassigned" })}>Choose unassigned work</button>
    {(suggest || query.trim()) && read.status === "loading" && <p role="status">Loading matching tasks…</p>}
    {read.status === "failed" && <p role="alert">Could not load tasks. <button type="button" onClick={retry}>Retry task search</button></p>}
    {read.status === "ready" && read.data && (read.data.suggestions.length ?
      <ul aria-label={suggest && !query.trim() ? "Suggested tasks" : "Task choices"}>{read.data.suggestions.slice(0, 20).map((task) =>
        <li key={task.id}><button type="button" onClick={() => choose({ id: task.id, title: task.title })}>
          {task.title}{task.parent_title ? ` · ${task.parent_title}` : ""} · {task.id.slice(-8)}
        </button></li>)}</ul> : <p role="status">No matching tasks.</p>)}
  </div>;
}

export function ManualRecordingRecovery({ changed, onSaved }: { changed: () => void; onSaved: OnSaved }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  let attempt;
  try { attempt = workApi.recordingAttempt(); }
  catch { return <p role="alert">Recording safety storage is unavailable. Manual recording is blocked.</p>; }
  if (!attempt) return status ? <p role="status">{status}</p> : null;
  const { payload } = attempt;
  async function check() {
    setBusy(true);
    try {
      const saved = await workApi.recoverRecording();
      if (!saved) setStatus("No finalized receipt. Keep this operation and check again; do not record it again.");
      else {
        setStatus(payload.publication_destination_id
          ? "Local recording confirmed. Check its Google sync status separately; recovery did not replay the upload."
          : "Recording confirmed from its saved receipt.");
        changed();
        onSaved(saved);
      }
    } catch (error) { setStatus(`Could not check recording: ${workError(error)} Recovery remains read-only.`); }
    finally { setBusy(false); }
  }
  return <div className="work-notice">
    <p>Manual recording not confirmed: <WorkInterval start={payload.start_time} end={payload.end_time} />.
      Refresh and navigation do not replay it.</p>
    {payload.operation_id ? <button type="button" disabled={busy} onClick={check}>Check recording operation (read only)</button>
      : <OldRecordingReview changed={changed} />}
    {status && <p role="status">{status}</p>}
  </div>;
}

function OldRecordingReview({ changed }: { changed: () => void }) {
  const [review, setReview] = useState<Awaited<ReturnType<typeof workApi.inspectOldRecording>>>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function inspect() {
    setBusy(true); setReview(null); setError("");
    try {
      const result = await workApi.inspectOldRecording();
      if (result) setReview(result);
      else setError("The pending recording changed. Reload before reviewing again.");
    } catch (error) { setError(`Could not read saved work: ${workError(error)}`); }
    finally { setBusy(false); }
  }
  return <div>
    <p>This older recording has no tracking ID. Check saved work before recording it again.</p>
    <button type="button" disabled={busy} onClick={inspect}>Inspect saved work (read only)</button>
    {review && <div>
      <p>Saved work starting in the same minute (not proof of whether this attempt saved):</p>
      {review.candidates.length ? <ul>{review.candidates.map(row => <li key={row.id}>
        <WorkInterval start={row.start_time} end={row.end_time} /> · {row.id.slice(-8)}
      </li>)}</ul> : <p>No matching entries visible.</p>}
      <button type="button" onClick={() => {
        try {
          if (!review.release()) throw new Error("The pending recording changed. Inspect it again.");
          changed();
        } catch (error) { setReview(null); setError(workError(error)); }
      }}>I reviewed saved work — clear warning without retrying</button>
    </div>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

function initialTimes(day: string) {
  const now = Date.now();
  const end = `${day}T10:00`;
  if (new Date(end).getTime() < now) return { start: `${day}T09:00`, end };
  return { start: "", end: "" };
}

function planNeedsReview(error: unknown) {
  return error instanceof WorkHttpError &&
    (error.status === 404 || /plan|projection|association/.test(error.code ?? ""));
}

function instant(value: string) {
  const date = new Date(value);
  const local = localWorkInput(value);
  if (!Number.isFinite(date.getTime()) || !local.startsWith(value)) throw new Error("Choose a valid local date and time.");
  return date.toISOString();
}

export function ManualRecording({ day, plan, title, slot, onClose, onSaved, journalChanged, createDraftTask,
  suggestTasksOnOpen = false, fallbackFocus }: Capture & {
  onClose: () => void; onSaved: OnSaved; journalChanged: () => void; createDraftTask?: CreateDraftTask;
  suggestTasksOnOpen?: boolean; fallbackFocus?: () => HTMLElement | null;
}) {
  const [context, setContext] = useState(plan);
  const { status: googleStatus, refresh: refreshGoogle } = useGoogle();
  const { data: googleRoles } = useDestinations();
  const destination = googleStatus?.roles.recorded_work && !googleStatus.paused
    ? googleRoles?.destinations.find(row => row.role === "recorded_work" && !row.destination.stale) : undefined;
  const [task, setTask] = useState<{ id: string | null; title: string }>(slot?.task ??
    { id: plan?.task_id ?? null, title: plan?.task_id ? title ?? "Selected plan task" : "Unassigned" });
  const [attach, setAttach] = useState(false);
  const [initial] = useState(() => ({ ...(slot ? { start: planInputTime(slot.start), end: planInputTime(slot.end) }
    : initialTimes(day)), tags: slot?.tags ?? "", notes: "" }));
  const [fields, setFields] = useState(initial);
  const [approved, setApproved] = useState<{ draft: RecordingDraft; preview: RecordingPreview }>();
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState<"preview" | "save" | "plan">();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [refreshPlan, setRefreshPlan] = useState(false);
  const [loadingTags, setLoadingTags] = useState(false);
  const [showTaskChoices, setShowTaskChoices] = useState(suggestTasksOnOpen);
  const requirements = useId();
  const draftForm = useId();
  const taskSummary = useRef<HTMLElement>(null);
  const lock = useRef(false);
  const compact = Boolean(createDraftTask);
  let blocked = false;
  try { blocked = Boolean(workApi.recordingAttempt()); } catch { blocked = true; }

  function invalidate() {
    setApproved(undefined);
    setConsent(false);
    setStatus(compact ? "" : "Review the current draft before saving.");
    setError("");
  }

  async function preview(event: FormEvent) {
    event.preventDefault();
    if (lock.current || busy || loadingTags || blocked || (attach && refreshPlan)) return;
    const reviewPublication = (event.nativeEvent as SubmitEvent).submitter?.hasAttribute("data-review-publication") ?? false;
    lock.current = true;
    invalidate();
    setBusy("preview");
    try {
      const start_time = slot ? planEndpoint(fields.start, slot.start) : instant(fields.start);
      const end_time = slot ? planEndpoint(fields.end, slot.end) : instant(fields.end);
      if (Date.parse(end_time) <= Date.parse(start_time)) throw new Error("Choose an end after the start.");
      const draft: RecordingDraft = { start_time, end_time, task_id: task.id, tags: fields.tags, notes: fields.notes };
      if (attach && context && context.task_id && context.task_id === task.id) {
        draft.scheduled_session_id = context.id;
        if (context.is_virtual) draft.expected_projection_revision = context.projection_revision;
        else draft.expected_plan_revision = context.revision;
      }
      const result = await workApi.previewRecording(draft);
      const approval = { draft, preview: result };
      if (compact && !needsCalendarRecordingReview(result, reviewPublication)) {
        await persist(approval, false, false);
      } else {
        setApproved(approval);
        setStatus("Review the interval and any effects below before saving.");
      }
    } catch (reason) {
      setError(workError(reason));
      if (attach && planNeedsReview(reason)) setRefreshPlan(true);
      setStatus("");
    } finally { lock.current = false; setBusy(undefined); }
  }

  async function reviewPlan() {
    if (!context || busy) return;
    invalidate();
    setBusy("plan");
    try {
      setContext(await workApi.readPlan(context.id));
      setAttach(false);
      setRefreshPlan(false);
      setStatus("Latest plan loaded. Review it and explicitly select attachment again if eligible.");
    } catch (reason) { setError(workError(reason)); }
    finally { setBusy(undefined); }
  }

  async function save(publish = false) {
    if (lock.current || busy || loadingTags || blocked || !approved || (publish && !destination) || (approved.preview.duplicate_warning && !consent)) return;
    lock.current = true;
    try { await persist(approved, publish, consent); }
    finally { lock.current = false; }
  }

  async function persist({ draft, preview }: { draft: RecordingDraft; preview: RecordingPreview }, publish: boolean, acknowledge: boolean) {
    setBusy("save");
    setError("");
    setStatus("Saving recorded work…");
    try {
      const saved = await workApi.record({ ...draft, operation_id: crypto.randomUUID(),
        consent_token: preview.consent_token, acknowledge_existing_work: acknowledge },
        publish && destination ? { destinationId: destination.id } : undefined);
      if (publish) refreshGoogle();
      onSaved(saved);
      onClose();
    } catch (reason) {
      let uncertain = true;
      try { uncertain = Boolean(workApi.recordingAttempt()); } catch { /* Fail closed. */ }
      setApproved(undefined);
      setConsent(false);
      setStatus("");
      setError(uncertain ? "Recording not confirmed. Close this draft and check recording status; do not repeat the write."
        : `${workError(reason)} Your draft is retained. Request a fresh preview before saving.`);
      if (attach && planNeedsReview(reason)) setRefreshPlan(true);
    } finally {
      setBusy(undefined);
      journalChanged();
    }
  }

  const dirty = attach || task.id !== (slot?.task.id ?? plan?.task_id ?? null) || Object.keys(initial).some((key) => {
    const field = key as keyof typeof initial;
    return initial[field] !== fields[field];
  });
  const taskChoices = <>
        <TaskPicker suggest={suggestTasksOnOpen} choose={async choice => {
          if (loadingTags) return;
          setTask(choice); setAttach(false); invalidate();
          if (createDraftTask && choice.id && !fields.tags.trim()) {
            setLoadingTags(true);
            try {
              const defaults = await readCalendarTaskTags(choice.id);
              setFields(current => current.tags.trim() ? current : { ...current, tags: defaults });
            } catch (failure) { setError((failure as Error).message); }
            finally { setLoadingTags(false); }
          }
          if (compact) {
            setShowTaskChoices(false);
            requestAnimationFrame(() => taskSummary.current?.focus({ preventScroll: true }));
          }
        }} />
        {createDraftTask && !context && <button type="button" onClick={event => createDraftTask(event.currentTarget, choice => {
          setTask(choice); setAttach(false); invalidate();
        })}>Create and attach task</button>}
  </>;
  const metadata = <>
    {createDraftTask ? <CalendarTagsField value={fields.tags} known={initial.tags.split(/\s+/).filter(Boolean)}
      change={tags => { setFields({ ...fields, tags }); invalidate(); }} />
      : <label>Tags<input value={fields.tags} onChange={(event) => { setFields({ ...fields, tags: event.target.value }); invalidate(); }} /></label>}
    <label>Entry note<textarea value={fields.notes} onChange={(event) => { setFields({ ...fields, notes: event.target.value }); invalidate(); }} /></label>
  </>;
  return <WorkDialog title="Record actual work" blocking={busy === "save" || (compact && busy === "preview")}
    protectDraft={dirty} confirmDraftOnEscape initialFocus={suggestTasksOnOpen ? "[data-draft-task-search]:not(:disabled)" : undefined}
    fallbackFocus={fallbackFocus} onClose={() => { if (!compact || !lock.current) onClose(); }}>
    <p id={requirements}>{compact ? "Save time you already worked." : "Record past work, with or without a task. Scheduling and task status are separate."}</p>
    <form id={draftForm} className={compact ? "calendar-recording-form" : undefined} onSubmit={preview}
      onKeyDown={createDraftTask ? submitCalendarDraft : undefined}>
      <fieldset disabled={Boolean(busy) || loadingTags || blocked} aria-describedby={requirements}>
        {compact ? <details className="calendar-recording-task" open={showTaskChoices}
          onToggle={event => setShowTaskChoices(event.currentTarget.open)}>
          <summary ref={taskSummary}><span>Task</span><strong>{task.title}</strong></summary>{taskChoices}
        </details> : <><p>Task: <strong>{task.title}</strong></p>{slot && <p>No scheduled session will be linked.</p>}{taskChoices}</>}
        {context && <div className="work-preview">
          <p>Selected plan: {title ?? context.id} · <WorkInterval start={context.start_time} end={context.end_time} /></p>
          <label className="work-check"><input type="checkbox" checked={attach}
            disabled={!task.id || task.id !== context.task_id}
            onChange={(event) => { setAttach(event.target.checked); invalidate(); }} /> Attach the entire interval to this plan</label>
          <p>Attachment is optional and requires the same assigned task. Time outside the schedule is included in the link.</p>
          {refreshPlan && <button type="button" onClick={reviewPlan}>Review latest plan</button>}
        </div>}
        <div className={compact ? "calendar-recording-times" : undefined}>
          {([['start', 'Recorded start'], ['end', 'Recorded end']] as const).map(([key, label]) => {
            const change = (value: string) => { setFields({ ...fields, [key]: value }); invalidate(); };
            return compact ? <CalendarTimeField key={key} label={label} value={fields[key]} change={change} />
              : <label key={key}>{label}<input type="datetime-local" value={fields[key]} step="1" required
                onChange={event => change(event.currentTarget.value)} /></label>;
          })}
        </div>
        {compact ? <details className="calendar-recording-metadata"><summary>Tags and entry note</summary>{metadata}</details> : metadata}
        {!compact && <button type="submit" disabled={attach && refreshPlan}>Preview recording</button>}
      </fieldset>
    </form>
    {loadingTags && <p role="status">Reading task defaults…</p>}
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {approved && <section className="work-preview" aria-label="Recording preview">
      <h3>Full recorded interval</h3>
      <p><WorkInterval start={approved.preview.start_time} end={approved.preview.end_time} /></p>
      {approved.preview.plan ? <>
        <p>Explicitly linked to the selected plan, including any work outside this schedule.</p>
        <p>Original plan: <WorkInterval start={approved.preview.plan.original_start} end={approved.preview.plan.original_end} /></p>
        <p>Current schedule: <WorkInterval start={approved.preview.plan.start_time} end={approved.preview.plan.end_time} /></p>
      </> : <p>No plan will be linked.</p>}
      {approved.preview.existing_work.length > 0 && <ul aria-label="Existing linked or overlapping work">
        {approved.preview.existing_work.map((row) => <li key={row.id}>
          <WorkInterval start={row.start_time} end={row.end_time} /> · {row.id.slice(-8)}{row.notes ? ` · ${row.notes}` : ""}
        </li>)}
      </ul>}
      {approved.preview.duplicate_warning && <label className="work-check"><input type="checkbox" checked={consent}
        disabled={Boolean(busy)} onChange={(event) => setConsent(event.target.checked)} />
        I reviewed the existing work and want to add this interval.</label>}
    </section>}
    {approved && destination && <>
      <p>Record and publish saves locally first, then queues the displayed title, interval and entry note to {destination.destination.name}.</p>
      <p>Google title: {approved.preview.plan?.title || (task.id ? task.title : "Recorded work")}</p>
      {approved.draft.notes && <p className="notes">{approved.draft.notes}</p>}
    </>}
    <div className={compact ? "work-editor-actions calendar-recording-actions" : "work-editor-actions"}>
      {compact && !approved && <button type="submit" form={draftForm} className="calendar-recording-save"
        disabled={Boolean(busy) || loadingTags || blocked || (attach && refreshPlan)}>Save work</button>}
      {approved && <button type="button" className={compact ? "calendar-recording-save" : undefined} onClick={() => void save()}
        disabled={Boolean(busy) || loadingTags || blocked || (approved.preview.duplicate_warning && !consent)}>
        {approved.preview.plan ? "Save linked recorded work" : "Save recorded work"}
      </button>}
      <button type="button" disabled={busy === "save" || (compact && busy === "preview")} onClick={onClose}>
        {blocked ? "Close to check recording" : "Discard draft"}
      </button>
      {compact && destination && !approved && <button type="submit" form={draftForm} data-review-publication
        disabled={Boolean(busy) || loadingTags || blocked || (attach && refreshPlan)}>Review Google publishing</button>}
      {approved && destination && <button type="button" onClick={() => void save(true)}
        disabled={Boolean(busy) || loadingTags || blocked || (approved.preview.duplicate_warning && !consent)}>Record and publish</button>}
    </div>
  </WorkDialog>;
}
