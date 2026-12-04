import { useEffect, useId, useRef, useState } from "react";
import { localDay, parseLocalDay } from "../local-day";
import { hostedNativePlanning, hostedTaskWorkspace } from "../hosted-workspace";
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
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const evidenceId = useId();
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
    <header className="revision-day-header">
      <div>
        <div className="revision-day-title"><h2>{day}</h2>
          {data && <span className="revision-day-status">{data.day_review?.review_skipped ? "Dismissed" : data.day_review ?
            `Reviewed (${data.day_review.rating}/5)` : "Missing review"}</span>}
        </div>
        <p>Daily review and recorded work</p>
      </div>
      <div className="revision-line revision-day-header-actions">
        <button type="button" disabled={editor.busy || editor.loading} onClick={() => void editor.refresh()}>Refresh day</button>
        {promote && <button type="button" onClick={promote}>Use as main day</button>}
        {(!hostedTaskWorkspace || hostedNativePlanning) && <a href={calendar} target="_blank" rel="noopener">Open in Calendar</a>}
      </div>
    </header>
    <p className="revision-day-receipt" role="status">{editor.message}</p>
    {fields && <div className="revision-columns">
      <form className="revision-retrospective" onSubmit={handleSave(() => save())} onKeyDown={saveShortcut}>
        <div className="revision-day-section-heading">
          <h3>Retrospective</h3><p>Capture how the day felt and what moved forward.</p>
        </div>
        <label>Overall day rating<select value={fields.rating ?? 3} data-grade={grade(fields.rating ?? 3)}
          onChange={e => editor.setFields({ ...fields, rating: Number(e.currentTarget.value) })}>
          {[5, 4, 3, 2, 1].map(score => <option key={score} value={score}>{score} / 5 — {grades[score - 1]}</option>)}
        </select></label>
        {([ ["highlights", "Highlights", "What went well or moved forward?"],
          ["friction", "Challenges or friction", "What slowed you down or felt difficult?"], ["notes", "Notes", undefined] ] as const).map(([key, label, placeholder]) =>
          <label key={key}>{label}<textarea rows={3} placeholder={placeholder} maxLength={10000} value={fields[key] ?? ""}
            onChange={e => editor.setFields({ ...fields, [key]: e.currentTarget.value })} /></label>)}
        <HistoricalRatings entries={editor.historical} />
        {editor.ratings.length > 0 && <RatingFields drafts={editor.ratings} update={editor.setRatings} disabled={false} />}
        <div className="revision-line revision-day-actions"><button className="revision-day-save" type="submit" disabled={locked}>Save day review</button>
          <button type="button" disabled={editor.busy || editor.loading} onClick={async () => {
            if (await confirm("Discard day drafts", `Discard unsaved text and ratings for ${day}? Saved rows remain.`, "Discard drafts")) await editor.refresh(true, "Drafts discarded for this date.");
          }}>Discard drafts</button>
          <button className="revision-day-dismiss" type="button" disabled={editor.busy || editor.loading} onClick={() => void save(true)}>Dismiss day</button>
        </div>
        <small>Ctrl+Enter saves this review. Enter adds a line in text fields.</small>
      </form>
      <div className="revision-day-evidence-control">
        <button type="button" aria-expanded={evidenceOpen} aria-controls={evidenceId}
          onClick={() => setEvidenceOpen(current => !current)}>{evidenceOpen ? "Hide evidence" : "Show evidence"}</button>
        <small>Recorded activity for {day}. Opening or hiding evidence keeps your draft; it does not save it.</small>
      </div>
      <section id={evidenceId} className="revision-day-evidence" aria-label="Recorded activity" data-evidence-open={evidenceOpen}>
        <div className="revision-day-section-heading revision-line">
          <div><h3>Recorded activity</h3><p>Sessions and tasks recorded for this day.</p></div>
          <div className="revision-day-group" role="group" aria-label="Breakdown grouping">
            <button type="button" aria-pressed={group === "tag"} onClick={() => setGroup("tag")}>Activity</button>
            <button type="button" aria-pressed={group === "task"} onClick={() => setGroup("task")}>Tasks</button>
          </div>
        </div>
        <p><strong>{data?.total_hours}h recorded</strong>{group === "task" && ` · ${data?.completed_tasks_count} done tasks created on ${day}`}</p>
        {filter && <p>{filter.type}: {filter.key === "__none__" ? "Direct session log" : filter.type === "tag" ? filter.key : data?.task_breakdown.find(row => row.task_id === filter.key)?.title ?? "Task"}{" "}
          <button type="button" onClick={() => setFilter(null)}>Clear filter</button></p>}
        <div className="revision-list">{breakdown?.length ? breakdown.map(row => <button className="revision-breakdown" type="button" key={row.key}
          aria-pressed={filter?.type === group && filter.key === row.key} onClick={() => setFilter(filter?.type === group && filter.key === row.key ? null : { type: group, key: row.key })}>
          <span>{row.title}</span><span>{row.hours}h</span><progress aria-label={`${row.title} relative to the day total`} value={row.hours} max={data?.total_hours || 1} />
        </button>) : <p>No activity logged.</p>}</div>
        <details><summary>How to read this breakdown</summary><p>Session time is attributed to the day the session starts. Tags use fan-out attribution, so overlapping tag totals can exceed the day total. These totals are not task completion counts.</p></details>
        <div className="revision-day-sessions-heading"><h4>Recorded sessions</h4>
          <span>{filter ? `${rows.length} of ` : ""}{data?.total_sessions}</span>
        </div>
        <div className="revision-list">{rows.map(row => <SessionRow key={row.id} row={row} open={open} compact />)}
          {!rows.length && <p>No matching sessions for this day.</p>}
        </div>
      </section>
    </div>}
  </article>;
}

export function SessionRow({ row, open, compact = false }: { row: Session; open: (row: Session) => void; compact?: boolean }) {
  const start = new Date(row.start_time);
  const duration = `${Math.round((row.duration_seconds ?? 0) / 6) / 10} min`;
  const Row = hostedTaskWorkspace ? "div" : "button";
  return <Row className="revision-session-row" {...(!hostedTaskWorkspace && { type: "button" as const, onClick: () => open(row) })}>
    <strong>{row.task?.title || row.notes || "Direct session log"}</strong>
    {compact ? <>
      <strong className="revision-session-duration">{duration}</strong>
      <time dateTime={row.start_time} title={start.toLocaleString()}>{start.toLocaleDateString(undefined, { month: "short", day: "numeric" })} · {start.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", ...(start.getSeconds() ? { second: "2-digit" } : {}) })}</time>
      <span>{row.tags || "#general"}</span>
    </> : <span>{start.toLocaleString()} · {duration} · {row.tags || "#general"}</span>}
    {row.task?.description && <span>{row.task.description}</span>}
    {row.task && row.notes && <span>{row.notes}</span>}
  </Row>;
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
  return <div className="revision-line revision-date"><label><span>Review date</span><input type="date" value={day} onChange={e => {
    const date = parseLocalDay(e.currentTarget.value);
    if (date && !date.startsWith("0000")) select(date);
  }} /></label><button type="button" onClick={() => select(localDay())}>Today</button></div>;
}
