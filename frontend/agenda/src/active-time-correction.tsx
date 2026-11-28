import { useEffect, useRef, useState } from "react";
import { useTimerWorkspace, type ActiveTimer, type Correction } from "./timer-workspace";
import { type Candidate, type CorrectionRequest, CorrectionOwnership, readCorrectionCandidates,
  sameCorrectionRequest, targetKey, targetLabel, TimerCorrectionPreview } from "./timer-correction-preview";
import { WorkDialog, WorkInterval, workError, workTime } from "./work-fields";
import "./active-time-correction.css";

type Change = Extract<CorrectionRequest["change"], { kind: "set_start" | "exclude" }>;
// Shared parser from timer_corrections.js preserves up to six fractional digits
// and the explicitly chosen UTC offset. Only the daemon decides eligibility.
type Fields = { kind: Change["kind"]; start: string; end: string; startOffset: string; endOffset: string; timezone: string };
declare function correctionChange(values: Fields): Change;

type Loaded = { timer: ActiveTimer; generation: number; candidates: Candidate[] };
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const localOffset = (value: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "longOffset" })
  .formatToParts(new Date(value)).find(part => part.type === "timeZoneName")?.value.slice(3) || "+00:00";
const idleBlocked = (timer: ActiveTimer) => timer.state === "frozen" || timer.idle_gaps.some(gap => !gap.decision);

function DateField({ label, value, change }: { label: string; value: string; change: (value: string) => void }) {
  return <>
    <label>{label}<input type="datetime-local" step="0.001" value={value.replace(/(\.\d{3})\d+$/, "$1")}
      onChange={event => change(event.currentTarget.value)} /></label>
    <details><summary>Exact {label.toLowerCase()} (optional subsecond precision)</summary>
      <label>{label} (ISO local)<input type="text" value={value} placeholder="YYYY-MM-DDTHH:mm:ss.ffffff"
        onChange={event => change(event.currentTarget.value)} /></label>
    </details>
  </>;
}

export function ActiveTimeCorrection({ current, blocked }: { current?: ActiveTimer; blocked: boolean }) {
  const [open, setOpen] = useState<string>();
  const [owners, setOwners] = useState<{ id: string; label: string }[]>([]);
  const launcher = useRef<HTMLDivElement>(null);
  const { control, state } = useTimerWorkspace();
  function launch(timer: ActiveTimer) {
    const state = control.snapshot();
    if (blocked || !state.fresh || state.pending || state.receipt || state.selectedTimerId !== timer.id ||
      state.timers.find(item => item.id === timer.id)?.revision !== timer.revision || idleBlocked(timer)) return;
    setOwners(items => items.some(owner => owner.id === timer.id) ? items : [...items, {
      id: timer.id, label: timer.task_title ?? (timer.task_id ? "Unavailable task" : "Unassigned"),
    }]);
    setOpen(timer.id);
  }
  return <div ref={launcher} className="timer-actions active-correction-actions">
    {current && <button type="button" disabled={blocked || idleBlocked(current)} onClick={() => launch(current)}>Adjust time</button>}
    {state.fresh && owners.filter(owner => !state.timers.some(timer => timer.id === owner.id)).map(owner =>
      <button key={owner.id} type="button" onClick={() => setOpen(owner.id)}>Review unavailable timer draft · {owner.label}</button>)}
    {owners.map(owner => <CorrectionDraft key={owner.id} {...owner} open={open === owner.id} blocked={blocked}
      close={discard => {
        setOpen(undefined);
        if (discard) setOwners(items => items.filter(item => item.id !== owner.id));
        requestAnimationFrame(() => {
          if (document.activeElement !== document.body) return;
          const selected = control.snapshot().selectedTimerId === owner.id;
          const adjust = selected && launcher.current?.querySelector<HTMLButtonElement>("button:not(:disabled)");
          const fallback = launcher.current?.closest(".timer-panel")?.querySelector<HTMLButtonElement>(".timer-choices button[aria-pressed=true]");
          (adjust || fallback)?.focus({ preventScroll: true });
        });
      }} />)}
  </div>;
}

