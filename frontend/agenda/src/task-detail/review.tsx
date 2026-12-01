import { useLayoutEffect, useRef, useState } from "react";
import { usePlanDepartureGuard } from "../plan-shared";
import { useRead } from "../use-read";
import { readRatingDefinitions, readTaskStats, saveRating, saveReview, type Definition, type Rating, type Review, type Stats } from "./data";

const textFields = [["what_went_well", "What went well"], ["blockers", "Blockers"], ["key_takeaways", "Key takeaways"]] as const;
const reviewFields = (review: Partial<Review> | null) => ({ difficulty: review?.difficulty ?? 3,
  what_went_well: review?.what_went_well ?? "", blockers: review?.blockers ?? "", key_takeaways: review?.key_takeaways ?? "" });
const ratingFields = (def: Definition, entry?: Rating) => ({
  score: entry && !entry.dismissed && entry.score != null ? entry.score : Math.ceil((def.min_score + def.max_score) / 2),
  dismissed: entry?.dismissed ?? false,
});

type ReviewActivity = (activity: { dirty: boolean; pending: boolean }) => void;
type Edit<T> = { published: T; draft: T; exists: boolean; conflict: boolean };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const dirty = (edit: Edit<unknown>) => !same(edit.published, edit.draft);
function install<T>(published: T, exists: boolean, prior?: Edit<T>, submitted?: T): Edit<T> {
  const clean = !prior || (submitted === undefined ? !dirty(prior) : same(prior.draft, submitted));
  const draft = clean ? published : prior.draft;
  const conflict = !clean && !same(published, draft) && submitted === undefined &&
    (prior.conflict || prior.exists !== exists || !same(prior.published, published));
  return { published, draft, exists, conflict };
}

type Form = { review: Edit<ReturnType<typeof reviewFields>>; ratings: Record<string, Edit<ReturnType<typeof ratingFields>>> };
type Attempt = { review?: Form["review"]["draft"]; rating?: { id: string; draft: Form["ratings"][string]["draft"]; expected: Form["ratings"][string]["draft"] } };
function readback(stats: Stats, definitions: Definition[], prior?: Form, attempted?: Attempt): Form {
  const update = <T,>(published: T, exists: boolean, edit?: Edit<T>, sent?: T, expected = sent) =>
    install(published, exists, edit, exists && same(published, expected) ? sent : undefined);
  return {
    review: update(reviewFields(stats.task_review), Boolean(stats.task_review), prior?.review, attempted?.review),
    ratings: Object.fromEntries(definitions.map(def => {
      const entry = stats.custom_ratings.find(row => row.rating_definition_id === def.id);
      const attempt = attempted?.rating?.id === def.id ? attempted.rating : undefined;
      return [def.id, update(ratingFields(def, entry), Boolean(entry), prior?.ratings[def.id], attempt?.draft, attempt?.expected)];
    })),
  };
}

export function Postmortem({ stats, blocked, onActivity }: { stats: Stats; blocked: boolean; onActivity?: ReviewActivity }) {
  const { read, retry } = useRead(readRatingDefinitions, stats.task.id);
  return <section className="panel td-panel" aria-labelledby="td-postmortem"><h2 id="td-postmortem" tabIndex={-1}>Task post-mortem</h2>
    <p>This review is for this task only. It does not change task status or schedules.</p>
    {read.status === "loading" && <p role="status">Loading task rating definitions…</p>}
    {read.status === "failed" && <p role="alert">Task ratings unavailable. <button type="button" onClick={retry}>Retry ratings</button></p>}
    {read.status === "ready" && <ReviewForm stats={stats} definitions={read.data} blocked={blocked} onActivity={onActivity} />}
  </section>;
}

