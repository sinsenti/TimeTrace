import { WorkAssociation } from "./work-association";
import { useState } from "react";
import { localDay } from "./local-day";
import { revisionHref } from "./revision/context";
import { useTimerWorkspace } from "./timer-workspace";
import { useWorkLink } from "./google/work-controls";
import { WorkHttpError, type WorkRow, workApi } from "./work-api";
import { type SavedCorrectionBinding, WorkCorrection } from "./work-correction";
import { WorkDialog, WorkInterval, workError } from "./work-fields";

type Action = "note" | "remove";

function WorkRevisionAction({ action, row, title, onClose, onChanged }: {
  action: Action; row: WorkRow; title: string; onClose: () => void;
  onChanged: (message: string, id: string | null) => void;
}) {
  const [target, setTarget] = useState(row);
  const [note, setNote] = useState(row.notes ?? "");
  const [pending, setPending] = useState<"write" | "check">();
  const [hold, setHold] = useState<"stale" | "uncertain">();
  const [latest, setLatest] = useState<WorkRow>();
  const [error, setError] = useState("");
  const removing = action === "remove";
  const permitted = !pending && !hold && (removing || note !== (target.notes ?? ""));

  async function apply() {
    if (!permitted) return;
    setPending("write");
    setError("");
    try {
      if (removing) {
        await workApi.remove(target.id, target.revision);
        onChanged("Recorded entry deleted.", null);
      } else {
        const saved = await workApi.saveNote(target.id, target.revision, note);
        onChanged("Entry note saved.", saved.id);
      }
      onClose();
    } catch (reason) {
      const status = reason instanceof WorkHttpError ? reason.status : null;
      if (status === 409 || status === 404) {
        setHold("stale");
        setError(`${workError(reason)} Check the latest entry before making another change.`);
      } else if (!status || status >= 500) {
        setHold("uncertain");
        setError("Change not confirmed. Check saved work before attempting any further edits. The check does not write.");
      } else setError(workError(reason));
    } finally { setPending(undefined); }
  }

  async function check() {
    if (pending) return;
    setPending("check");
    setError("");
    setLatest(undefined);
    try {
      const result = await workApi.readWork(target.id);
      if (!removing && hold === "uncertain" && (result.notes ?? "") === note) {
        onChanged("The saved entry has the requested note.", result.id);
        onClose();
      } else {
        setLatest(result);
        setError("Review the latest saved interval and note. No request was repeated.");
      }
    } catch (reason) {
      if (reason instanceof WorkHttpError && reason.status === 404) {
        onChanged(removing ? "Recorded entry is no longer present." : "This recorded entry no longer exists.", null);
        onClose();
      } else setError(`Could not check the saved entry: ${workError(reason)}`);
    } finally { setPending(undefined); }
  }

  return <WorkDialog title={removing ? "Delete recorded entry?" : "Edit entry note"}
    blocking={pending === "write"} protectDraft={!removing && note !== (target.notes ?? "")} confirmDraftOnEscape onClose={onClose}>
    <p>{title} · <WorkInterval start={target.start_time} end={target.end_time} /></p>
    {removing ? <>
      <p>Delete the entire interval, including any work outside the linked schedule, its entry note and attached ratings.</p>
      <p>The task, plans and other entries stay unchanged. This cannot be undone.</p>
      {target.notes && <p className="notes">Entry note: {target.notes}</p>}
    </> : <label>Entry note (not task description)<textarea value={note} maxLength={100_000}
      disabled={Boolean(pending) || hold === "uncertain"} onChange={(event) => setNote(event.target.value)} /></label>}
    {pending && <p role="status">{pending === "write" ? removing ? "Deleting entry…" : "Saving note…" : "Checking saved entry…"}</p>}
    {error && <p role="alert">{error}</p>}
    {latest && <section className="work-preview" aria-label="Latest saved entry">
      <p><WorkInterval start={latest.start_time} end={latest.end_time} /></p>
      <p className="notes">Saved note: {latest.notes || "None"}</p>
      <button type="button" disabled={Boolean(pending)} onClick={() => {
        setTarget(latest); setLatest(undefined); setHold(undefined); setError("");
      }}>{removing ? "Review deletion of latest entry" : "Use latest entry revision, keep my draft"}</button>
    </section>}
    <div className="work-editor-actions">
      <button type="button" onClick={onClose} disabled={pending === "write"}>{removing ? "Cancel deletion" : "Discard note draft"}</button>
      {hold ? <button type="button" disabled={Boolean(pending)} onClick={check}>
        {removing ? "Check deletion (read only)" : "Check saved note (read only)"}
      </button> : <button type="button" disabled={!permitted} onClick={apply}>{removing ? "Delete entire entry" : "Save entry note"}</button>}
    </div>
  </WorkDialog>;
}

