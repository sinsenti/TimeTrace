import { useRef, useState, type FormEvent } from "react";
import { createStatus, deleteStatus, updateStatus, writeError, type StatusFields } from "./api";
import { TaskDialog } from "./dialog";
import type { Status } from "./model";

export type Order = (ids: string[]) => Promise<void>;
type Refresh = () => Promise<boolean>;

function snapshot(row?: Status): Required<Omit<StatusFields, "position">> {
  return { name: row?.name ?? "", color: row?.color ?? "#7c3aed", is_completed: row?.is_completed ?? false,
    is_hide_by_default: row?.is_hide_by_default ?? false, is_scheduled_trigger: row?.is_scheduled_trigger ?? false };
}

const flags = [["is_hide_by_default", "Hide column"], ["is_completed", "Completed"],
  ["is_scheduled_trigger", "Scheduled trigger"]] as const;

type Run = (write: () => Promise<unknown>, message: string, onAck: () => void) => Promise<void>;

function StatusRow({ row, index, last, position, disabled, run, move, revision }: {
  row?: Status; index: number; last: boolean; position: number; disabled: boolean; run: Run;
  move: (direction: number) => void; revision?: string;
}) {
  const current = snapshot(row);
  const [draft, setDraft] = useState<typeof current>();
  const [deleting, setDeleting] = useState(false);
  const [expected, setExpected] = useState(row?.workspaceRevision ?? revision);
  function edit(next: typeof current) {
    if (!draft) setExpected(row?.workspaceRevision ?? revision);
    setDraft(next);
  }
  const fields = draft ?? current;
  function save(event: FormEvent) {
    event.preventDefault();
    const name = fields.name.trim();
    if (!name || disabled) return;
    const body = { ...fields, name };
    void run(() => row ? updateStatus(row.id, body, expected) : createStatus({ ...body, position }, expected),
      row ? "Status saved." : "Status added.", () => setDraft(undefined));
  }
  return <form className="tasks-fields tasks-status-row" aria-label={row?.name ?? "Add status"} onSubmit={save}>
    {row && <h3>{row.name}</h3>}
    <fieldset disabled={disabled} className="tasks-fields">
      <label>Status name<input required value={fields.name} onChange={event => edit({ ...fields, name: event.target.value })} /></label>
      <label>Color<input type="color" value={/^#[\da-f]{6}$/i.test(fields.color) ? fields.color : "#7c3aed"} onChange={event => edit({ ...fields, color: event.target.value })} /> <span>{fields.color}</span></label>
      {flags.map(([key, label]) => <label className="tasks-check" key={key}>
        <input type="checkbox" checked={fields[key]} onChange={event => edit({ ...fields, [key]: event.target.checked })} />{label}
      </label>)}
      {deleting ? <div className="tasks-fields">
        <p>Delete this status? Existing tasks are not reassigned. Saved task status text is retained; server deletion rules apply.</p>
        <div className="tasks-actions">
          <button type="button" onClick={() => setDeleting(false)}>Cancel delete</button>
          <button type="button" onClick={() => row && void run(() => deleteStatus(row.id, row.workspaceRevision), "Status deleted.", () => setDeleting(false))}>Confirm delete</button>
        </div>
      </div> : <div className="tasks-actions">
        <button disabled={row ? !draft : !fields.name.trim()}>{row ? "Save status" : "Add status"}</button>
        {draft && <button type="button" onClick={() => setDraft(undefined)}>Cancel edits</button>}
        {row && <>
          <button type="button" disabled={index === 0} onClick={() => move(-1)} aria-label={`Move ${row.name} up`}>Move up</button>
          <button type="button" disabled={last} onClick={() => move(1)} aria-label={`Move ${row.name} down`}>Move down</button>
          <button type="button" onClick={() => setDeleting(true)}>Delete status</button>
        </>}
      </div>}
    </fieldset>
  </form>;
}

export function StatusManager({ statuses, close, order, refresh, stale, revision }: {
  statuses: Status[]; close: () => void; order: Order; refresh: Refresh; stale: boolean; revision?: string;
}) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [reconcile, setReconcile] = useState(false);
  const disabled = stale || busy || reconcile;
  const cancel = () => { if (!lock.current) close(); };
  async function retry() {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try {
      const ok = await refresh();
      setReconcile(!ok);
      setNotice(ok ? "Saved statuses refreshed." : "Could not refresh saved statuses. Retry reads only.");
    } finally { lock.current = false; setBusy(false); }
  }
  const run: Run = async (write, message, onAck) => {
    if (lock.current || disabled) return;
    lock.current = true; setBusy(true); setNotice("Saving…");
    try {
      await write();
      onAck();
      const ok = await refresh();
      setReconcile(!ok);
      setNotice(ok ? message : `${message} Refresh failed. Retry reads only.`);
    } catch (e) {
      setReconcile(true);
      setNotice(`${writeError(e)} Refresh saved statuses before making another change.`);
    } finally { lock.current = false; setBusy(false); }
  };
  async function move(index: number, direction: number) {
    if (lock.current || disabled || !statuses[index + direction]) return;
    lock.current = true; setBusy(true); setNotice("Saving order…");
    const ids = statuses.map(status => status.id);
    [ids[index], ids[index + direction]] = [ids[index + direction], ids[index]];
    try { await order(ids); setNotice("Status order saved."); }
    catch (e) { setReconcile(true); setNotice((e as Error).message); }
    finally { lock.current = false; setBusy(false); }
  }
  return <TaskDialog title="Task statuses" onClose={cancel} busy={busy}>
    <p>Save or cancel changes on each row. Move up or down to save column order immediately.</p>
    <div className="tasks-actions">
      <button onClick={cancel} disabled={busy}>Close / discard unsaved edits</button>
      <button onClick={() => void retry()} disabled={busy}>Refresh saved statuses</button>
    </div>
    <p role="status">{notice}</p>
    {statuses.map((row, index) => <StatusRow key={row.id} row={row} index={index} last={index === statuses.length - 1}
      disabled={disabled} position={index} run={run} move={direction => void move(index, direction)} />)}
    <h3>Add status</h3>
    <StatusRow index={statuses.length} last position={statuses.length} disabled={disabled} run={run} move={() => {}} revision={revision} />
  </TaskDialog>;
}
