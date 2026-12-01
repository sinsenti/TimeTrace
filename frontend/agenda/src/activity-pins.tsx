import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { preventRepeatedButtonActivation } from "./agenda-keyboard";
import { client } from "./reads";
import { useTimerWorkspace } from "./timer-workspace";
import { useRead } from "./use-read";
import { taskDetailHref } from "./task-detail/context";
import { AgendaDialogPortal } from "./agenda-dialog-host";

const pinStorageKey = "timetrace.workspace.pins.v1";
const pinsChanged = "timetrace:pins-changed";
const pageSize = 20;

declare global {
  function createWorkspacePins(storage: Pick<Storage, "getItem" | "setItem">): {
    ids(): string[]; pin(id: string): void; unpin(id: string): void;
  };
}

function storedPins() {
  try { return { ids: createWorkspacePins(localStorage).ids(), readable: true }; }
  catch { return { ids: [], readable: false }; }
}

export function useActivityPins() {
  const [snapshot, setSnapshot] = useState(storedPins);
  const [failure, setFailure] = useState(false);
  useEffect(() => {
    const refresh = () => setSnapshot(storedPins());
    const storageChanged = (event: StorageEvent) => {
      if (event.key === pinStorageKey || event.key === null) refresh();
    };
    window.addEventListener(pinsChanged, refresh);
    window.addEventListener("storage", storageChanged);
    return () => {
      window.removeEventListener(pinsChanged, refresh);
      window.removeEventListener("storage", storageChanged);
    };
  }, []);
  function change(id: string, pinned: boolean) {
    try {
      const store = createWorkspacePins(localStorage);
      if (pinned) store.pin(id);
      else if (store.ids().includes(id)) store.unpin(id);
      setFailure(false);
      window.dispatchEvent(new Event(pinsChanged));
      return true;
    } catch {
      setSnapshot(storedPins());
      setFailure(true);
      return false;
    }
  }
  return { ...snapshot, failure, change };
}

type PinState = ReturnType<typeof useActivityPins>;

type ActivityTask = { id: string; title: string };
type PinRow = { id: string; task: ActivityTask; unavailable?: never } | { id: string; task?: never; unavailable: boolean };

async function readPin(id: string, signal?: AbortSignal): Promise<PinRow> {
  // Corrupt or unknown identities must never turn into an unassigned launch.
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return { id, unavailable: true };
  const { data, response } = await client.GET("/api/tasks/{task_id}", {
    signal, cache: "no-store", params: { path: { task_id: id } },
  });
  if (response.status === 404) return { id, unavailable: true };
  if (!response.ok || data?.id !== id || typeof data.title !== "string") throw Error("Task metadata unavailable");
  return { id, task: { id, title: data.title } };
}

async function readPinPage(key: string, signal: AbortSignal): Promise<PinRow[]> {
  return Promise.all((JSON.parse(key) as string[]).map(async id => {
    try { return await readPin(id, signal); }
    catch { return { id, unavailable: false }; }
  }));
}

async function findActivities(q: string, signal: AbortSignal) {
  if (!q) return [];
  const { data, response } = await client.GET("/api/tasks/launcher", {
    signal, cache: "no-store", params: { query: { q, limit: pageSize } },
  });
  if (!response.ok || !Array.isArray(data?.suggestions) || data.suggestions.some(row =>
    typeof row?.id !== "string" || !row.id || typeof row.title !== "string")) throw Error("Activity search unavailable");
  return data.suggestions;
}

function usePinPage(ids: string[]) {
  const [index, setIndex] = useState(0);
  const last = Math.max(0, Math.ceil(ids.length / pageSize) - 1);
  const page = Math.min(index, last);
  useEffect(() => { if (index > last) setIndex(last); }, [index, last]);
  const key = JSON.stringify(ids.slice(page * pageSize, (page + 1) * pageSize));
  return { ...useRead(readPinPage, key), page, last, setIndex };
}

