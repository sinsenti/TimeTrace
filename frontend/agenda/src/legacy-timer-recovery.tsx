import { useRef, useState } from "react";
import { localDay } from "./local-day";
import { pageHref, previewDestination } from "./preview-routes";
import { useTimerWorkspace, type LegacyTimerHoldReview } from "./timer-workspace";

const dateAndTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "shortOffset",
});
const actionLabels: Record<string, string> = {
  start: "Start timer", stop: "Stop timer", toggle: "Start or stop timer", resolve: "Review timer inactivity gap",
};

function boundary(value: string | null) {
  const date = value ? new Date(value) : undefined;
  return date && Number.isFinite(date.getTime()) ? date : undefined;
}

export function LegacyTimerRecovery({ onCleared }: { onCleared: () => void }) {
  const { control, state, quick } = useTimerWorkspace();
  const [review, setReview] = useState<LegacyTimerHoldReview>();
  const [result, setResult] = useState("");
  const launcher = useRef<HTMLButtonElement>(null);
  const blocked = !state.fresh || state.pending || quick.pending;
  const start = boundary(review?.start ?? null);
  const end = boundary(review?.end ?? null);
  const calendar = previewDestination("calendar");
  const days = [...new Set([start, end].flatMap(value => value ? [localDay(value)] : []))];

  function inspect() {
    const next = control.inspectLegacyHold();
    setReview(next ?? undefined);
    setResult(next ? "" : "Could not inspect this hold. Refresh timer status and try again. No data changed.");
  }

  function closeReview() {
    setReview(undefined);
    launcher.current?.focus();
  }

  function release() {
    if (!review || blocked) return;
    const cleared = review.release();
    if (cleared) {
      setReview(undefined);
      onCleared();
    } else closeReview();
    setResult(cleared ? "Hold cleared. Checking current timer status…" :
      "The hold could not be cleared. Inspect it again. No data changed.");
  }

  return <section aria-label="Old timer hold" className="timer-notice">
    <button ref={launcher} type="button" disabled={blocked} aria-expanded={Boolean(review)}
      onClick={review ? closeReview : inspect}>Review old timer hold</button>
    {review && <>
      <p>Unconfirmed action: {Object.hasOwn(actionLabels, review.operation) ? actionLabels[review.operation] : "Older timer action"}.</p>
      <p>Time range: {start ? <time dateTime={start.toISOString()}>{dateAndTime.format(start)}</time> : "Start unknown"}
        {" — "}{end ? <time dateTime={end.toISOString()}>{dateAndTime.format(end)}</time> : "End unknown"}.</p>
      <p>The action might already have saved work. Check the current timer and Calendar before clearing this hold.</p>
      <ul>{days.length ? days.map(day => <li key={day}>
        <a href={pageHref(calendar, { date: day })} target="_blank" rel="noopener">Open Calendar for {day} (new tab)</a>
      </li>) : <li><a href={calendar} target="_blank" rel="noopener">Open Calendar (new tab)</a></li>}</ul>
      <p>Clearing only removes the hold in this tab. It does not retry the action or change saved work.</p>
      <div className="timer-actions">
        <button type="button" disabled={blocked} onClick={release}>I checked Calendar — clear timer hold</button>
        <button type="button" onClick={closeReview}>Cancel review</button>
      </div>
    </>}
    {result && <p role="status">{result}</p>}
  </section>;
}
