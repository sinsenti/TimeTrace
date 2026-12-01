import { useRef, useState } from "react";
import type { components } from "../api.generated";
import { localDay } from "../local-day";
import { PlanRecovery, usePlanSafetyHold } from "../plan-confirmation";
import { PlanCreate, planCreatePending, type CreateDraftTask } from "../plan-create";
import { PlanExtension } from "../plan-extension";
import type { PlanOperationResult } from "../plan-operation";
import { PlanRemoval } from "../plan-removal";
import { PlanRequestError, unconfirmed, updatePlanMetadata, type Plan, type PlanMetadataPatch, type SavedPlan } from "../plan-api";
import { usePlanDepartureGuard } from "../plan-shared";
import { StartWorking } from "../plan-start";
import { planInterval } from "../plan-times";
import { workApi } from "../work-api";
import { ManualRecording, ManualRecordingRecovery, type SlotRecordingSeed } from "../work-recording";
import type { CalendarContext } from "./context";
import type { CalendarEntry, CalendarPosition } from "./data";
import { CalendarEntryEditor, LegacyRemoval, type WriteReview } from "./entry-editor";
import { GooglePlanControls } from "../google/plan-controls";
import { useGoogle, usePublications } from "../google/state";
import { entryIdentity, occurrenceIdentity, readLatest, requiresCalendarWriteReview, updateSchedule } from "./mutations";
import { CalendarTaskCreator } from "./planning";
import { planningStatuses } from "./planning-api";
import { useRead } from "../use-read";
import { calendarDraftForRange } from "./selection";
import type { ProposedTime } from "./entry-gesture";
import { needsGoogleEdit } from "./google-gesture";

type Action = "edit" | "extend" | "remove" | "record";
type Selection = { row: CalendarEntry; title: string; taskTitle: string };
type NativeSelection = Selection & { row: Exclude<CalendarEntry, { provider_backed: true }> };
type ButtonIntent = { owner: CalendarContext; launcher: HTMLButtonElement } & (
  { action: "create"; minutes: number; interval?: { start: string; end: string } } | { action: "record-new"; slot?: SlotRecordingSeed; suggestTasksOnOpen?: boolean } |
  ({ action: Exclude<Action, "edit"> } & NativeSelection)
);
type Intent = ButtonIntent | ({ owner: CalendarContext; launcher: HTMLElement; action: "edit"; proposal?: ProposedTime } & NativeSelection)
  | { owner: CalendarContext; launcher: HTMLElement; action: "remove-schedule"; row: Extract<NativeSelection["row"], { kind: "scheduled_session" }>; title: string; taskTitle: string };
export type CalendarChange = {
  saved?: CalendarPosition;
  source?: string | null;
  owner?: CalendarContext;
  message?: string;
  clear?: boolean;
  select?: string;
};

type Recording = components["schemas"]["AgendaRecordedWorkRead"] & Partial<components["schemas"]["RecordedWorkCreated"]> & { publicationMessage?: string };

