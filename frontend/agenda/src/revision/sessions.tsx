import { useEffect, useRef, useState } from "react";
import { localDay } from "../local-day";
import { legacyUiEnabled, pageHref, previewRoutes } from "../preview-routes";
import { useRead } from "../use-read";
import { taskDetailHref } from "../task-detail/context";
import { SessionRow } from "./day";
import { ratingSource, readSession, readSessions, readWork, writes, type Session, type SessionWrite } from "./data";
import { confirm, errorText, handleSave, HistoricalRatings, RatingFields, saveShortcut, useReview } from "./editor";

type SessionEvidence = Awaited<ReturnType<typeof readSession>>["value"];
const sessionFields = ({ row }: SessionEvidence): SessionWrite => ({ tags: row.tags, notes: row.notes ?? "", review_skipped: row.review_skipped });

export function SessionEditor({ id, close, jump, changed, fallback, returnTo }: {
  id: string; close: () => void; jump: (id: string) => void; changed: (deleted?: boolean) => void; fallback: string; returnTo: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeControl = useRef<HTMLButtonElement>(null);
  const [resetPending, setResetPending] = useState(false);
  // Keep the reset acknowledgement even if the follow-up exemption write failed.
  const cleared = useRef(false);
  const editor = useReview(id, readSession, sessionFields);
  const evidence = editor.value, fields = editor.fields;
  const recorded = evidence?.recorded;
  const saved = evidence?.row;
  const fragment = evidence != null && evidence.target !== id;
  const ready = editor.ready && !editor.busy && !editor.loading;
  useEffect(() => { dialog.current?.showModal(); closeControl.current?.focus(); }, []);

  async function requestClose() {
    if (editor.busy) return;
    if (!editor.dirty || await confirm("Discard session draft", "Close without saving this session draft? Acknowledged writes remain saved.", "Close without saving")) close();
  }
  async function save() {
    if (!fields || !ready || fragment || resetPending) return;
    const normalized = { ...fields, notes: fields.notes?.trim(), tags: fields.tags?.trim() };
    const success = await editor.save({ type: "session", id }, recorded ? undefined : normalized, recorded ? undefined : async body => {
      const updated = await writes.session(id, body);
      if (updated?.id !== id) throw new Error("Missing exact session acknowledgement.");
      editor.setFields(current => current === fields ? body : current);
      editor.setValue(current => current ? { ...current, row: { ...current.row, ...updated } } : current);
      changed();
    });
    if (success) changed();
  }
  async function reset() {
    let resetCompleted = false;
    await editor.sequence(async () => {
      const action = recorded ? "Remove ratings" : "Reset review";
      if (!await confirm(action, recorded ? "Remove ratings from this original interval? Its recorded work is unchanged."
        : "Remove ratings for this session and clear its session exemption? A task exemption still applies.", action)) return "Reset cancelled.";
      if (!cleared.current) {
        await writes.clearRatings("session", id);
        cleared.current = true;
        setResetPending(true);
        changed();
      }
      if (!recorded) {
        try { await writes.session(id, { review_skipped: false }); }
        catch (error) { throw new Error(`Ratings removed; session exemption still needs clearing. Retry Reset review. ${errorText(error)}`); }
      }
      changed();
      resetCompleted = true;
      return "Review reset.";
    }).then(async () => {
      if (resetCompleted) { cleared.current = false; setResetPending(false); await editor.refresh(true, "Review reset."); }
    });
  }
  const agenda = saved && pageHref(previewRoutes.agenda.preview, { date: localDay(new Date(saved.start_time)), entry: id });
  return <dialog className="revision-dialog" ref={dialog} aria-labelledby="revision-session-title" onCancel={e => { e.preventDefault(); void requestClose(); }}>
    <div className="revision-line"><h2 id="revision-session-title">Session review</h2>
      <button type="button" ref={closeControl} disabled={editor.busy} onClick={() => void requestClose()}>Close session review</button></div>
    <p role="status">{editor.message}</p>
    <div className="revision-line"><button type="button" disabled={editor.busy || editor.loading} onClick={() => void editor.refresh()}>Refresh session and ratings</button>
      {legacyUiEnabled() && <a href={fallback} target="_blank" rel="noopener">Current Revision with this interval</a>}</div>
    {evidence && saved && fields && <>
      <p className="revision-id">Selected interval: {id}</p>
      <p>{new Date(saved.start_time).toLocaleString()} – {saved.end_time ? new Date(saved.end_time).toLocaleString() : "Open"}</p>
      {saved.task && saved.task_id && <p className="revision-line"><span>{saved.task.title}</span>
        <a className="revision-task-link" href={taskDetailHref(saved.task_id, returnTo)} target="_blank" rel="noopener">Open exact Task details (new tab)</a>
      </p>}
      {recorded?.scheduled_session_id && <p>Linked plan: {evidence.plan ? <a href={pageHref(previewRoutes.calendar.preview,
        { date: localDay(new Date(evidence.plan.start_time)), entry: recorded.scheduled_session_id, view: "timeGridDay" })} target="_blank" rel="noopener">{recorded.scheduled_session_id}</a>
        : recorded.scheduled_session_id}</p>}
      {(editor.ratings.some(draft => draft.original && !draft.original.dismissed) || editor.historical.some(entry => !entry.dismissed)) && <p>{fragment ? "Original reviewed" : "Reviewed"}</p>}
      {(saved.review_skipped || saved.task?.requires_session_review === false) && <p>Exempt {saved.task?.requires_session_review === false ? "(task policy)" : "(session)"}</p>}
      {recorded ? <div className="revision-callout">
        <p>{fragment ? "Corrected fragment — not an independent rating." : ratingSource(recorded) ? "Corrected original — ratings remain on this identity." : "Recorded work"}</p>
        <p>Tags: {recorded.tags || "#general"}</p><p className="revision-note">Entry note: {recorded.notes || "None"}</p>
        <a href={agenda || undefined} target="_blank" rel="noopener">Open this interval in Agenda for note, correction or deletion</a>
        <p>Recorded-work fields and deletion belong to Agenda. Session exemption is not editable for explicit recorded work.</p>
      </div> : <p>Uncertain legacy session · review and session exemption are independent.</p>}
      <HistoricalRatings entries={editor.historical} />
      {fragment ? <section aria-label="Original session ratings">
        <p className="revision-id">Original rating identity: {evidence.target}</p>
        {evidence.original ? <button type="button" onClick={() => jump(evidence.target)}>Open original rating owner</button>
          : <p>The original interval is unavailable. Historical ratings below are read only.</p>}
        {editor.ratings.filter(draft => draft.original).map(({ scale, original }) => <p key={scale.id}>{scale.name}: {original?.dismissed ? "Dismissed" : original?.score}</p>)}
        {!editor.ratings.some(draft => draft.original) && <p>No current scale entries on the original identity.</p>}
      </section> : <form onSubmit={handleSave(save)} onKeyDown={saveShortcut}>
        {!recorded && <>
          <label>Tags<input value={fields.tags ?? ""} onChange={e => editor.setFields({ ...fields, tags: e.currentTarget.value })} /></label>
          <label>Session notes<textarea value={fields.notes ?? ""} onChange={e => editor.setFields({ ...fields, notes: e.currentTarget.value })} /></label>
          <label className="revision-check"><input type="checkbox" checked={fields.review_skipped ?? false}
            onChange={e => editor.setFields({ ...fields, review_skipped: e.currentTarget.checked })} /> Exempt this session</label>
        </>}
        <RatingFields drafts={editor.ratings} update={editor.setRatings} disabled={resetPending} />
        <div className="revision-line"><button type="submit" disabled={!ready || resetPending}>{recorded ? "Save ratings" : "Save session review"}</button>
          <button type="button" disabled={!ready} onClick={() => void reset()}>{recorded ? "Remove ratings" : "Reset review"}</button>
          {!recorded && <button type="button" disabled={!ready} onClick={() => void editor.sequence(async () => {
            if (!await confirm("Delete session log", "Delete only this session log? This cannot be undone.", "Delete session log")) return "Deletion cancelled.";
            try { await writes.deleteSession(id); }
            catch (error) { throw new Error(`Deletion was not confirmed. Refresh to check before repeating it. ${errorText(error)}`); }
            changed(true); return "Session deleted.";
          })}>Delete session log…</button>}
        </div>
      </form>}
    </>}
  </dialog>;
}

export function Sessions({ version, open }: { version: number; open: (row: Session) => void }) {
  const state = useRead(readSessions, String(version));
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const quick = useRef(new Set<string>());
  const [waiting, setWaiting] = useState<string[]>([]);
  const [last, setLast] = useState<Awaited<ReturnType<typeof readSessions>>>();
  useEffect(() => {
    if (state.read.status === "ready") {
      const data = state.read.data;
      setLast(previous => ({ rows: data.rows, tasks: data.tasks ?? previous?.tasks ?? null, ratings: data.ratings ?? previous?.ratings ?? null }));
    }
  }, [state.read]);
  const tasks = new Map(last?.tasks?.map(task => [task.id, task]));
  const rated = new Set(last?.ratings?.filter(rating => !rating.dismissed).map(rating => rating.target_id));
  const rows = (last?.rows ?? []).map(row => {
    const task = row.task_id ? tasks.get(row.task_id) : undefined;
    const exempt = row.review_skipped || task?.requires_session_review === false;
    const reviewed = last?.ratings ? rated.has(row.id) : null;
    return { row: { ...row, task }, exempt, reviewed, missed: reviewed === false && !exempt && (!row.task_id || last?.tasks != null) };
  }).filter(item => (filter === "all" || filter === "reviewed" && item.reviewed || filter === "missed" && item.missed || filter === "exempt" && item.exempt) &&
    (!search.trim() || [item.row.notes, item.row.tags, item.row.task?.title].some(value => value?.toLowerCase().includes(search.trim().toLowerCase()))))
    .sort((a, b) => +new Date(b.row.start_time) - +new Date(a.row.start_time));
  const stale = state.read.status === "ready" && (!state.read.data.tasks || !state.read.data.ratings);
  return <section className="panel" aria-label="Session reviews"><h2>Sessions Review</h2>
    <label>Search sessions<input type="search" value={search} onChange={e => setSearch(e.currentTarget.value)} /></label>
    <div className="revision-line">{[["all", "All sessions"], ["reviewed", "Reviewed"], ["missed", "Missed review"], ["exempt", "Exempt"]].map(([value, title]) =>
      <button key={value} type="button" aria-pressed={value === filter} onClick={() => setFilter(value)}>{title}</button>)}
      <button type="button" onClick={state.retry}>Refresh sessions</button></div>
    <p role="status">{state.read.status === "loading" ? "Loading sessions…" : state.read.status === "failed" ? "Could not load sessions. Refresh to retry."
      : stale ? "Review metadata unavailable; last-known states are retained where available." : `${rows.length} sessions`} {message}</p>
    <p>Review state here is for each saved identity. Open a corrected fragment to see whether ratings belong to its original.</p>
    <div className="revision-list">{rows.map(({ row, exempt, reviewed, missed }) => <article key={row.id} className="revision-list-row revision-session-card">
      <SessionRow row={row} open={open} compact /><div className="revision-session-state">
        {reviewed && <span className="revision-session-badge" data-review="done">Reviewed</span>}
        {exempt && <span className="revision-session-badge">Exempt</span>}
        {missed && <span className="revision-session-badge" title="No rating on this saved identity">Needs review</span>}
        {missed && <button type="button" disabled={stale || waiting.includes(row.id)} onClick={async () => {
          if (quick.current.has(row.id)) return;
          quick.current.add(row.id); setWaiting([...quick.current]);
          try {
            if (await readWork(row.id)) { setMessage("Explicit recorded work has no editable session exemption. Open the interval to inspect its rating owner."); return; }
            await writes.session(row.id, { review_skipped: true }); setMessage("Session exempted."); state.retry();
          } catch (error) { setMessage(`Exemption not confirmed: ${errorText(error)}`); }
          finally { quick.current.delete(row.id); setWaiting([...quick.current]); }
        }}>Exempt session</button>}
      </div></article>)}</div>
    {!rows.length && state.read.status === "ready" && <p>No matching session logs found.</p>}
  </section>;
}
