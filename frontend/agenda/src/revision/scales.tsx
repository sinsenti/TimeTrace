import { useEffect, useRef, useState } from "react";
import { useRead } from "../use-read";
import { hostedTaskWorkspace } from "../hosted-workspace";
import { readScales, writes, type Scale, type ScaleFields } from "./data";
import { confirm, errorText, handleSave, saveShortcut } from "./editor";

const load = (_: string, signal: AbortSignal) => readScales(undefined, signal);

export function Scales() {
  const [scales, setScales] = useState<Scale[]>([]);
  const [editing, setEditing] = useState<Scale | "new" | null>(null);
  const [notice, setNotice] = useState("");
  const state = useRead(load, "scales");
  const launcher = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (state.read.status === "ready") setScales(state.read.data); }, [state.read]);
  function close() {
    setEditing(null);
    requestAnimationFrame(() => (launcher.current?.isConnected ? launcher.current : heading.current)?.focus());
  }
  return <section className="panel" aria-label="Custom Ratings"><div className="revision-line"><h2 ref={heading} tabIndex={-1}>Rating scales</h2>
    <button type="button" onClick={e => { launcher.current = e.currentTarget; setEditing("new"); }}>New Rating Scale</button>
    <button type="button" onClick={state.retry}>Refresh scales</button></div>
    <p>{hostedTaskWorkspace ? "Configure how you rate days and tasks. Other contexts and scales with unsupported historical entries are read only." : "Configure how you rate days, sessions and tasks."}</p>
    <p role="status">{notice} {state.read.status === "loading" ? "Loading scales…" : state.read.status === "failed" ? "List refresh failed. Retry refresh reads only." : ""}</p>
    <div className="revision-list">{scales.map(scale => <article key={scale.id} className="revision-list-row">
      <div><h3>{scale.name}</h3><p>{scale.target_type} · {scale.is_required ? "Essential" : "Optional"} · {scale.min_score} to {scale.max_score}</p>
        {scale.description && <p>{scale.description}</p>}</div>
      {(!hostedTaskWorkspace || ["task", "day"].includes(scale.target_type)) ?
        <button type="button" aria-label={`Edit ${scale.name}`} onClick={e => { launcher.current = e.currentTarget; setEditing(scale); }}>Edit</button> : <span>Read only on hosted</span>}
    </article>)}</div>
    {!scales.length && state.read.status === "ready" && <p>No custom rating scales yet.</p>}
    {editing && <ScaleEditor initial={editing === "new" ? undefined : editing} close={close}
      onSaved={scale => {
        setScales(previous => previous.some(row => row.id === scale.id) ? previous.map(row => row.id === scale.id ? scale : row) : [...previous, scale]);
        setNotice("Rating scale saved."); state.retry();
      }} onDeleted={id => { setScales(previous => previous.filter(row => row.id !== id)); setNotice("Rating scale deleted."); state.retry(); }} />}
  </section>;
}