function ReviewForm({ stats, definitions, blocked, onActivity }: { stats: Stats; definitions: Definition[]; blocked: boolean; onActivity?: ReviewActivity }) {
  const [form, setForm] = useState(() => readback(stats, definitions));
  const { review, ratings } = form;
  const edits = [review, ...Object.values(ratings)];
  const changed = edits.some(dirty);
  const conflict = edits.some(edit => edit.conflict && dirty(edit));
  const canSave = changed || edits.some(edit => !edit.exists);
  const lock = useRef(false);
  const uncertain = useRef<Attempt | undefined>(undefined);
  const [needsRead, setNeedsRead] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState("");
  const publishedReview = stats.task_review;
  const publishedRatings = stats.custom_ratings;
  useLayoutEffect(() => {
    const attempted = uncertain.current;
    uncertain.current = undefined;
    setForm(value => readback(stats, definitions, value, attempted));
    setNeedsRead(false);
    if (attempted) setFeedback("Saved review checked. Any remaining edits are unsaved.");
  // Task property acknowledgements can replace stats without refreshing review data.
  }, [publishedReview, publishedRatings, definitions]);
  usePlanDepartureGuard(changed || pending);
  useLayoutEffect(() => { onActivity?.({ dirty: changed, pending }); }, [changed, pending, onActivity]);

  return <form onSubmit={async event => {
    event.preventDefault();
    if (lock.current || blocked || conflict || needsRead || !canSave) return;
    lock.current = true;
    setPending(true);
    setFeedback("Checking saved review…");
    try {
      // These endpoints have no conditional write token. Check the published values
      // before sending any captured edits, without promising atomic cross-tab exclusion.
      const statsNow = await readTaskStats(stats.task.id, new AbortController().signal);
      const current = readback(statsNow, definitions, form);
      setForm(value => readback(statsNow, definitions, value));
      if ([current.review, ...Object.values(current.ratings)].some(edit => edit.conflict)) {
        setFeedback("Saved review or ratings changed. Nothing was written.");
        return;
      }
      const shouldSave = <T,>(edit: Edit<T>) => dirty(edit) || !edit.exists;
      if (shouldSave(current.review)) {
        uncertain.current = { review: current.review.draft };
        const saved = reviewFields(await saveReview({ ...current.review.draft, task_id: stats.task.id }));
        uncertain.current = undefined;
        setForm(value => ({ ...value, review: install(saved, true, value.review, current.review.draft) }));
      }
      for (const def of definitions) {
        const edit = current.ratings[def.id];
        if (!shouldSave(edit)) continue;
        const expected = edit.draft.dismissed ? { ...ratingFields(def), dismissed: true } : edit.draft;
        uncertain.current = { rating: { id: def.id, draft: edit.draft, expected } };
        const saved = ratingFields(def, await saveRating({ rating_definition_id: def.id, target_type: "task", target_id: stats.task.id,
          score: edit.draft.dismissed ? 0 : edit.draft.score, dismissed: edit.draft.dismissed }));
        uncertain.current = undefined;
        setForm(value => ({ ...value, ratings: { ...value.ratings, [def.id]: install(saved, true, value.ratings[def.id], edit.draft) } }));
      }
      setFeedback("Review saved. Later edits stay unsaved.");
    } catch {
      setNeedsRead(Boolean(uncertain.current));
      setFeedback(uncertain.current ? "Review save incomplete. Refresh the current task to check saved values before any new save."
        : "Could not check the saved review. Nothing was written.");
    } finally { setPending(false); lock.current = false; }
  }}>
    <div className="td-fields">
      <label>Difficulty<select value={review.draft.difficulty} onChange={e => {
        const difficulty = Number(e.target.value);
        setForm(value => ({ ...value, review: { ...value.review, draft: { ...value.review.draft, difficulty } } }));
      }}>
        {[...new Set([...Array.from({ length: 10 }, (_, i) => i + 1), review.draft.difficulty])].map(n => <option key={n}>{n}</option>)}
      </select></label>
      {textFields.map(([key, label]) => <label key={key}>{label}<textarea rows={2} value={review.draft[key]}
        onChange={e => {
          const text = e.target.value;
          setForm(value => ({ ...value, review: { ...value.review, draft: { ...value.review.draft, [key]: text } } }));
        }} /></label>)}
    </div>
    {definitions.map(def => {
      const { score, dismissed } = ratings[def.id].draft;
      const update = (change: Partial<typeof ratings[string]["draft"]>) => setForm(value => {
        const edit = value.ratings[def.id];
        return { ...value, ratings: { ...value.ratings, [def.id]: { ...edit, draft: { ...edit.draft, ...change } } } };
      });
      return <div key={def.id} className="td-field-group">
        <p>{def.description}</p>
        <label>{def.name}{def.is_required && " (required)"} · {dismissed ? "Dismissed" : `${score} / ${def.max_score}`}
          <input type="range" min={def.min_score} max={def.max_score} value={score} disabled={dismissed}
            onChange={e => update({ score: Number(e.target.value) })} /></label>
        <button type="button" onClick={() => update({ dismissed: !dismissed })}>{dismissed ? "Undismiss" : "Dismiss"} {def.name}</button>
      </div>;
    })}
    <div className="td-actions">
      <button type="submit" disabled={blocked || pending || conflict || needsRead || !canSave}>Save task review</button>
      <button type="button" disabled={blocked || pending || needsRead || !changed} onClick={() => {
        setForm({ review: install(review.published, review.exists),
          ratings: Object.fromEntries(Object.entries(ratings).map(([key, edit]) => [key, install(edit.published, edit.exists)])) });
        setFeedback("");
      }}>Discard review edits</button>
    </div>
    {conflict && <p role="alert">The saved review or ratings changed while you were editing. Discard review edits to load the latest saved values before editing again.</p>}
    {feedback && <p role="status">{feedback}</p>}
  </form>;
}
