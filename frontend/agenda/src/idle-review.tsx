import { useId, useState } from "react";
import type { GapTarget } from "./timer-notification-items";
import { useTimerWorkspace, type IdleDecision } from "./timer-workspace";

const localTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
  timeZoneName: "shortOffset",
});

function canClaim(gap: { onset: string | null; boundary_source: string }) {
  return gap.onset !== null && gap.boundary_source !== "legacy_uncertain";
}

export function IdleReview({ blocked, target }: { blocked: boolean; target?: GapTarget }) {
  const { state, control } = useTimerWorkspace();
  const headingId = useId();
  const [choices, setChoices] = useState<Record<string, IdleDecision>>({});
  const [message, setMessage] = useState("");
  const gaps = state.timers.flatMap(timer => timer.idle_gaps.filter(gap => !gap.decision &&
    (!target || (target.timerId === timer.id && target.id === gap.id))).map(gap => ({ timer, gap })));
  const choiceFor = ({ timer, gap }: typeof gaps[number]) => {
    const choice = choices[gap.id];
    return choice?.timer_id === timer.id && choice.expected_revision === timer.revision && gap.return_at &&
      (choice.decision !== "claim" || canClaim(gap)) ? choice : undefined;
  };
  const selected = gaps.flatMap(item => choiceFor(item) ?? []);

  async function apply() {
    if (blocked || !selected.length) return;
    // Each revision belongs to the evidence shown with the choice, never a newer poll.
    const { acknowledged, remaining } = await control.review(selected);
    setChoices(previous => {
      const next = { ...previous };
      for (const id of acknowledged) delete next[id];
      return next;
    });
    setMessage(`${acknowledged.length} selected gap decision(s) acknowledged; ${remaining.length} not applied.`);
  }

  return <>
    {gaps.length > 0 && <section className="idle-review" aria-labelledby={headingId}>
      <h3 id={headingId}>{target ? "Review timer inactivity gap" : "Review idle gaps"}</h3>
      <p>Claim adds only the observed absence as work. Discard excludes it. Timing stays paused until you explicitly Resume.</p>
      {gaps.map(item => {
        const { timer, gap } = item;
        const uncertain = gap.boundary_source === "legacy_uncertain";
        return <fieldset key={gap.id}>
          <legend>{timer.task_title || "Unassigned"} · timer {timer.id.slice(-8)}</legend>
          <p>Idle gap {gap.id.slice(-8)}: {gap.onset === null ? "start time unavailable" :
            <time dateTime={gap.onset}>{localTime.format(new Date(gap.onset))}</time>} — {gap.return_at ?
            <time dateTime={gap.return_at}>{localTime.format(new Date(gap.return_at))}</time> :
            gap.onset === null ? "return time unavailable" : "waiting for observed return"}
            {uncertain && " (legacy boundary uncertain)"}</p>
          <label>Decision
            <select aria-label={`Decision for gap ${gap.id.slice(-8)}`} disabled={blocked || !gap.return_at}
              value={choiceFor(item)?.decision ?? ""} onChange={event => {
                const value = event.target.value;
                setMessage("");
                setChoices(previous => {
                  const next = { ...previous };
                  if (value === "claim" || value === "discard") {
                    next[gap.id] = { timer_id: timer.id, gap_id: gap.id, expected_revision: timer.revision, decision: value };
                  } else delete next[gap.id];
                  return next;
                });
              }}>
              <option value="">Leave unresolved</option>
              <option value="claim" disabled={!canClaim(gap)}>Claim as work</option>
              <option value="discard">Discard absence</option>
            </select>
          </label>
          {choices[gap.id] && !choiceFor(item) && <p>Timer changed. Review the current gap before choosing again.</p>}
        </fieldset>;
      })}
      <button type="button" disabled={blocked || !selected.length} onClick={() => void apply()}>Apply selected decisions</button>
    </section>}
    {message && <p className="timer-notice" role="status">{message}</p>}
    {target && !gaps.length && !message && <p role="status">This gap no longer needs review.</p>}
  </>;
}