function PinPages({ paged, count }: { paged: ReturnType<typeof usePinPage>; count: number }) {
  const { page, last, setIndex } = paged;
  if (count <= pageSize) return null;
  return <nav className="activity-view-buttons" aria-label="Pinned activity pages">
    <button type="button" disabled={page === 0} onClick={() => setIndex(page - 1)}>Previous</button>
    <span role="status">{page * pageSize + 1}–{Math.min(count, (page + 1) * pageSize)} of {count}</span>
    <button type="button" disabled={page === last} onClick={() => setIndex(page + 1)}>Next</button>
  </nav>;
}

export function ActivityActions({ task, blocked, start, returnTo }: { task: ActivityTask; blocked: boolean; start: () => void; returnTo: string }) {
  return <div className="activity-view-buttons">
    <button type="button" disabled={blocked} aria-label={`Start timer for ${task.title}`}
      onKeyDown={event => preventRepeatedButtonActivation(event.nativeEvent)} onClick={start}>Start</button>
    <a href={taskDetailHref(task.id, returnTo)} target="_blank" rel="noopener"
      aria-label={`Task details for ${task.title}`}>Task details</a>
  </div>;
}

function PinPageRows({ paged, row }: { paged: ReturnType<typeof usePinPage>; row: (pin: PinRow) => React.ReactNode }) {
  if (paged.read.status === "loading") return <p role="status">Loading pinned activities…</p>;
  if (paged.read.status === "failed") return <button type="button" onClick={paged.retry}>Retry pinned activities</button>;
  return <>
    <ul className="activity-rows">{paged.read.data.map(pin => <li key={pin.id}>{row(pin)}</li>)}</ul>
    {paged.read.data.some(pin => !pin.task && !pin.unavailable) && <div className="read-error">
      <p role="alert">Could not refresh some pins. Their shortcuts are unchanged.</p>
      <button type="button" onClick={paged.retry}>Retry pinned activities</button>
    </div>}
  </>;
}

function MissingPin({ id, unavailable }: Extract<PinRow, { unavailable: boolean }>) {
  return <span>{unavailable ? "Task unavailable" : "Task metadata unavailable"}{id && ` · ${id.slice(-8)}`}</span>;
}

