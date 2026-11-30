import { useState, type FormEvent } from "react";
import type { components } from "./api.generated";
import { shiftDay } from "./local-day";
import { PlanDialog } from "./plan-shared";
import { client } from "./reads";
import { useRead } from "./use-read";

export type LocalEvent = components["schemas"]["EventOccurrence"];
type Repeat = components["schemas"]["Repeat"];
type Change = components["schemas"]["EventChange"];
type Fields = components["schemas"]["EventPatch"];
type Preview = components["schemas"]["ChangeResult"];
type Selection = { event?: LocalEvent; launcher: HTMLElement; day: string };

async function readEvents(key: string, signal: AbortSignal) {
  const [start, end] = key.split("/");
  const { data } = await client.GET("/all-day-events", { params: { query: { start, end } }, cache: "no-store", signal });
  if (!data) throw new Error("All-day events could not be loaded.");
  return data;
}

export function useLocalEvents(start: string, end: string) {
  const { read, retry } = useRead(readEvents, `${start}/${end}`);
  const [selection, select] = useState<Selection>();
  return {
    events: read.status === "ready" ? read.data : [],
    error: read.status === "failed" && <p role="alert">Could not load local all-day events. <button onClick={retry}>Retry</button></p>,
    create: (launcher: HTMLElement, day: string) => select({ launcher, day }),
    inspect: (id: string, launcher: HTMLElement) => {
      const event = read.status === "ready" && read.data.find(row => row.id === id);
      if (event) select({ event, launcher, day: event.start_date });
    },
    dialog: selection && <EventDialog key={selection.event?.id ?? selection.day} selection={selection}
      close={() => select(undefined)} refresh={retry} />,
  };
}

export function LocalEventList({ events, inspect }: {
  events: LocalEvent[]; inspect: (id: string, launcher: HTMLElement) => void;
}) {
  if (!events.length) return null;
  return <ul>{events.map(row => <li key={row.id}><button type="button" className="google-list-event"
    onClick={event => inspect(row.id, event.currentTarget)}>
    <strong>{row.title}</strong><span>TimeTrace · All day{row.recurring ? " · Repeats" : ""}</span>
  </button></li>)}</ul>;
}

const scopes: { value: NonNullable<Change["scope"]>; label: string }[] = [
  { value: "this", label: "This event" },
  { value: "following", label: "This and following events" },
  { value: "all", label: "All events" },
];

