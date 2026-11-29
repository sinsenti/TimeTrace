import { useEffect, useRef, useState } from "react";
import { localDay, parseLocalDay } from "../local-day";
import { pageHref, previewRoutes } from "../preview-routes";
import { useRead } from "../use-read";
import { readDay, readHistory, writes, type Day, type DayWrite, type Session } from "./data";
import { confirm, grade, handleSave, HistoricalRatings, RatingFields, saveShortcut, useReview } from "./editor";

const dayFields = (value: Day): DayWrite => ({ date_str: value.date_str, rating: value.day_review?.rating ?? 3,
  highlights: value.day_review?.highlights ?? "", friction: value.day_review?.friction ?? "", notes: value.day_review?.notes ?? "",
  review_skipped: value.day_review?.review_skipped ?? false });

const grades = ["Off track", "Distracted / friction", "Average day", "Productive day", "Exceptional focus"];
export function DayEditor({ day, active, open, promote, changed, evidenceVersion }: {
  day: string; active: boolean; open: (row: Session) => void; promote?: () => void; changed: () => void; evidenceVersion: number;
}) {
  const editor = useReview(day, readDay, dayFields);
  const seen = useRef({ active, evidenceVersion });
  useEffect(() => {
    if (active && (!seen.current.active || evidenceVersion !== seen.current.evidenceVersion)) void editor.refresh();
    seen.current = { active, evidenceVersion };
  }, [active, evidenceVersion]);
  const data = editor.value, fields = editor.fields;
  const [group, setGroup] = useState<"tag" | "task">("tag");
  const [filter, setFilter] = useState<{ type: "tag" | "task"; key: string } | null>(null);
  const scope = { type: "day", id: day } as const;
  const calendar = pageHref(previewRoutes.calendar.preview, { date: day, view: "timeGridDay", ...(filter ? { [filter.type]: filter.key } : {}) });
  async function save(dismiss = false) {
    if (!fields || (!dismiss && !editor.ready) || editor.busy || editor.loading) return;
    const payload = { ...fields, review_skipped: dismiss };
    if (dismiss && !await confirm("Dismiss day review", `Mark the review for ${day} as dismissed? Custom rating drafts are retained.`, "Dismiss day")) return;
    const saved = await editor.save(dismiss ? null : scope, payload, async body => {
      const review = await writes.day(body);
      if (review?.date_str !== day) throw new Error("Missing exact day acknowledgement.");
      editor.setValue(previous => previous ? { ...previous, day_review: review } : previous);
      editor.setFields(current => current === fields ? { ...current, review_skipped: dismiss } : current);
      changed();
    });
    if (saved && !dismiss) changed();
  }
  const matches = (row: Session) => {
    if (!filter) return true;
    if (filter.type === "task") return (row.task_id ?? "__none__") === filter.key;
    const tags = row.tags.split(/\s+/).filter(tag => tag.startsWith("#"));
    return (tags.length ? tags : ["#general"]).includes(filter.key);
  };
  const rows = data?.sessions.filter(matches) ?? [];
  const breakdown = group === "tag" ? data?.tag_breakdown.map(item => ({ key: item.tag, title: item.tag, hours: item.total_hours }))
    : data?.task_breakdown.map(item => ({ key: item.task_id ?? "__none__", title: item.title, hours: item.total_hours }));
  const locked = editor.busy || editor.loading || !editor.ready;
  return <article className="panel revision-day" hidden={!active} aria-label={`Day review ${day}`}>
    <header className="revision-line"><h2>{day}</h2>
      {data?.day_review?.review_skipped ? <span>Dismissed</span> : data?.day_review ?
        <span className="revision-grade" data-grade={grade(data.day_review.rating)}>Reviewed ({data.day_review.rating}/5)</span> : data && <span>Missing review</span>}
      <button type="button" disabled={editor.busy || editor.loading} onClick={() => void editor.refresh()}>Refresh day</button>
      {promote && <button type="button" onClick={promote}>Use as main day</button>}
      <a href={calendar} target="_blank" rel="noopener">Open in Calendar</a>
    </header>
    <p role="status">{editor.message}</p>
    {fields && <div className="revision-columns">
      <form onSubmit={handleSave(() => save())} onKeyDown={saveShortcut}>
        <h3>Retrospective</h3>
        <label>Overall day rating<select value={fields.rating ?? 3} data-grade={grade(fields.rating ?? 3)}
          onChange={e => editor.setFields({ ...fields, rating: Number(e.currentTarget.value) })}>
          {[5, 4, 3, 2, 1].map(score => <option key={score} value={score}>{score} / 5 — {grades[score - 1]}</option>)}
        </select></label>
        {([ ["highlights", "Highlights"], ["friction", "Challenges or friction"], ["notes", "Notes"] ] as const).map(([key, label]) =>
          <label key={key}>{label}<textarea rows={3} maxLength={10000} value={fields[key] ?? ""}
            onChange={e => editor.setFields({ ...fields, [key]: e.currentTarget.value })} /></label>)}
        <HistoricalRatings entries={editor.historical} />
        <RatingFields drafts={editor.ratings} update={editor.setRatings} disabled={false} />
        <div className="revision-line"><button type="submit" disabled={locked}>Save day review</button>
          <button type="button" disabled={editor.busy || editor.loading} onClick={async () => {
            if (await confirm("Discard day drafts", `Discard unsaved text and ratings for ${day}? Saved rows remain.`, "Discard drafts")) await editor.refresh(true, "Drafts discarded for this date.");
          }}>Discard drafts</button>
          <button type="button" disabled={editor.busy || editor.loading} onClick={() => void save(true)}>Dismiss day</button>
        </div>
        <small>Ctrl+Enter saves this review.</small>
      </form>
      <section aria-label="Recorded activity">
        <h3>Recorded activity</h3>
        <div className="revision-line" role="group" aria-label="Breakdown grouping">
          <button type="button" aria-pressed={group === "tag"} onClick={() => setGroup("tag")}>Activity</button>
          <button type="button" aria-pressed={group === "task"} onClick={() => setGroup("task")}>Tasks</button>
        </div>
        <p>{data?.total_hours}h recorded{group === "task" && ` · ${data?.completed_tasks_count} done tasks created on ${day}`}</p>
        {filter && <p>{filter.type}: {filter.key === "__none__" ? "Direct session log" : filter.type === "tag" ? filter.key : data?.task_breakdown.find(row => row.task_id === filter.key)?.title ?? "Task"}{" "}
          <button type="button" onClick={() => setFilter(null)}>Clear filter</button></p>}
        <div className="revision-list">{breakdown?.length ? breakdown.map(row => <button className="revision-breakdown" type="button" key={row.key}
          aria-pressed={filter?.type === group && filter.key === row.key} onClick={() => setFilter(filter?.type === group && filter.key === row.key ? null : { type: group, key: row.key })}>
          <span>{row.title}</span><span>{row.hours}h</span><progress aria-label={`${row.title} relative to the day total`} value={row.hours} max={data?.total_hours || 1} />
        </button>) : <p>No activity logged.</p>}</div>
        <details><summary>How to read this breakdown</summary><p>Session time is attributed to the day the session starts. Tags use fan-out attribution, so overlapping tag totals can exceed the day total. These totals are not task completion counts.</p></details>
        <h4>Sessions · {filter ? `${rows.length} of ` : ""}{data?.total_sessions}</h4>
        <div className="revision-list">{rows.map(row => <SessionRow key={row.id} row={row} open={open} />)}
          {!rows.length && <p>No matching sessions for this day.</p>}
        </div>
      </section>
    </div>}
  </article>;
}

