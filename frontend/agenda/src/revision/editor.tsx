import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { writes, type Rating, type RatingWrite, type Scale, type Target } from "./data";

export function confirm(title: string, message: string, confirmLabel: string) {
  return window.appDialogs?.confirm({ title, message, confirmLabel, cancelLabel: "Cancel", danger: true }) ?? Promise.resolve(false);
}

export function errorText(error: unknown) { return error instanceof Error ? error.message : "Request failed."; }
export const saveShortcut = (event: KeyboardEvent<HTMLFormElement>) => {
  if (event.ctrlKey && event.key === "Enter") { event.preventDefault(); event.currentTarget.requestSubmit(); }
};

// Match the current Revision five bands, including neutral for a zero-width scale.
export const grade = (score: number, low = 1, high = 5) => high !== low
  ? Math.min(4, Math.floor(Math.max(0, Math.min(1, (score - low) / (high - low))) * 5)) + 1 : 0;

type Fields = { score: string; dismissed: boolean };
type RatingDraft = { scale: Scale; fields: Fields; baseline: Fields; original?: Rating; unavailable?: boolean };
type Loaded<T> = { value: T; scales: Scale[] | null; ratings: Rating[] };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function ratingDrafts(scales: Scale[], ratings: Rating[], existing: RatingDraft[]) {
  const prior = new Map(existing.map(draft => [draft.scale.id, draft]));
  const next = scales.map(scale => {
    const original = ratings.find(rating => rating.rating_definition_id === scale.id);
    const dismissed = original?.dismissed === true;
    // Dismissal stores 0; when undismissed, start from a usable score instead of a clamped DOM value.
    const score = !dismissed && original ? original.score : Math.ceil((scale.min_score + scale.max_score) / 2);
    const baseline = { score: String(score), dismissed };
    const old = prior.get(scale.id);
    prior.delete(scale.id);
    return { scale, baseline, original, fields: old && !same(old.fields, old.baseline) ? old.fields : baseline };
  });
  return [...next, ...[...prior.values()].filter(draft => !same(draft.fields, draft.baseline)).map(draft => ({ ...draft, unavailable: true }))];
}