export function PinnedActivities({ pins, returnTo }: { pins: PinState; returnTo: string }) {
  const paged = usePinPage(pins.ids);
  const { state, control, quick } = useTimerWorkspace();
  const quickPending = useRef(quick.pending);
  const validating = useRef(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  useLayoutEffect(() => { quickPending.current = quick.pending; }, [quick.pending]);
  // Cancel metadata lookup on leaving the Pinned surface, not an already submitted Start.
  const lookup = useRef<AbortController>(null);
  useEffect(() => () => lookup.current?.abort(), []);

  async function start(task: ActivityTask) {
    const selection = control.snapshot();
    if (validating.current || quickPending.current || !canStartTaskFromTimerState(selection)) return;
    const request = new AbortController();
    lookup.current = request;
    validating.current = true;
    setPending(true);
    setMessage("");
    try {
      const { task: current } = await readPin(task.id, request.signal);
      if (request.signal.aborted) return;
      if (!storedPins().ids.includes(task.id) || current?.title !== task.title) {
        setMessage("Task or pin changed or is unavailable. Refresh before starting.");
        paged.retry();
        return;
      }
      if (quickPending.current || !canStartTaskFromTimerState(control.snapshot())) {
        setMessage("Finish timer recovery or refresh timer status before starting.");
        return;
      }
      // Pins use the daemon preference, as in the current Agenda. Nothing links a plan.
      const ok = await control.start({ task_id: task.id }, null, {
        preservePage: true, selectionGeneration: selection.selectionGeneration,
      });
      if (!request.signal.aborted) setMessage(ok ? `${task.title}: check the timer bar.` :
        "Start not confirmed. Check the timer bar before trying again.");
    } catch {
      if (!request.signal.aborted) {
        setMessage("Task metadata unavailable. Refresh before starting.");
        paged.retry();
      }
    } finally {
      validating.current = false;
      if (!request.signal.aborted) setPending(false);
    }
  }
  if (!pins.readable) return <p role="alert">Saved pins are unavailable; existing storage is unchanged.</p>;
  if (!pins.ids.length) return <p role="status">No pinned activities yet. Use Manage pins to add a shortcut on this browser.</p>;
  return <>
    <p role="status">{pending ? "Starting pinned activity…" : message}</p>
    <PinPageRows paged={paged} row={pin => {
      if (!pin.task) return <MissingPin {...pin} />;
      const task = pin.task;
      return <><strong>{task.title}</strong><ActivityActions task={task} returnTo={returnTo}
        blocked={pending || quick.pending || !canStartTaskFromTimerState(state)} start={() => void start(task)} /></>;
    }} />
    <PinPages paged={paged} count={pins.ids.length} />
  </>;
}

export function PinManager({ pins, launcher, close }: { pins: PinState; launcher: HTMLButtonElement; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const found = useRead(findActivities, query.trim(), 150);
  const paged = usePinPage(pins.ids);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    search.current?.focus();
    return () => { node.close(); launcher.focus({ preventScroll: true }); };
  }, [launcher]);

  function change(id: string, pinned: boolean) {
    if (pins.change(id, pinned)) {
      setQuery("");
      search.current?.focus({ preventScroll: true });
    }
  }
  return <AgendaDialogPortal><dialog className="app-dialog pin-manager" ref={dialog} aria-labelledby="manage-pins-title" aria-describedby="manage-pins-help"
    onCancel={event => { event.preventDefault(); close(); }}>
    <h2 id="manage-pins-title">Manage pinned activities</h2>
    <p id="manage-pins-help">Shortcuts on this browser. Unpinning never deletes a task.</p>
    {!pins.readable && <p role="alert">Saved pins are unavailable; existing storage is unchanged.</p>}
    {pins.failure && <p role="alert">The pin change could not be saved.</p>}
    <label>Find an activity to pin<input ref={search} type="search" autoComplete="off" maxLength={200} value={query}
      onChange={event => setQuery(event.target.value)} disabled={!pins.readable} /></label>
    {query.trim() && (found.read.status === "loading" ? <p role="status">Finding activities…</p> :
      found.read.status === "failed" ? <div className="read-error">
        <p role="alert">Activity search unavailable; existing pins are unchanged.</p>
        <button type="button" onClick={found.retry}>Retry pin search</button>
      </div> : found.read.data.length === 0 ? <p role="status">No matching activities.</p> :
        <ul className="activity-rows" aria-label="Activities found">{found.read.data.map(task => {
          const pinned = pins.ids.includes(task.id);
          return <li key={task.id}><strong>{task.title}</strong>
            <button type="button" disabled={!pins.readable} aria-label={`${pinned ? "Unpin" : "Pin"} ${task.title}`}
              onKeyDown={event => preventRepeatedButtonActivation(event.nativeEvent)}
              onClick={() => change(task.id, !pinned)}>{pinned ? "Unpin" : "Pin"}</button></li>;
        })}</ul>)}
    <h3>Pinned on this browser ({pins.ids.length})</h3>
    {pins.readable && (!pins.ids.length ? <p>No pinned activities yet. Search above and choose Pin to add a shortcut.</p> :
      <PinPageRows paged={paged} row={pin => <>
        {pin.task ? <strong>{pin.task.title}</strong> : <MissingPin {...pin} />}
        <button type="button" aria-label={`Unpin ${pin.task?.title ?? `unavailable task ${pin.id.slice(-8)}`}`}
          onKeyDown={event => preventRepeatedButtonActivation(event.nativeEvent)}
          onClick={() => change(pin.id, false)}>Unpin</button>
      </>} />)}
    <PinPages paged={paged} count={pins.ids.length} />
    <button type="button" onClick={close}>Close</button>
  </dialog></AgendaDialogPortal>;
}
