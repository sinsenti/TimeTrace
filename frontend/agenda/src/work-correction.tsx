import { useEffect, useRef, useState } from "react";
import type { components } from "./api.generated";
import type { TimerController, TimerState } from "./timer-workspace";
import { type WorkRow, workApi } from "./work-api";
import { WorkDialog, WorkInterval, localWorkInput, workError } from "./work-fields";

type Schema = components["schemas"];
type Change = Schema["SavedPreviewRequest"]["change"];
type Approval = Schema["SavedCorrectionEnvelope"];

// Inject the shared controller. The signed envelope goes back intact, not a browser-built after-state.
export type SavedCorrectionBinding = {
  control: Pick<TimerController, "initializeCorrections" | "previewCorrection" | "commitCorrection" | "recover" | "retry">;
  state: Pick<TimerState, "pending" | "receipt" | "lastResult" | "message">;
};

function offsetFor(value: string) {
  const minutes = -new Date(value).getTimezoneOffset();
  const abs = Math.abs(minutes);
  return `${minutes < 0 ? "-" : "+"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

function explicitInstant(local: string, offset: string) {
  const match = /^([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(offset);
  if (!match || +match[2] > 23 || +match[3] > 59 || +(match[4] || 0) > 59) {
    throw new Error("Enter an explicit UTC offset such as -04:00 or -05:00 for a repeated hour.");
  }
  const seconds = (match[1] === "-" ? -1 : 1) * (+match[2] * 3600 + +match[3] * 60 + +(match[4] || 0));
  const value = Date.parse(`${local}Z`);
  if (!Number.isFinite(value)) throw new Error("Choose a complete local date and time.");
  return { utc: new Date(value - seconds * 1000).toISOString(), seconds };
}

function Review({ approval }: { approval: Approval }) {
  const { plan, request: { change } } = approval;
  const timeZone = change.kind === "step_start" ? undefined : change.timezone;
  return <section className="work-preview" aria-label="Signed correction preview">
    {timeZone && <p>Reviewed timezone: {timeZone}</p>}
    {(["before", "after"] as const).map((label) => {
      const side = plan[label];
      const rows = Array.isArray(side) ? side : [side];
      return <div key={label}><h3>{label === "before" ? "Before" : "Retained after"}</h3>
        <ul>{rows.map((row) => <li key={`${row.start_utc}|${row.end_utc}`}>
          <WorkInterval start={row.start_utc} end={row.end_utc} timeZone={timeZone} />
        </li>)}</ul>
      </div>;
    })}
    <p>{plan.action === "exclude" ? `${plan.removed_seconds} seconds of selected work removed; ${plan.already_uncredited_seconds} seconds already uncredited; ${plan.unselected_covered_seconds} seconds of unselected coverage unchanged.`
      : `${plan.duration_seconds} seconds retained.`}</p>
    {plan.action === "set_start" && plan.presentation?.day_rebucket === "True" &&
      <p>Recorded start day changes from {plan.presentation.before_local_day} to {plan.presentation.after_local_day}.</p>}
    <p>Only this saved work is corrected. Schedules stay unchanged. Ratings remain on the original identity and are not copied to a new fragment.</p>
    {[...new Set([...approval.warnings, ...plan.warnings])].map((warning) => <p key={warning}>{warning}</p>)}
  </section>;
}

export function WorkCorrection({ binding, row, onClose, onApplied }: {
  binding: SavedCorrectionBinding; row: WorkRow; onClose: () => void; onApplied: () => void;
}) {
  const [target, setTarget] = useState(row);
  const [mode, setMode] = useState("step_start");
  const [step, setStep] = useState(300);
  const [start, setStart] = useState(() => localWorkInput(row.start_time));
  const [end, setEnd] = useState(() => localWorkInput(row.end_time ?? row.start_time));
  const [startOffset, setStartOffset] = useState(() => offsetFor(row.start_time));
  const [endOffset, setEndOffset] = useState(() => offsetFor(row.end_time ?? row.start_time));
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [preview, setPreview] = useState<Approval>();
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [needsInit, setNeedsInit] = useState(false);
  const [busy, setBusy] = useState<"read" | "preview" | "apply" | "init" | "recover">();
  const resource = `/recorded-work/${encodeURIComponent(target.id)}` as const;
  const ownOperation = useRef<string | undefined>(undefined);
  const reported = useRef(false);
  const { control, state } = binding;
  const receipt = state.receipt;
  const hold = Boolean(receipt && receipt.outcome !== "acknowledged");
  const ownHold = hold && receipt?.url === `${resource}/correction`;
  const initHold = hold && receipt?.url === "/timers/correction-initialize";
  const locked = state.pending || hold;
  const disabled = Boolean(busy) || locked;
  const finish = () => {
    if (!reported.current) { reported.current = true; onApplied(); }
  };
  useEffect(() => {
    if (ownOperation.current && state.lastResult?.operation_id === ownOperation.current) finish();
  });

  function change(): Change {
    if (mode === "step_start") return { kind: "step_start", credited_delta_seconds: step };
    const first = explicitInstant(start, startOffset);
    if (mode === "set_start") return { kind: "set_start", start_utc: first.utc, offset_seconds: first.seconds,
      timezone: zone, local_datetime: start };
    const last = explicitInstant(end, endOffset);
    return { kind: "exclude", start_utc: first.utc, end_utc: last.utc, timezone: zone, start_local_datetime: start,
      end_local_datetime: end, start_offset_seconds: first.seconds, end_offset_seconds: last.seconds };
  }

  function invalidate() {
    setPreview(undefined);
    setStatus("Preview these choices before applying.");
    setError("");
  }

  async function request() {
    if (disabled) return;
    invalidate();
    setBusy("preview");
    setStatus("Preparing signed preview…");
    try {
      const signed = await control.previewCorrection(resource, { target: { kind: "saved", work_id: target.id,
        expected_revision: target.revision }, change: change() });
      if (signed?.resource !== resource || !signed.plan?.before || !signed.plan.after || !Array.isArray(signed.warnings)) {
        throw new Error("Invalid saved-work approval; no changes sent.");
      }
      setPreview(signed);
      setNeedsInit(false);
      setStatus("Review before and retained after intervals. Nothing has been changed.");
    } catch (reason) {
      setNeedsInit((reason as { code?: string })?.code === "correction_initialization_required" || /initialization is required/i.test(workError(reason)));
      setError(`Preview refused: ${workError(reason)} No change sent.`);
      setStatus("");
    } finally { setBusy(undefined); }
  }

  async function refresh() {
    if (disabled) return;
    invalidate();
    setBusy("read");
    try {
      setTarget(await workApi.readWork(row.id));
      setStatus("Latest interval loaded. Your input is retained. Request a new preview before applying.");
    } catch (reason) { setError(workError(reason)); }
    finally { setBusy(undefined); }
  }

  async function initialize() {
    if (disabled || !needsInit) return;
    setBusy("init");
    setError("");
    try {
      if (await control.initializeCorrections()) {
        setNeedsInit(false);
        setStatus("Time adjustments enabled. Choose Preview correction to review your change.");
      } else setError("Time adjustment setup was not acknowledged. Check the shared operation status.");
    } catch (reason) { setError(workError(reason)); }
    finally { setBusy(undefined); }
  }

  async function apply() {
    if (disabled || !preview) return;
    setBusy("apply");
    setStatus("Applying the approved correction…");
    setError("");
    const signed = preview;
    setPreview(undefined);
    try {
      if (await control.commitCorrection(resource, signed)) finish();
      else {
        setError("Correction not acknowledged. If the review is stale, refresh the interval and review again. If an operation is held, recover it before another write.");
        setStatus("");
      }
    } catch (reason) { setError(workError(reason)); setStatus(""); }
    finally { setBusy(undefined); }
  }

  async function recover(retry: boolean) {
    if (busy || state.pending || (!ownHold && !initHold)) return;
    ownOperation.current = ownHold ? receipt?.payload?.operation_id : undefined;
    setBusy("recover");
    try {
      const result = await (retry ? control.retry() : control.recover());
      if (retry && result === true && ownHold) finish();
      if (retry && result === true && initHold) setNeedsInit(false);
    } catch (reason) { setError(workError(reason)); }
    finally { setBusy(undefined); }
  }

  return <WorkDialog title="Correct saved time" onClose={onClose}
    blocking={busy === "apply" || busy === "init" || busy === "recover"}
    protectDraft={!hold && (Boolean(preview) || mode !== "step_start" || step !== 300)}>
    <p>Selected recorded interval: <WorkInterval start={target.start_time} end={target.end_time} /></p>
    <p>Changes require a signed review. Excluding time must leave positive work; use separate deletion to remove an entire entry.</p>
    <fieldset disabled={disabled} onChange={invalidate}>
      <label>Correction type<select value={mode} onChange={(event) => setMode(event.target.value)}>
        <option value="step_start">Adjust start by five minutes</option>
        <option value="set_start">Set an exact start</option>
        <option value="exclude">Exclude an exact interval</option>
      </select></label>
      {mode === "step_start" ? <label>Start adjustment<select value={step} onChange={(event) => setStep(Number(event.target.value))}>
        <option value={300}>Move start earlier by 5 minutes</option>
        <option value={-300}>Move start later by 5 minutes</option>
      </select></label> : <>
        <label>{mode === "exclude" ? "Exclusion starts" : "New start"}<input type="datetime-local" step="0.001" value={start} onChange={(event) => setStart(event.target.value)} /></label>
        <label>Start UTC offset<input value={startOffset} onChange={(event) => setStartOffset(event.target.value)} /></label>
        {mode === "exclude" && <>
          <label>Exclusion ends<input type="datetime-local" step="0.001" value={end} onChange={(event) => setEnd(event.target.value)} /></label>
          <label>End UTC offset<input value={endOffset} onChange={(event) => setEndOffset(event.target.value)} /></label>
        </>}
        <label>IANA timezone<input value={zone} onChange={(event) => setZone(event.target.value)} /></label>
        <p>Verify offsets for the chosen date. The daemon rejects mismatches and nonexistent local times.</p>
      </>}
    </fieldset>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    {state.message && <p role="status">{state.message}</p>}
    {preview && <Review approval={preview} />}
    {hold && <section aria-label="Operation recovery">
      <p>Another or unconfirmed timer/work operation is held. No new correction can be sent.</p>
      {(ownHold || initHold) && <div className="work-editor-actions">
        <button type="button" disabled={Boolean(busy) || state.pending} onClick={() => recover(false)}>Check saved operation</button>
        <button type="button" disabled={Boolean(busy) || state.pending} onClick={() => recover(true)}>Retry same operation</button>
      </div>}
    </section>}
    <div className="work-editor-actions">
      <button type="button" onClick={onClose} disabled={busy === "apply" || busy === "init" || busy === "recover"}>Discard draft and close</button>
      <button type="button" disabled={disabled} onClick={refresh}>Refresh saved interval</button>
      {needsInit ? <button type="button" disabled={disabled} onClick={initialize}>Enable time adjustments</button>
        : <button type="button" disabled={disabled} onClick={request}>Preview correction</button>}
      {preview && <button type="button" disabled={disabled} onClick={apply}>Apply approved correction</button>}
    </div>
  </WorkDialog>;
}