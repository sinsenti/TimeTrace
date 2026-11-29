import { useEffect, useId, useRef, useState } from "react";
import { client } from "../reads";
import { useRead } from "../use-read";
import "./markdown-export.css";

const modes = {
  sessions: "Sessions",
  tasks_short: "Tasks—compact",
  tasks_full: "Tasks—detailed",
  habits: "Habit definitions",
  all: "Everything",
  all_date_range: "Everything—with session date range",
} as const;
type Mode = keyof typeof modes;
type Scope = { mode: Mode; start_date?: string; end_date?: string };

async function readMarkdown(key: string, signal: AbortSignal) {
  const scope = JSON.parse(key) as Scope;
  const { data, response } = await client.GET("/api/agenda/export", {
    signal, cache: "no-store", params: { query: scope }, parseAs: "arrayBuffer",
  });
  if (!data || !response.headers.get("Content-Type")?.startsWith("text/markdown")) throw new Error("Expected Markdown");
  return { bytes: data, content: new TextDecoder().decode(data) };
}

export function CalendarMarkdownExport() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("sessions");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const launch = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={launch} type="button" onClick={() => setOpen(true)}>Export Markdown</button>
    {open && <ExportDialog {...{ mode, setMode, start, setStart, end, setEnd }} close={() => setOpen(false)} launcher={launch.current} />}
  </>;
}

function ExportDialog({ mode, setMode, start, setStart, end, setEnd, close, launcher }: {
  mode: Mode; setMode: (mode: Mode) => void; start: string; setStart: (date: string) => void;
  end: string; setEnd: (date: string) => void; close: () => void; launcher: HTMLButtonElement | null;
}) {
  const heading = useId();
  const caveat = useId();
  const panel = useRef<HTMLDialogElement>(null);
  const scope = useRef<HTMLSelectElement>(null);
  const [startValid, setStartValid] = useState(true);
  const [endValid, setEndValid] = useState(true);
  const ranged = mode === "all_date_range";
  const valid = !ranged || startValid && endValid && (!start || !end || start <= end);
  useEffect(() => {
    const node = panel.current;
    node?.showModal();
    scope.current?.focus();
    return () => { node?.close(); if (launcher?.isConnected) launcher.focus(); };
  }, [launcher]);
  const key = JSON.stringify({ mode, ...(ranged && start ? { start_date: start } : {}), ...(ranged && end ? { end_date: end } : {}) });
  return <dialog ref={panel} className="calendar-markdown-dialog" aria-labelledby={heading} aria-describedby={caveat}
    onCancel={event => { event.preventDefault(); close(); }} onKeyDown={event => {
      if (event.ctrlKey && event.key === "Enter" && !event.repeat) {
        event.preventDefault();
        panel.current?.querySelector<HTMLButtonElement>("[data-markdown-download]")?.click();
      }
    }}>
    <h2 id={heading}>Export Markdown</h2>
    <p id={caveat}>Agenda Today/Tomorrow uses UTC date anchors with server-local display; local dates may differ. This is not a full backup or Calendar image.</p>
    <label>Scope <select ref={scope} value={mode} onChange={event => {
      setStartValid(true); setEndValid(true); setMode(event.target.value as Mode);
    }}>{Object.entries(modes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    {ranged && <>
      <p>Inclusive UTC session-start dates only, not session duration or overlap. Task and habit definitions remain unfiltered. Leave either boundary blank for no limit.</p>
      <div className="calendar-markdown-actions">
        <label>Start date (UTC) <input type="date" value={start} onChange={event => { setStartValid(event.target.validity.valid); setStart(event.target.value); }} /></label>
        <label>End date (UTC) <input type="date" value={end} onChange={event => { setEndValid(event.target.validity.valid); setEnd(event.target.value); }} /></label>
      </div>
    </>}
    {valid ? <ExportPreview key={key} scopeKey={key} name={modes[mode]} filename={`timetrace_export_${mode}.md`}
      provenance={ranged ? ` · UTC session starts ${start || "any start"} through ${end || "any end"} (inclusive)` : ""} close={close} /> : <>
      <p role="alert">Use valid YYYY-MM-DD dates; Start must not be after End. Either boundary may be blank.</p>
      <button type="button" onClick={close}>Cancel (Esc)</button>
      <button type="button" disabled>Copy</button> <button type="button" disabled>Download (.md)</button>
    </>}
  </dialog>;
}

function ExportPreview({ scopeKey, name, filename, provenance, close }: {
  scopeKey: string; name: string; filename: string; provenance: string; close: () => void;
}) {
  const { read, retry } = useRead(readMarkdown, scopeKey);
  const [notice, setNotice] = useState("");
  const copying = useRef(false);
  const preview = read.status === "ready" && read.data.content ? read.data : null;
  const download = () => {
    if (!preview) return;
    const link = document.createElement("a");
    let url: string | undefined;
    try {
      url = URL.createObjectURL(new Blob([preview.bytes], { type: "text/markdown;charset=utf-8" }));
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      setNotice("Download started for current Markdown preview.");
    } catch {
      setNotice("Could not start download. Preview retained; retry Download or Copy.");
    } finally {
      link.remove();
      const allocated = url;
      if (allocated) setTimeout(() => URL.revokeObjectURL(allocated), 1000);
    }
  };
  return <div>
    <p>{preview ? `Current preview: ${name}${provenance} · ${filename}` : ""}</p>
    <label>Generated Markdown preview (read-only)
      <textarea readOnly spellCheck={false} value={preview?.content ?? ""} aria-busy={read.status === "loading"} />
    </label>
    <p role="status">{notice || (read.status === "loading" ? "Loading Markdown preview…" : read.status === "failed"
      ? "Could not generate preview. Generate preview retries this read only." : preview
        ? "Preview ready. Copy or Download explicitly; generating does not export a file."
        : "The endpoint returned empty Markdown. Generate preview to retry this read.")}</p>
    <div className="calendar-markdown-actions">
      <button type="button" disabled={read.status === "loading" || copying.current} onClick={() => { setNotice(""); retry(); }}>Generate preview / Retry</button>
      <button type="button" onClick={close}>Cancel (Esc)</button>
      <button type="button" disabled={!preview || copying.current} onClick={async () => {
        if (!preview || copying.current) return;
        copying.current = true;
        setNotice("Copying current preview…");
        try {
          await navigator.clipboard.writeText(preview.content);
          setNotice("Copied current Markdown preview to clipboard.");
        } catch {
          setNotice("Could not copy to clipboard. Preview retained; retry Copy or Download.");
        } finally { copying.current = false; }
      }}>Copy</button>
      <button type="button" data-markdown-download disabled={!preview} onClick={download}>Download (.md) · Ctrl+Enter</button>
    </div>
  </div>;
}