function EventDialog({ selection: { event, launcher, day }, close, refresh }: {
  selection: Selection; close: () => void; refresh: () => void;
}) {
  const [mode, setMode] = useState<"details" | "edit" | "delete">(event ? "details" : "edit");
  const [scope, setScope] = useState<NonNullable<Change["scope"]>>(event?.recurring ? "this" : "all");
  const [title, setTitle] = useState(event?.title ?? "");
  const [notes, setNotes] = useState(event?.notes ?? "");
  const [start, setStart] = useState(event?.start_date ?? day);
  const originalLast = event ? shiftDay(event.end_date, -1) : day;
  const [last, setLast] = useState(originalLast);
  const [frequency, setFrequency] = useState<"" | Repeat["frequency"]>(event?.repeat?.frequency ?? "");
  const [endMode, setEndMode] = useState(event?.repeat?.until ? "date" : event?.repeat?.count ? "count" : "never");
  const [until, setUntil] = useState(event?.repeat?.until ?? "");
  const [count, setCount] = useState(String(event?.repeat?.count ?? 1));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [review, setReview] = useState<{ preview: Preview; change: Change }>();
  const seriesFields = !event?.recurring || scope !== "this";

  function changeStart(value: string) {
    if (last === start || last < value) setLast(value);
    setStart(value);
  }

  async function save(change?: Change) {
    setPending(true);
    setError("");
    try {
      if (event && change) {
        const { data, response } = await client.POST("/all-day-events/{occurrence_id}/change", {
          params: { path: { occurrence_id: event.id } }, body: change,
        });
        if (!data) {
          if (response.status === 409) refresh();
          throw new Error(response.status === 409 ? "This event changed. Close and reopen it to continue." : "Could not save this change. Check the dates and repeat settings.");
        }
        if (data.confirmation) {
          setReview({ preview: data, change });
          return;
        }
      } else {
        const { data } = await client.POST("/all-day-events", {
          body: { title, notes, start_date: start, end_date: shiftDay(last, 1), repeat: currentRepeat() },
        });
        if (!data) throw new Error("Could not create the event. Check the dates and repeat settings.");
      }
      refresh();
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the all-day event.");
    } finally {
      setPending(false);
    }
  }

  function currentRepeat(): Repeat | null {
    return frequency ? { frequency, count: endMode === "count" ? Number(count) : null,
      until: endMode === "date" ? until : null } : null;
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!event) { void save(); return; }
    const fields: Fields = {};
    if (mode === "edit") {
      if (title !== event.title) fields.title = title;
      if (notes !== (event.notes ?? "")) fields.notes = notes;
      if (start !== event.start_date) fields.start_date = start;
      if (last !== originalLast || fields.start_date) fields.end_date = shiftDay(last, 1);
      const repeat = currentRepeat();
      if (seriesFields && (repeat?.frequency !== event.repeat?.frequency || repeat?.until !== event.repeat?.until ||
        repeat?.count !== event.repeat?.count)) fields.repeat = repeat;
    }
    void save({ revision: event.revision, scope, action: mode === "delete" ? "delete" : "edit", fields });
  }

  function enter(next: "edit" | "delete") {
    setMode(next);
    setScope(event?.recurring ? "this" : "all");
    setError("");
  }

  const titleText = review ? "Review repeat change" : mode === "delete" ? "Delete all-day event"
    : mode === "details" ? event?.title ?? "" : event ? "Edit all-day event" : "New all-day event";
  return <PlanDialog title={titleText} launcher={launcher} cancel={() => { if (!pending) close(); }}>
    {error && <p role="alert">{error}</p>}
    {review ? <>
      <p>Repeat change from {review.preview.preview_from}. Review the dates before saving.</p>
      <p>Previous upcoming starts (up to 8): {review.preview.next_before?.join(", ") || "none"}</p>
      <p>New upcoming starts (up to 8): {review.preview.next_after?.join(", ") || "none"}</p>
      {!!review.preview.removed_later_starts?.length &&
        <p>Later occurrences that will be removed (up to 8): {review.preview.removed_later_starts.join(", ")}</p>}
      {!!review.preview.removed_exceptions?.length && <><p>One-time changes that will be removed:</p><ul>
        {review.preview.removed_exceptions.map((row, i) => <li key={i}>{row.title} · {row.start_date}</li>)}
      </ul></>}
      <div className="app-dialog-actions">
        <button type="button" disabled={pending} onClick={() => { setReview(undefined); setError(""); }}>Back</button>
        <button type="button" disabled={pending} onClick={() => void save({ ...review.change, confirmation: review.preview.confirmation })}>Confirm repeat change</button>
      </div>
    </> : mode === "details" ? <>
      <p>TimeTrace · All day · {start}{last !== start ? ` – ${last}` : ""}</p>
      {notes && <p className="notes">{notes}</p>}
      <p>Informational only. This event does not count as recorded work or block availability.</p>
      <div className="app-dialog-actions">
        <button type="button" onClick={close}>Close</button>
        <button type="button" onClick={() => enter("edit")}>Edit</button>
        <button type="button" onClick={() => enter("delete")}>Delete</button>
      </div>
    </> : <form onSubmit={submit}>
      <fieldset disabled={pending}>
        {event?.recurring && <label>Apply to <select value={scope} onChange={e => setScope(e.target.value as typeof scope)}>
          {scopes.filter(option => option.value !== "following" || !event.first || mode === "delete")
            .map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select></label>}
        {mode === "delete" ? <p>Delete {event?.title}? Other types of Calendar entries are unaffected.</p> : <>
          <label>Title <input required value={title} onChange={e => setTitle(e.target.value)} /></label>
          <label>Start date <input required type="date" value={start} onChange={e => changeStart(e.target.value)} /></label>
          <label>Last day <input required type="date" min={start} value={last} onChange={e => setLast(e.target.value)} /></label>
          <label>Notes <textarea value={notes} onChange={e => setNotes(e.target.value)} /></label>
          {seriesFields && <>
            <label>Repeat <select value={frequency} onChange={e => setFrequency(e.target.value as typeof frequency)}>
              <option value="">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option><option value="yearly">Yearly</option>
            </select></label>
            {frequency && <label>Repeat ends <select value={endMode} onChange={e => setEndMode(e.target.value)}>
              <option value="never">Never</option><option value="date">On a date</option><option value="count">After a count</option>
            </select></label>}
            {frequency && endMode === "date" && <label>Repeat end date <input required type="date" value={until} onChange={e => setUntil(e.target.value)} /></label>}
            {frequency && endMode === "count" && <label>Occurrences <input required type="number" min={1} value={count} onChange={e => setCount(e.target.value)} /></label>}
          </>}
        </>}
        <div className="app-dialog-actions">
          <button type="button" onClick={close}>Cancel</button>
          <button type="submit">{mode === "delete" ? "Delete event" : "Save event"}</button>
        </div>
      </fieldset>
    </form>}
  </PlanDialog>;
}