export function SessionRow({ row, open }: { row: Session; open: (row: Session) => void }) {
  return <button type="button" className="revision-session-row" onClick={() => open(row)}>
    <strong>{row.task?.title || row.notes || "Direct session log"}</strong>
    <span>{new Date(row.start_time).toLocaleString()} · {Math.round((row.duration_seconds ?? 0) / 6) / 10} min · {row.tags || "#general"}</span>
    {row.task?.description && <span>{row.task.description}</span>}
    {row.task && row.notes && <span>{row.notes}</span>}
  </button>;
}

export function History({ day, expanded, select, version }: {
  day: string; expanded: string | null; select: (date: string | null) => void; version: number;
}) {
  const state = useRead(readHistory, String(version));
  const [filter, setFilter] = useState("all");
  const [last, setLast] = useState<import("./data").DayHistory[]>([]);
  useEffect(() => { if (state.read.status === "ready") setLast(state.read.data); }, [state.read]);
  const days = last.filter(row => row.date_str !== day && (filter === "all" || filter === "reviewed" && row.has_review && !row.review_skipped ||
    filter === "missed" && !row.has_review && !row.review_skipped || filter === "dismissed" && row.review_skipped));
  return <section className="panel" aria-label="Other days"><h2>Other days</h2>
    <div className="revision-line">{[["all", "All days"], ["reviewed", "Reviewed"], ["missed", "Missed reviews"], ["dismissed", "Dismissed"]].map(([value, title]) =>
      <button key={value} type="button" aria-pressed={value === filter} onClick={() => setFilter(value)}>{title}</button>)}
      <button type="button" onClick={state.retry}>Refresh history</button></div>
    {state.read.status !== "ready" && <p role="status">{state.read.status === "loading" ? "Loading history…" : "History load failed. Refresh to retry; drafts retained."}</p>}
    <div className="revision-history">{days.map(row => <button type="button" key={row.date_str} aria-expanded={expanded === row.date_str}
      onClick={() => select(expanded === row.date_str ? null : row.date_str)}>
      <strong>{row.date_str}</strong><span className="revision-grade" data-grade={row.has_review && row.rating != null ? grade(row.rating) : undefined}>
        {row.review_skipped ? "Dismissed" : row.has_review ? `Reviewed (${row.rating}/5)` : "Missing review"}</span>
      <span>{row.total_hours}h · {row.session_count} sessions{row.highlights && ` · ${row.highlights}`}</span>
    </button>)}</div>
    {!days.length && state.read.status === "ready" && <p>No matching other days in history.</p>}
  </section>;
}

export function DatePicker({ day, select }: { day: string; select: (day: string) => void }) {
  return <div className="revision-line"><label>Review date<input type="date" value={day} onChange={e => {
    const date = parseLocalDay(e.currentTarget.value);
    if (date && !date.startsWith("0000")) select(date);
  }} /></label><button type="button" onClick={() => select(localDay())}>Today</button></div>;
}