function ScaleEditor({ initial, close, onSaved, onDeleted }: { initial?: Scale; close: () => void; onSaved: (scale: Scale) => void; onDeleted: (id: string) => void }) {
  const [id, setId] = useState(initial?.id);
  const [fields, setFields] = useState(() => ({ name: initial?.name ?? "", target_type: initial?.target_type ?? (hostedTaskWorkspace ? "task" : "session"),
    min_score: String(initial?.min_score ?? 1), max_score: String(initial?.max_score ?? 10),
    is_required: initial?.is_required ?? false, description: initial?.description ?? "" }));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [unchecked, setUnchecked] = useState(false);
  const [checkedRows, setCheckedRows] = useState<Scale[]>([]);
  const current = useRef(fields); current.current = fields;
  const baseline = useRef(fields);
  const action = useRef(false);
  const modal = useRef<HTMLDialogElement>(null);
  const name = useRef<HTMLInputElement>(null);
  useEffect(() => { modal.current?.showModal(); name.current?.focus(); }, []);
  async function requestClose() {
    if (action.current) return;
    if (current.current === baseline.current || await confirm("Discard scale draft", "Close without saving this rating scale draft?", "Discard draft")) close();
  }
  async function run(work: () => Promise<void>, next: string) {
    if (action.current) return;
    action.current = true; setBusy(true);
    try { await work(); }
    catch (error) {
      setMessage(`${next} was not confirmed. Draft retained. Check saved scales before retrying. ${errorText(error)}`);
      setUnchecked(true);
    } finally { action.current = false; setBusy(false); }
  }
  function save() {
    if (unchecked) return;
    const captured = current.current;
    const body: ScaleFields = { ...captured, name: captured.name.trim(), description: captured.description.trim(),
      min_score: Number(captured.min_score), max_score: Number(captured.max_score) };
    if (!body.name || !captured.min_score || !captured.max_score || !Number.isInteger(body.min_score) || !Number.isInteger(body.max_score)) {
      setMessage("Enter a name and whole-number bounds. Zero and negative bounds are supported."); return;
    }
    return run(async () => {
      setMessage("Saving scale…");
      const saved = await writes.scale(body, id);
      if (!saved?.id || (id && saved.id !== id)) throw new Error("Missing exact scale acknowledgement.");
      setId(saved.id); baseline.current = captured; onSaved(saved);
      if (current.current === captured) close();
      else setMessage("Submitted changes saved. Newer edits remain unsaved.");
    }, "Save");
  }
  const contexts = hostedTaskWorkspace ? ["day", "task"] : ["session", "day", "task"];
  if (!contexts.includes(fields.target_type)) contexts.push(fields.target_type);
  return <dialog className="revision-dialog" ref={modal} aria-labelledby="revision-scale-title" onCancel={e => { e.preventDefault(); void requestClose(); }}>
    <h2 id="revision-scale-title">{id ? "Edit Rating Scale" : "New Rating Scale"}</h2>
    <form onSubmit={handleSave(save)} onKeyDown={saveShortcut}>
      <label>Rating Title / Name<input ref={name} value={fields.name} onChange={e => setFields({ ...fields, name: e.currentTarget.value })} /></label>
      <label>Target Context<select value={fields.target_type} onChange={e => setFields({ ...fields, target_type: e.currentTarget.value })}>
        {contexts.map(context => <option key={context} value={context}>{context}</option>)}
      </select></label>
      {([ ["min_score", "Minimum score"], ["max_score", "Maximum score"] ] as const).map(([key, label]) =>
        <label key={key}>{label}<input type="number" step={1} value={fields[key]} onChange={e => setFields({ ...fields, [key]: e.currentTarget.value })} /></label>)}
      <label className="revision-check"><input type="checkbox" checked={fields.is_required} onChange={e => setFields({ ...fields, is_required: e.currentTarget.checked })} /> Essential</label>
      <label>Description / Help Text<textarea value={fields.description} onChange={e => setFields({ ...fields, description: e.currentTarget.value })} /></label>
      <p>Range and context edits do not rewrite historical scores. Deleting a scale also removes its entries.</p>
      <p role="status">{message}</p>
      {unchecked && <button type="button" disabled={busy} onClick={() => void run(async () => {
        const rows = await readScales();
        setCheckedRows(rows); setUnchecked(false);
        setMessage(id && !rows.some(row => row.id === id) ? "The exact scale no longer exists. Close this editor." :
          "Saved scales checked (read only). If the intended scale already exists, edit it instead of creating another.");
      }, "Readback")}>Check saved scales (read only)</button>}
      {checkedRows.length > 0 && <ul aria-label="Readback"><>{checkedRows.map(row => <li key={row.id}>{row.name} · {row.target_type} · {row.min_score} to {row.max_score} · {row.is_required ? "Essential" : "Optional"}</li>)}</></ul>}
      <div className="revision-line"><button type="button" disabled={busy} onClick={() => void requestClose()}>Cancel</button>
        <button type="submit" disabled={busy || unchecked}>Save scale</button>
        {id && <button type="button" disabled={busy || unchecked} onClick={() => void run(async () => {
          if (!await confirm("Delete rating scale", "Delete this scale and its attached rating entries?", "Delete scale")) return;
          await writes.deleteScale(id); onDeleted(id); close();
        }, "Deletion")}>Delete scale…</button>}</div>
    </form>
  </dialog>;
}
