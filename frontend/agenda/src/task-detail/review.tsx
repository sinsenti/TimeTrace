import { useLayoutEffect, useRef, useState } from "react";
import { usePlanDepartureGuard } from "../plan-shared";
import { useRead } from "../use-read";
import { readRatingDefinitions, saveRating, saveReview, type Definition, type Stats } from "./data";
const reviewFields = { difficulty: 3, what_went_well: "", blockers: "", key_takeaways: "" };
const textFields = [["what_went_well", "What went well"], ["blockers", "Blockers"], ["key_takeaways", "Key takeaways"]] as const;
const ratingValue = (entry: { score: number | null; dismissed: boolean }) => `${entry.dismissed ? 0 : entry.score}:${entry.dismissed}`;

type ReviewActivity = (activity: { dirty: boolean; pending: boolean }) => void;

export function Postmortem({ stats, blocked, onActivity }: { stats: Stats; blocked: boolean; onActivity?: ReviewActivity }) {
  const { read, retry } = useRead(readRatingDefinitions, stats.task.id);
  return <section className="panel td-panel" aria-labelledby="td-postmortem"><h2 id="td-postmortem">Task post-mortem</h2>
    <p>This review is for this task only. It does not change task status or schedules.</p>
    {read.status === "loading" && <p role="status">Loading task rating definitions…</p>}
    {read.status === "failed" && <p role="alert">Task ratings unavailable. <button type="button" onClick={retry}>Retry ratings</button></p>}
    {read.status === "ready" && <ReviewForm stats={stats} definitions={read.data} blocked={blocked} onActivity={onActivity} />}
  </section>;
}

function ReviewForm({ stats, definitions, blocked, onActivity }: { stats: Stats; definitions: Definition[]; blocked: boolean; onActivity?: ReviewActivity }) {
  const initial = () => ({ difficulty: stats.task_review?.difficulty ?? 3,
    what_went_well: stats.task_review?.what_went_well ?? "", blockers: stats.task_review?.blockers ?? "",
    key_takeaways: stats.task_review?.key_takeaways ?? "" });
  const [baseline, setBaseline] = useState(initial);
  const [draft, setDraft] = useState(baseline);
  const [ratingBase, setRatingBase] = useState(() => Object.fromEntries(definitions.map(def => {
    const entry = stats.custom_ratings.find(row => row.rating_definition_id === def.id);
    return [def.id, { score: (!entry?.dismissed && entry?.score != null) ? entry.score : Math.ceil((def.min_score + def.max_score) / 2), dismissed: entry?.dismissed ?? false }];
  })));
  const [ratings, setRatings] = useState(ratingBase);
  const reviewAck = useRef(stats.task_review ? JSON.stringify(baseline) : "");
  const ratingAcks = useRef(new Map(stats.custom_ratings.map(row => [row.rating_definition_id, ratingValue(row)])));
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline) || JSON.stringify(ratings) !== JSON.stringify(ratingBase);
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState("");
  usePlanDepartureGuard(dirty || pending);
  useLayoutEffect(() => { onActivity?.({ dirty, pending }); }, [dirty, pending, onActivity]);

  return <form onSubmit={async event => {
    event.preventDefault();
    if (lock.current || blocked) return;
    lock.current = true;
    setPending(true);
    setFeedback("Saving review…");
    try {
      if (reviewAck.current !== JSON.stringify(draft)) {
        await saveReview({ ...draft, task_id: stats.task.id });
        reviewAck.current = JSON.stringify(draft);
        setBaseline(draft);
      }
      for (const definition of definitions) {
        const id = definition.id;
        const value = ratings[id];
        const signature = ratingValue(value);
        if (ratingAcks.current.get(id) === signature) continue;
        await saveRating({ rating_definition_id: id, target_type: "task", target_id: stats.task.id,
          score: value.dismissed ? 0 : value.score, dismissed: value.dismissed });
        ratingAcks.current.set(id, signature);
        setRatingBase(base => ({ ...base, [id]: value }));
      }
      setFeedback("Review saved. Later edits stay unsaved.");
    } catch { setFeedback("Review save incomplete. Confirmed fields are retained. Refresh the current task to verify the outcome before repeating an unconfirmed write."); }
    finally { setPending(false); lock.current = false; }
  }}>
    <div className="td-fields">
      <label>Difficulty<select value={draft.difficulty} onChange={e => setDraft({ ...draft, difficulty: Number(e.target.value) })}>
        {[...new Set([1, 2, 3, 4, 5, draft.difficulty])].map(n => <option key={n}>{n}</option>)}
      </select></label>
      {textFields.map(([key, label]) => <label key={key}>{label}<textarea rows={2} value={draft[key] ?? reviewFields[key]}
        onChange={e => setDraft({ ...draft, [key]: e.target.value })} /></label>)}
    </div>
    {definitions.map(def => <div key={def.id} className="td-field-group">
      <p>{def.description}</p>
      <label>{def.name}{def.is_required && " (required)"} · {ratings[def.id].dismissed ? "Dismissed" : `${ratings[def.id].score} / ${def.max_score}`}
        <input type="range" min={def.min_score} max={def.max_score} value={ratings[def.id].score} disabled={ratings[def.id].dismissed}
          onChange={e => setRatings({ ...ratings, [def.id]: { ...ratings[def.id], score: Number(e.target.value) } })} /></label>
      <button type="button" onClick={() => setRatings({ ...ratings, [def.id]: { ...ratings[def.id], dismissed: !ratings[def.id].dismissed } })}>
        {ratings[def.id].dismissed ? "Undismiss" : "Dismiss"} {def.name}</button>
    </div>)}
    <div className="td-actions">
      <button type="submit" disabled={blocked || pending}>Save task review</button>
      <button type="button" disabled={pending || !dirty} onClick={() => { setDraft(baseline); setRatings(ratingBase); }}>Discard review edits</button>
    </div>
    {feedback && <p role="status">{feedback}</p>}
  </form>;
}