export type WorkIntent = { action: Action | "correct" | "association"; row: WorkRow; title: string; launcher: HTMLButtonElement };

export function WorkInspectorActions({ row, title, onIntent, hosted = false }: {
  hosted?: boolean; row: WorkRow; title: string; onIntent: (intent: WorkIntent) => void;
}) {
  const correction = useTimerWorkspace();
  const googleLink = useWorkLink(row.id);
  const googleHeld = googleLink && !["canceled", "removed", "deleted"].includes(googleLink.state);
  const launch = (action: WorkIntent["action"], launcher: HTMLButtonElement) => onIntent({ action, row, title, launcher });
  const lineage = row.correction_lineage?.rating_source_work_id;
  const receipt = correction.state.receipt;
  const correctionHeld = receipt?.outcome === "uncertain" && isSavedWorkCorrection(receipt.url);
  return <div className="work-inspector-actions">
    {row.scheduled_session_id && <p className="muted">Linked plan ID: {row.scheduled_session_id}</p>}
    {typeof lineage === "string" && <p>{lineage === row.id ? "Corrected original: ratings remain on this identity."
      : `Part of corrected original ${lineage}; not an independent rating.`}{" "}
      <a href={`/rating-entries?target_type=session&target_id=${encodeURIComponent(lineage)}`} target="_blank" rel="noopener noreferrer">
        View original rating inputs (read only)
      </a></p>}
    {!hosted && <p><a href={revisionHref(localDay(new Date(row.start_time)), "sessions", { session: row.id })} target="_blank" rel="noopener">
      Review this interval and its ratings
    </a></p>}
    {row.tags && <p>Tags: {row.tags}</p>}
    {correctionHeld && <p className="muted">Resolve the saved correction before editing a note or deleting work.</p>}
    {googleHeld && <p className="muted">This entry is linked to Google. Use the Recorded Work sync actions for changes.</p>}
    {!googleHeld && <div className="work-editor-actions">
      {!hosted && <button type="button" disabled={correctionHeld} onClick={event => launch("note", event.currentTarget)}>Edit entry note</button>}
      <button type="button" onClick={event => launch("correct", event.currentTarget)}>Adjust saved actual time</button>
      {hosted ? <button type="button" disabled={correctionHeld} onClick={event => launch("association", event.currentTarget)}>Change scheduled-session association</button>
        : <button type="button" disabled={correctionHeld} onClick={event => launch("remove", event.currentTarget)}>Delete entry…</button>}
    </div>}
  </div>;
}

export function WorkInspectorEditor({ intent: { action, row, title, launcher }, onClose, onChanged }: {
  intent: WorkIntent; onClose: () => void; onChanged: (message: string, id: string | null) => void;
}) {
  const correction: SavedCorrectionBinding = useTimerWorkspace();
  function close() {
    onClose();
    requestAnimationFrame(() => {
      if (!launcher.isConnected || launcher.disabled) document.getElementById("details-title")?.focus({ preventScroll: true });
    });
  }
  return action === "association" ? <WorkAssociation row={row} onClose={close} onApplied={() => {
    onChanged("Scheduled-session association acknowledged.", row.id); close();
  }} /> : action === "correct" ? <WorkCorrection binding={correction} row={row} onClose={close}
    onApplied={() => {
      onChanged("Saved work correction acknowledged. Refreshing the ledger does not repeat this correction.", row.id);
      close();
    }} /> : <WorkRevisionAction action={action} row={row} title={title} onClose={close} onChanged={onChanged} />;
}

function isSavedWorkCorrection(url?: string) {
  return /^\/recorded-work\/[^/]+\/(correction|association)$/.test(url ?? "");
}

export function SavedWorkRecovery() {
  const { control, state } = useTimerWorkspace();
  const receipt = state.receipt;
  if (receipt?.outcome !== "uncertain" || !receipt.payload?.operation_id ||
      !isSavedWorkCorrection(receipt.url)) return null;
  const association = receipt.url?.endsWith("/association");
  return <div className="work-notice">
    <p role="status">Saved work correction not confirmed. Check status or retry only that same approved operation.</p>
    <div className="work-editor-actions">
      <button type="button" disabled={state.pending} onClick={() => void control.recover()}>{association ? "Check saved association" : "Check saved correction"}</button>
      {!association && <button type="button" disabled={state.pending} onClick={() => void control.retry()}>Retry same saved correction</button>}
    </div>
  </div>;
}