function ReviewAttempt({ review, reviewed }: {
  review: WriteReview; reviewed: (latest: Awaited<ReturnType<typeof readLatest>>) => void;
}) {
  const [latest, setLatest] = useState<Awaited<ReturnType<typeof readLatest>>>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function check() {
    if (lock.current) return;
    lock.current = true;
    setChecking(true);
    setLatest(undefined);
    setError("");
    try { setLatest(await readLatest(review.row)); }
    catch (failure) { setError(`${(failure as Error).message} No write was sent. Retry the read.`); }
    finally { lock.current = false; setChecking(false); }
  }
  return <section className="plan-recovery" aria-label="Review unconfirmed Calendar change">
    <p role="status">{review.message} {review.attempt} Read the current entry before editing it again. This will not repeat the attempt.</p>
    {latest === null && <p role="status">This exact entry is no longer available.</p>}
    {latest && <p role="status">Latest saved: {latest.id} · {latest.end_time ? planInterval(latest.start_time, latest.end_time)
      : `${new Date(latest.start_time).toLocaleString()} · End unknown`}. This read does not confirm the attempted write.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="plan-actions">
      <button type="button" disabled={checking} onClick={check}>{checking ? "Reading entry…" : "Read latest entry (read only)"}</button>
      {latest !== undefined && <button type="button" disabled={checking} onClick={() => reviewed(latest)}>Reviewed — discard attempt</button>}
    </div>
  </section>;
}

export function useCalendarActions(context: CalendarContext, slotMinutes: number, change: (change: CalendarChange) => void, fallbackFocus: () => void, openTimers: () => void,
  phoneDateButton: React.RefObject<HTMLButtonElement | null>) {
  const { status: googleStatus } = useGoogle();
  const { data: googlePublications } = usePublications();
  const [intent, setIntent] = useState<Intent>();
  const [taskVersion, tasksChanged] = useState(0);
  const [nestedTask, setNestedTask] = useState<Parameters<CreateDraftTask>>();
  const planButton = useRef<HTMLButtonElement>(null);
  const statuses = useRead(planningStatuses, "calendar-draft");
  const createDraftTask: CreateDraftTask = (launcher, attach) => setNestedTask([launcher, attach]);
  const [reviews, setReviews] = useState<WriteReview[]>([]);
  const [, journalChanged] = useState(0);
  const planHold = usePlanSafetyHold();
  const planBlocked = Boolean(planHold.operation || planHold.error);
  const railRemovalId = intent?.action === "remove-schedule" ? intent.row.id : undefined;
  const resizeLock = useRef(false);
  const [resizing, setResizing] = useState(false);
  const detailsLock = useRef(false);
  const [savingDetails, setSavingDetails] = useState(false);
  const inlineWrite = Boolean(railRemovalId) || resizing || savingDetails;
  usePlanDepartureGuard(resizing);
  let recordingBlocked: boolean;
  try { recordingBlocked = Boolean(workApi.recordingAttempt()); } catch { recordingBlocked = true; }

  function close() {
    const launcher = intent?.launcher;
    setIntent(undefined);
    requestAnimationFrame(() => {
      const heading = document.getElementById("calendar-entry-title");
      if (launcher?.isConnected && !launcher.matches(":disabled")) launcher.focus({ preventScroll: true });
      else if (heading) heading.focus({ preventScroll: true });
      else fallbackFocus();
    });
  }

  function hold(review: WriteReview) {
    setReviews(current => [...current.filter(item => entryIdentity(item.row) !== entryIdentity(review.row)), review]);
    // Leave unobstructed the recovery panel for the exact entry whose edit failed.
    change({ source: review.row.id, clear: true });
  }

  async function resizeSchedule(row: Plan, end: string) {
    if (resizeLock.current) return;
    resizeLock.current = true;
    setResizing(true);
    const owner = context;
    try {
      const saved = await updateSchedule(row, row.start_time, end, "only_this");
      change({ owner, source: row.id, saved, message: "Current schedule saved." });
    } catch (failure) {
      const message = unconfirmed(failure) ? "Resize not confirmed." : (failure as Error).message;
      if (requiresCalendarWriteReview(failure)) hold({ row, attempt: `Resize: ${planInterval(row.start_time, end)}.`, message });
      else change({ owner, message });
    } finally { resizeLock.current = false; setResizing(false); }
  }

  async function savePlanDetails(row: SavedPlan, patch: PlanMetadataPatch) {
    if (intent || detailsLock.current || blockedEntry(row) || googleLinked(row)) return false;
    detailsLock.current = true;
    setSavingDetails(true);
    try {
      const saved = await updatePlanMetadata(row, patch);
      change({ owner: context, source: row.id, saved, message: "Session details saved." });
      return true;
    } catch (failure) {
      if (failure instanceof PlanRequestError && failure.code === "association_task_conflict") throw failure;
      if (!requiresCalendarWriteReview(failure)) throw failure;
      hold({ row, attempt: "Edit session details.", message: unconfirmed(failure) ? "Save not confirmed." : (failure as Error).message });
      return false;
    } finally { detailsLock.current = false; setSavingDetails(false); }
  }

  function recordingSaved(row: Recording, current?: Intent) {
    const linked = row.linked_plan;
    const source = current && "row" in current ? current.row.id : linked && (occurrenceIdentity(linked) ?? linked.id);
    const warning = row.warnings?.length ? " Same-task overlaps were kept as separate intervals." : "";
    change({ owner: current?.owner, saved: linked ?? row, source: source || (current ? null : undefined),
      message: `Recorded work saved.${warning}${row.publicationMessage ? ` ${row.publicationMessage}` : ""}` });
  }

  function planAccepted(result: PlanOperationResult, source?: string, owner?: CalendarContext) {
    change({ ...result, source: source ?? result.removedId, owner, clear: Boolean(result.removedId) });
  }

  const recoveries = <>
    {resizing && <p role="status">Saving scheduled time…</p>}
    <PlanRecovery {...planHold} acknowledge={result => planAccepted(result, planHold.operation?.plan_id)} />
    <ManualRecordingRecovery changed={() => journalChanged(n => n + 1)} onSaved={row => recordingSaved(row)} />
    {reviews.map(review => <ReviewAttempt key={entryIdentity(review.row)} review={review} reviewed={latest => {
      setReviews(current => current.filter(item => item !== review));
      change({ source: review.row.id, clear: !latest, select: latest?.id, message: "Attempt discarded. No write was repeated." });
      fallbackFocus();
    }} />)}
  </>;

  let editor;
  if (intent) {
    const { owner, action } = intent;
    if (action === "create") editor = <PlanCreate launcher={intent.launcher} close={close} day={owner.date} defaultMinutes={intent.minutes}
      interval={intent.interval} createDraftTask={createDraftTask}
      acknowledge={saved => change({ owner, saved, message: saved ? "Scheduled session saved." : undefined })} />;
    if (action === "record-new" || action === "record" && "row" in intent && intent.row.kind === "scheduled_session") {
      const plan = "row" in intent && intent.row.kind === "scheduled_session" ? intent.row : undefined;
      editor = <ManualRecording day={plan ? localDay(new Date(plan.start_time)) : owner.date} plan={plan}
        title={"title" in intent ? intent.title : undefined} slot={"slot" in intent ? intent.slot : undefined}
        createDraftTask={createDraftTask} suggestTasksOnOpen={intent.action === "record-new" && intent.suggestTasksOnOpen}
        onClose={close} onSaved={row => recordingSaved(row, intent)}
        journalChanged={() => journalChanged(n => n + 1)} />;
    }
    if ("row" in intent && intent.row.kind !== "recorded_work") {
      const { row, title, taskTitle } = intent;
      const source = row.id;
      const acknowledge = (result: PlanOperationResult) => planAccepted(result, source, owner);
      if (action === "edit") editor = <CalendarEntryEditor launcher={intent.launcher} close={close} {...{ row, title, taskTitle, hold }} proposal={intent.proposal}
        saved={saved => change({ owner, source, saved, message: row.kind === "scheduled_session" ? "Current schedule saved." : "Legacy entry saved." })} />;
      if (action === "extend" && row.kind === "scheduled_session") editor = <PlanExtension calendar launcher={intent.launcher} close={close} plan={row} title={title}
        acknowledge={acknowledge} refresh={() => change({})} />;
      if (action === "remove-schedule" && row.kind === "scheduled_session") editor = <PlanRemoval launcher={intent.launcher}
        close={close} plan={row} title={title} acknowledge={acknowledge} refresh={() => change({})} onlySchedule
        autoFailure={message => { change({ owner, message }); close(); }} />;
      if (action === "remove") editor = row.kind === "scheduled_session"
        ? <PlanRemoval launcher={intent.launcher} close={close} plan={row} title={title} acknowledge={acknowledge} refresh={() => change({})} />
        : <LegacyRemoval launcher={intent.launcher} close={close} {...{ row, title, hold }} removed={scope => change({ owner, source,
          clear: scope === "only_this", message: scope === "only_this" ? "Legacy entry deleted." : "Recurrence scope applied." })} />;
    }
  }

  function googleLinked(row: NativeSelection["row"]) {
    return needsGoogleEdit(row, Boolean(googleStatus?.roles.plans), googlePublications?.publications);
  }

  function blockedEntry(row: NativeSelection["row"]) {
    return resizeLock.current || detailsLock.current || row.kind === "recorded_work" || (row.kind === "scheduled_session" && planBlocked)
      || reviews.some(review => entryIdentity(review.row) === entryIdentity(row));
  }

  function entryControls(selection: Selection) {
    const { row } = selection;
    if (row.kind === "recorded_work") return { editTime: null, more: null, details: null, detailsBusy: false, primary: <p>Recorded work is read-only in Calendar.</p> };
    if ("provider_backed" in row) return { editTime: null, more: null, details: null, detailsBusy: false,
      primary: <GooglePlanControls row={row} changed={id => change({ source: row.id, select: id, message: id ? "Google occurrence captured." : undefined })} /> };
    const nativeRow: NativeSelection["row"] = row;
    const linked = googleLinked(row);
    const entryBlocked = reviews.some(review => entryIdentity(review.row) === entryIdentity(row));
    const blocked = blockedEntry(row) || inlineWrite;
    function button(action: Action, label: string, disabled = blocked) {
      return <button type="button" disabled={disabled} onClick={event => {
        setIntent({ owner: context, launcher: event.currentTarget, action, ...selection, row: nativeRow });
      }}>{label}</button>;
    }
    function revealTimerRecovery() {
      change({ source: row.id, clear: true });
      openTimers();
    }
    return {
      editTime: linked ? null : button("edit", row.kind === "scheduled_session" ? "Edit time" : "Edit legacy entry"),
      detailsBusy: savingDetails,
      details: googleStatus && row.kind === "scheduled_session" && !row.is_virtual && !linked
        ? { plan: row, taskTitle: selection.taskTitle, blocked, busy: savingDetails,
          save: (patch: PlanMetadataPatch) => savePlanDetails(row, patch) } : null,
      primary: <>
        {row.kind === "scheduled_session" && <GooglePlanControls row={row} disabled={blocked} changed={() => change({})} />}
        {row.kind === "scheduled_session" && row.task_id && <div className="plan-actions">
          <StartWorking plan={row} blocked={blocked} refresh={() => change({})}
            onAccepted={revealTimerRecovery} onUnconfirmed={revealTimerRecovery} />
          {button("record", "Record time from this plan", blocked || recordingBlocked)}
        </div>}
        {entryBlocked && <p>Review the earlier Calendar attempt before editing this entry again.</p>}
      </>,
      more: <div className="plan-actions">
        {row.kind === "scheduled_session" && !linked && button("extend", "Extend current schedule")}
        {button("remove", row.kind === "scheduled_session" ? "Remove, delete or fit schedule" : "Delete legacy entry…")}
      </div>,
    };
  }

  const createControls = <div className="plan-actions">
    <button ref={planButton} type="button" disabled={inlineWrite} onClick={event => {
      if (!planCreatePending()) setIntent({ owner: context, launcher: event.currentTarget, action: "create", minutes: slotMinutes });
    }}>Plan session</button>
    <button type="button" disabled={recordingBlocked || inlineWrite} onClick={event => setIntent({
      owner: context, launcher: event.currentTarget, action: "record-new", suggestTasksOnOpen: true,
    })}>Record actual work</button>
  </div>;
  return { createControls,
    railRemovalId,
    editor: <>
    {editor}
    {intent && nestedTask && <CalendarTaskCreator launcher={nestedTask[0]} close={() => setNestedTask(undefined)}
      statuses={statuses.read.status === "ready" ? statuses.read.data : []} created={task => {
        if (task) nestedTask[1](task);
        tasksChanged(version => version + 1);
      }} />}
    </>, recoveries, entryControls, recordingBlocked: recordingBlocked || inlineWrite, taskVersion, planBlocked,
    canDropToRemove(row: CalendarEntry) {
      return !intent && row.kind === "scheduled_session" && !("provider_backed" in row) && !blockedEntry(row);
    },
    removeFromRail({ row, ...selection }: Selection, launcher: HTMLElement) {
      if (intent || row.kind !== "scheduled_session" || "provider_backed" in row || blockedEntry(row)) return;
      setIntent({ ...selection, row, owner: context, launcher, action: "remove-schedule" });
    },
    canGesture(row: CalendarEntry) {
      return !intent && !("provider_backed" in row) && !blockedEntry(row) && !googleLinked(row);
    },
    keyEdit({ row, ...selection }: Selection, action: "edit" | "remove") {
      const launcher = planButton.current ?? phoneDateButton.current;
      if (!launcher || intent || "provider_backed" in row || blockedEntry(row) || (action === "edit" && googleLinked(row))) return;
      setIntent({ ...selection, row, owner: context, launcher, action });
    },
    editGesture({ row, ...selection }: Selection, launcher: HTMLElement, proposal: ProposedTime, gesture: "move" | "resize") {
      if (intent || "provider_backed" in row || blockedEntry(row) || googleLinked(row)) return;
      if (gesture === "resize" && googleStatus && row.kind === "scheduled_session" && !row.is_virtual && !row.series_task_id &&
          proposal.start === row.start_time && proposal.end) {
        void resizeSchedule(row, proposal.end);
        return;
      }
      setIntent({ ...selection, row, owner: context, launcher, action: "edit", proposal });
    },
    selectRange(start: Date, end: Date) {
      const launcher = planButton.current ?? phoneDateButton.current;
      const draft = calendarDraftForRange(start, end, Date.now());
      if (!launcher || intent || resizeLock.current || detailsLock.current || !draft || (draft.kind === "plan" && planCreatePending())) return;
      // A grid selection has no button of its own. Give both dialogs a stable return point.
      launcher.focus({ preventScroll: true });
      if (draft.kind === "record") {
        setIntent({ owner: context, launcher, action: "record-new", suggestTasksOnOpen: true,
          slot: { ...draft.interval, task: { id: null, title: "Unassigned" }, tags: "" } });
      } else {
        setIntent({ owner: context, launcher, action: "create", minutes: slotMinutes, interval: draft.interval });
      }
    },
    recordSlot(capture: Pick<ButtonIntent, "owner" | "launcher">, slot: SlotRecordingSeed) {
      if (!recordingBlocked && !inlineWrite && !resizeLock.current) setIntent({ ...capture, action: "record-new", slot });
    } };
}