// One mounted owner per date, task or inspected session. Refresh preserves dirty fields;
// each ACK rebases only the payload captured for this owner, never another editor.
export function useReview<T, F>(id: string, load: (id: string, signal?: AbortSignal) => Promise<Loaded<T>>, initial: (value: T) => F) {
  const [value, setValue] = useState<T>();
  const [fields, setFields] = useState<F>();
  const baseline = useRef<F | undefined>(undefined);
  const acknowledgements = useRef(new Map<string, string>());
  const [ratings, setRatings] = useState<RatingDraft[]>([]);
  const [historical, setHistorical] = useState<Rating[]>([]);
  const [message, setMessage] = useState("Loading review…");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const draft = useRef({ fields, ratings });
  draft.current = { fields, ratings };
  const operation = useRef(false);
  const read = useRef<AbortController>(null);

  async function refresh(discard = false, success?: string) {
    if (operation.current) return;
    read.current?.abort();
    const controller = new AbortController();
    const before = draft.current;
    read.current = controller;
    setReady(false); setLoading(true); setMessage("Loading review…");
    try {
      const result = await load(id, controller.signal);
      if (controller.signal.aborted) return;
      const seed = initial(result.value);
      const old = baseline.current;
      baseline.current = seed;
      const discardText = discard && draft.current.fields === before.fields;
      const discardRatings = discard && draft.current.ratings === before.ratings;
      setFields(current => discardText || current === undefined || same(old, current) ? seed : current);
      setValue(result.value);
      // A deliberate read establishes the latest baseline and may see another tab's writes.
      acknowledgements.current.clear();
      const scales = result.scales;
      if (!scales) { setMessage("Ratings unavailable. Rating drafts retained; retry refresh before saving ratings."); return; }
      setRatings(current => ratingDrafts(scales, result.ratings, discardRatings ? [] : current));
      const available = new Set(scales.map(scale => scale.id));
      setHistorical(result.ratings.filter(rating => !available.has(rating.rating_definition_id)));
      setReady(true);
      setMessage(discard && (!discardText || !discardRatings) ? "Newer edits retained." : success ?? "");
    } catch (error) {
      if (!controller.signal.aborted) setMessage(`Load failed. Drafts retained; retry refresh. ${errorText(error)}`);
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }
  useEffect(() => { void refresh(); return () => read.current?.abort(); }, [id]);

  async function sequence(action: () => Promise<string>, textOnly = false) {
    if (operation.current || loading || (!ready && (!textOnly || fields === undefined))) return false;
    operation.current = true; setBusy(true);
    try { setMessage(await action()); return true; }
    catch (error) { setMessage(errorText(error)); return false; }
    finally { operation.current = false; setBusy(false); }
  }

  async function save(scope: { type: Target; id: string } | null, body?: F, write?: (body: F) => Promise<unknown>) {
    const captured = scope ? ratings.map(({ scale, fields: input, unavailable }) => {
      const score = Number(input.score);
      const valid = !unavailable && (input.dismissed || (input.score.trim() !== "" && Number.isInteger(score) && score >= scale.min_score && score <= scale.max_score));
      const payload: RatingWrite = { rating_definition_id: scale.id, target_type: scope.type,
        target_id: scope.id, score: input.dismissed ? 0 : score, dismissed: input.dismissed };
      return { valid, payload, input, scale };
    }) : [];
    return sequence(async () => {
      const invalid = captured.find(draft => !draft.valid);
      if (invalid) throw new Error(invalid.scale.name + ": adjust to the current range or dismiss; refresh or discard if the scale no longer exists.");
      let phase = "Review fields";
      setMessage("Saving review…");
      try {
        if (write && body !== undefined) {
          const signature = JSON.stringify(body);
          if (acknowledgements.current.get("fields") !== signature) {
            await write(body);
            acknowledgements.current.set("fields", signature);
            baseline.current = body;
          }
        }
        phase = "Ratings";
        for (const { payload, input, scale } of captured) {
          const signature = JSON.stringify(payload);
          if (acknowledgements.current.get(scale.id) === signature) continue;
          const result = await writes.rating(payload);
          if (result?.target_id !== payload.target_id || result.target_type !== payload.target_type ||
            result.rating_definition_id !== payload.rating_definition_id) throw new Error("Missing exact rating acknowledgement.");
          acknowledgements.current.set(scale.id, signature);
          setRatings(current => current.map(draft => draft.scale.id === scale.id ? { ...draft, baseline: input, original: result } : draft));
        }
        return "Saved submitted values.";
      } catch (error) {
        throw new Error(`${phase} save incomplete. Acknowledged writes remain saved; retry sends unfinished or changed values. A lost response may have saved. ${errorText(error)}`);
      }
    }, scope === null);
  }

  const dirty = !same(fields, baseline.current) || ratings.some(draft => !same(draft.fields, draft.baseline));
  useEffect(() => {
    if (!dirty && !busy) return;
    function guard(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ""; }
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty, busy]);
  return { value, fields, setFields, ratings, setRatings, historical, message, ready, busy, loading, refresh, save, sequence, dirty, setValue };
}

export function RatingFields({ drafts, update, disabled }: {
  drafts: RatingDraft[]; update: (drafts: RatingDraft[]) => void; disabled: boolean;
}) {
  function change(id: string, part: Partial<Fields>) {
    update(drafts.map(draft => draft.scale.id === id ? { ...draft, fields: { ...draft.fields, ...part } } : draft));
  }
  return <fieldset className="revision-ratings" disabled={disabled}><legend>Custom ratings</legend>
    {!drafts.length && <p>No scales in this context.</p>}
    {drafts.map(({ scale, fields, unavailable }) => {
      const score = Number(fields.score);
      const isRange = fields.score !== "" && score >= scale.min_score && score <= scale.max_score;
      return <div className="revision-rating" key={scale.id}>
        <label>{scale.name}{scale.is_required && " (essential)"}
          <input type={isRange ? "range" : "number"} min={scale.min_score} max={scale.max_score} step={1}
            value={fields.score} disabled={fields.dismissed || unavailable} onChange={e => change(scale.id, { score: e.currentTarget.value })} />
        </label>
        <span className="revision-grade" data-grade={grade(score, scale.min_score, scale.max_score)}>
          {fields.dismissed ? "Dismissed" : `${fields.score} / ${scale.max_score}`}
        </span>
        <button type="button" disabled={unavailable} onClick={() => change(scale.id, { dismissed: !fields.dismissed })}>
          {fields.dismissed ? "Undismiss" : "Dismiss"} <span className="revision-visually-hidden">{scale.name}</span>
        </button>
        {scale.description && <p>{scale.description}</p>}
        {unavailable && <p role="alert">Scale unavailable. Discard its draft or restore the scale and refresh.</p>}
        {!isRange && !fields.dismissed && <p>Saved or drafted score is outside the current range ({scale.min_score} to {scale.max_score}).</p>}
      </div>;
    })}
  </fieldset>;
}

export function HistoricalRatings({ entries }: { entries: Rating[] }) {
  return entries.length > 0 && <section aria-label="Historical ratings"><h4>Historical ratings · read only</h4>
    <ul>{entries.map(entry => <li key={entry.id}>{entry.definition?.name ?? "Previous scale"}: {entry.dismissed ? "Dismissed" : entry.score}</li>)}</ul>
  </section>;
}

export function handleSave(action: () => unknown) {
  return (event: FormEvent) => { event.preventDefault(); void action(); };
}