function CorrectionDraft({ id, label, open, blocked, close }: {
  id: string; label: string; open: boolean; blocked: boolean; close: (discard: boolean) => void;
}) {
  const { state, control, noteView } = useTimerWorkspace();
  const [loaded, setLoaded] = useState<Loaded>();
  const [selected, setSelected] = useState<string[]>([]);
  const [fields, setFields] = useState<Fields>({ kind: "set_start", timezone, start: "", end: "", startOffset: "", endOffset: "" });
  const [approval, setApproval] = useState<Correction>();
  const [operation, setOperation] = useState<{ id: string; phase: "initialize" | "apply" }>();
  const [phase, setPhase] = useState<"read" | "preview" | "initialize" | "apply" | "recover">();
  const [dirty, setDirty] = useState(false);
  const [initializeRequired, setInitializeRequired] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  // Closing invalidates only a read/preview request, never a journaled operation.
  const epoch = useRef(0);
  const busy = useRef(false);
  const resource = `/timers/${encodeURIComponent(id)}`;
  const latest = state.timers.find(timer => timer.id === id);
  const ownHold = state.receipt?.outcome === "uncertain" && operation && state.receipt.payload?.operation_id === operation.id;
  const matches = (snapshot: typeof state, capture?: Loaded) => Boolean(capture && snapshot.selectedTimerId === id &&
    snapshot.selectionGeneration === capture.generation && snapshot.timers.find(timer => timer.id === id)?.revision === capture.timer.revision);
  const stale = Boolean(loaded && !matches(state, loaded));
  const candidates = loaded?.candidates ?? [];
  const targets = candidates.filter(candidate => selected.includes(targetKey(candidate.target)));
  const needsInit = initializeRequired || Boolean(latest?.state === "running" && latest.running_start && !latest.running_segment_id);
  const ready = !blocked && !phase && !!latest && !idleBlocked(latest) && state.selectedTimerId === id;
  const fieldLocked = Boolean(phase) || Boolean(ownHold);
  const noteConflict = noteView.current?.hasDraft(id) ?? false;

  function begin(next: NonNullable<typeof phase>) {
    busy.current = true;
    setPhase(next);
    setError("");
    return ++epoch.current;
  }
  function end(token: number) {
    if (epoch.current !== token) return;
    busy.current = false;
    setPhase(undefined);
  }
  function invalidate() {
    setApproval(undefined);
    setStatus("Preview these choices before applying.");
    setError("");
    setDirty(true);
  }
  function dismiss(discard: boolean) {
    ++epoch.current;
    busy.current = false;
    setPhase(undefined);
    setApproval(undefined);
    close(discard || (!dirty && !operation));
  }

  async function load(refresh = false) {
    const before = control.snapshot();
    if (busy.current || before.pending || before.receipt || before.selectedTimerId !== id) return;
    const token = begin("read");
    const generation = before.selectionGeneration;
    setApproval(undefined);
    setStatus("Loading exact intervals…");
    try {
      if (refresh && !await control.refresh()) throw new Error("Latest timer status was not confirmed.");
      const latest = control.snapshot();
      const timer = latest.timers.find(item => item.id === id);
      if (epoch.current !== token) return;
      if (!timer || !latest.fresh || latest.pending || latest.receipt || latest.selectionGeneration !== generation ||
        latest.selectedTimerId !== id || idleBlocked(timer)) throw new Error("Review the selected timer and resolve idle time first.");
      const candidates = await readCorrectionCandidates(timer);
      if (epoch.current !== token) return;
      const capture = { timer, generation, candidates };
      if (!matches(control.snapshot(), capture)) throw new Error("Timer selection or state changed while loading intervals.");
      setLoaded(capture);
      setRefreshRequired(false);
      setSelected(previous => previous.filter(key => candidates.some(candidate => targetKey(candidate.target) === key)));
      setStatus("Intervals loaded. Choose actual intervals and preview before applying.");
    } catch (reason) {
      if (epoch.current === token) {
        setRefreshRequired(true);
        setError(workError(reason));
        setStatus("Refresh intervals to try again. Your input is retained.");
      }
    } finally { end(token); }
  }

  useEffect(() => {
    if (open) void load();
    // Opening or reopening is a read, not an approval. Background polls must
    // not replace candidate revisions/dates under an in-progress review.
  }, [open]);
  useEffect(() => {
    if (!dirty) return;
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);
  useEffect(() => {
    if (!operation) return;
    if (state.lastResult?.operation_id !== operation.id) {
      if (!state.pending && !state.receipt) setOperation(undefined);
      return;
    }
    setApproval(undefined);
    setRefreshRequired(true);
    setOperation(undefined);
    setError("");
    if (operation.phase === "initialize") {
      setInitializeRequired(false);
      setStatus("Time adjustments enabled. Refresh intervals, then choose and preview your change.");
    } else {
      setDirty(false);
      setStatus("Correction acknowledged. Refresh intervals to review any further changes. Refresh never repeats this write.");
    }
  }, [operation, state.lastResult, state.pending, state.receipt]);

  function currentCapture() {
    const snapshot = control.snapshot();
    return ready && !refreshRequired && !busy.current && !snapshot.pending && !snapshot.receipt && snapshot.fresh && matches(snapshot, loaded);
  }
  async function preview() {
    if (!currentCapture() || needsInit) return;
    setApproval(undefined);
    const token = begin("preview");
    setStatus("Preparing signed preview…");
    try {
      if (!targets.length || (fields.kind !== "exclude" && targets.length !== 1)) throw new Error("Choose one actual interval for a start edit, or one or more for a break.");
      const target = targets.length === 1 ? targets[0].target : { kind: "selection" as const, targets: targets.map(item => item.target) };
      const request = { target, change: correctionChange(fields) };
      const signed = await control.previewCorrection(resource, request);
      if (epoch.current !== token) return;
      const signedRevision = "plan" in signed ? signed.plan.timer_revision : signed.timer_revision;
      const snapshot = control.snapshot();
      if (!snapshot.fresh || snapshot.pending || snapshot.receipt || !matches(snapshot, loaded) ||
        !signed.signature || signed.resource !== resource || signedRevision !== loaded?.timer.revision ||
        signed.action !== fields.kind || !sameCorrectionRequest(signed.request, request)) {
        throw new Error("Approval no longer matches this timer or request. Refresh intervals and preview again.");
      }
      setApproval(signed);
      setStatus("Review the signed before and after intervals. Nothing has been changed.");
    } catch (reason) {
      if (epoch.current === token) {
        setInitializeRequired((reason as { code?: string })?.code === "correction_initialization_required");
        setError(`Preview refused: ${workError(reason)} No mutation sent.`);
        setStatus("");
      }
    } finally { end(token); }
  }

  async function write(action: "initialize" | "apply") {
    if (busy.current || !ready || (action === "apply" && (!approval || !currentCapture()))) return;
    const snapshot = control.snapshot();
    if (!snapshot.fresh || snapshot.pending || snapshot.receipt || snapshot.selectedTimerId !== id) return;
    if (action === "apply" && noteView.current?.hasDraft(id)) {
      setError("Save or discard this timer’s Entry note draft before applying. Your correction draft is retained.");
      return;
    }
    const signed = approval;
    setApproval(undefined); // Rejection always needs explicit fresh review; recovery uses the journal.
    const token = begin(action);
    setStatus(action === "apply" ? "Applying approved correction…" : "Enabling time adjustments…");
    try {
      const sending = action === "apply" && signed ? control.commitCorrection(resource, signed) : control.initializeCorrections();
      const receipt = control.snapshot().receipt;
      const operationId = receipt?.url === (action === "apply" ? `${resource}/correction` : "/timers/correction-initialize") ? receipt.payload?.operation_id : undefined;
      if (operationId) setOperation({ id: operationId, phase: action });
      if (!await sending) {
        const snapshot = control.snapshot();
        if (!snapshot.receipt) { setOperation(undefined); setRefreshRequired(true); }
        setError(`${snapshot.message || "Operation not confirmed."} ${snapshot.receipt?.outcome === "uncertain" ? "Check the saved operation; do not send a new correction." : "Draft retained. Refresh intervals and request a new preview."}`);
        setStatus("");
      }
    } catch (reason) { setError(workError(reason)); setStatus(""); }
    finally { end(token); }
  }

  async function recover(retry: boolean) {
    const receipt = control.snapshot().receipt;
    if (!ownHold || busy.current || control.snapshot().pending || receipt?.outcome !== "uncertain" || receipt.payload?.operation_id !== operation?.id) return;
    const token = begin("recover");
    try {
      if (retry) await control.retry(); else await control.recover();
      if (!control.snapshot().receipt && control.snapshot().lastResult?.operation_id !== operation?.id) {
        setOperation(undefined);
        setRefreshRequired(true);
        setError(`${control.snapshot().message} Draft retained. Refresh intervals and preview again.`);
      }
    } finally { end(token); }
  }

  if (!open) return null;
  const submitting = phase === "apply" || phase === "initialize" || phase === "recover";
  const changeField = <K extends keyof Fields>(key: K, value: Fields[K]) => { invalidate(); setFields(previous => ({ ...previous, [key]: value })); };
  return <WorkDialog title={`Adjust recorded time · ${label}`} onClose={() => dismiss(false)} blocking={submitting}>
    <p>Timer ID: {id}. Adjust actual intervals only; schedules and other timers are unchanged.</p>
    {!latest && <p role="status">This timer is unavailable. This draft cannot be applied or moved to another timer.</p>}
    <fieldset className="correction-targets" disabled={fieldLocked}>
      <legend>Which work interval?</legend>
      {!candidates.length && <p>No intervals available. Refresh intervals or enable time adjustments if required.</p>}
      {candidates.map(candidate => {
        const key = targetKey(candidate.target);
        return <label key={key}><input type="checkbox" checked={selected.includes(key)} onChange={event => {
          invalidate();
          setSelected(event.currentTarget.checked ? [...selected, key] : selected.filter(item => item !== key));
          if (!fields.start && !fields.startOffset && fields.timezone === timezone) {
            const offset = localOffset(candidate.start);
            setFields(previous => ({ ...previous, startOffset: offset, endOffset: candidate.end ? localOffset(candidate.end) : "" }));
          }
        }} />
          <span><strong>{targetLabel(candidate.target)}</strong> · {candidate.target.kind === "saved" ? candidate.target.work_id : candidate.target.segment_id}
            <br />{candidate.end ? <WorkInterval start={candidate.start} end={candidate.end} /> :
              <><time dateTime={candidate.start}>{workTime(candidate.start)}</time> – Still recording (no fixed end)</>}
            <br /><CorrectionOwnership candidate={candidate} />{candidate.note && <><br />Entry note: {candidate.note}</>}
          </span>
        </label>;
      })}
    </fieldset>
    <fieldset className="correction-fields" disabled={fieldLocked}>
      <legend>Change</legend>
      <label>Adjustment<select value={fields.kind} onChange={event => changeField("kind", event.currentTarget.value as Fields["kind"])}>
        <option value="set_start">Change start time</option><option value="exclude">Remove a break</option>
      </select></label>
      <label>Time zone (IANA name)<input value={fields.timezone} onChange={event => changeField("timezone", event.currentTarget.value)} /></label>
      <DateField label={fields.kind === "exclude" ? "Break starts" : "New start"} value={fields.start} change={value => changeField("start", value)} />
      <label>Start UTC offset<input value={fields.startOffset} placeholder="+00:00 or -04:00" onChange={event => changeField("startOffset", event.currentTarget.value)} /></label>
      {fields.kind === "exclude" && <>
        <DateField label="Break ends" value={fields.end} change={value => changeField("end", value)} />
        <label>End UTC offset<input value={fields.endOffset} placeholder="+00:00 or -05:00" onChange={event => changeField("endOffset", event.currentTarget.value)} /></label>
      </>}
      <p>Use complete dates and explicit UTC offsets for the chosen time zone. A break must leave positive work in every selected interval.</p>
    </fieldset>
    {stale && <p role="alert">Timer selection or revision changed. Refresh intervals to review again; your input is retained.</p>}
    {noteConflict && <p>Save or discard this timer’s Entry note draft before applying.</p>}
    {needsInit && <p>Enable time adjustments explicitly before the first edit. This does not change your times.</p>}
    <p role="status">{status}</p>
    {error && <p role="alert">{error}</p>}
    {ownHold && <p role="status">{state.message}</p>}
    {approval && !stale && <TimerCorrectionPreview approval={approval} candidates={targets} />}
    <div className="work-editor-actions">
      <button type="button" disabled={!!phase || state.pending || !!state.receipt || state.selectedTimerId !== id}
        onClick={() => void load(true)}>Refresh intervals</button>
      {needsInit ? <button type="button" disabled={!ready} onClick={() => void write("initialize")}>Enable time adjustments</button> :
        <button type="button" disabled={!ready || !loaded || stale || refreshRequired || !targets.length} onClick={() => void preview()}>Preview changes</button>}
      {approval && !stale && <button type="button" disabled={!ready || noteConflict} onClick={() => void write("apply")}>Apply changes</button>}
      {ownHold && <>
        <button type="button" disabled={!!phase || state.pending} onClick={() => void recover(false)}>Check saved operation</button>
        <button type="button" disabled={!!phase || state.pending} onClick={() => void recover(true)}>Retry same operation</button>
      </>}
      <button type="button" disabled={submitting} onClick={() => dismiss(false)}>Close{dirty ? " (keep draft)" : ""}</button>
      {dirty && <button type="button" disabled={submitting || !!ownHold} onClick={() => dismiss(true)}>Discard adjustment draft</button>}
    </div>
  </WorkDialog>;
}
