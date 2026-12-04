import { useRef, useState } from "react";
import { planInterval } from "../plan-times";
import type { EditableEntry } from "./mutations";
import { readLatest } from "./mutations";

export type WriteReview = { row: EditableEntry; attempt: string; message: string };

export function ReviewAttempt({ review, reviewed }: {
  review: WriteReview; reviewed: (latest: Awaited<ReturnType<typeof readLatest>>) => void;
}) {
  const [latest, setLatest] = useState<Awaited<ReturnType<typeof readLatest>>>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  async function check() {
    if (lock.current) return;
    lock.current = true;
    setChecking(true);
    setLatest(undefined);
    setError("");
    try { setLatest(await readLatest(review.row)); }
    catch (failure) { setError(`${(failure as Error).message} No write was sent. Retry the read.`); }
    finally { lock.current = false; setChecking(false); }
  }
  return <section className="plan-recovery" aria-label="Review unconfirmed Calendar change">
    <p role="status">{review.message} {review.attempt} Read the current entry before editing it again. This will not repeat the attempt.</p>
    {latest === null && <p role="status">This exact entry is no longer available.</p>}
    {latest && <p role="status">Latest saved: {latest.id} · {latest.end_time ? planInterval(latest.start_time, latest.end_time)
      : `${new Date(latest.start_time).toLocaleString()} · End unknown`}. This read does not confirm the attempted write.</p>}
    {error && <p role="alert">{error}</p>}
    <div className="plan-actions">
      <button type="button" disabled={checking} onClick={check}>{checking ? "Reading entry…" : "Read latest entry (read only)"}</button>
      {latest !== undefined && <button type="button" disabled={checking} onClick={() => reviewed(latest)}>Reviewed — discard attempt</button>}
    </div>
  </section>;
}
