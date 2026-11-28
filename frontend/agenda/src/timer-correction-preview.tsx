import type { components } from "./api.generated";
import type { ActiveTimer, Correction } from "./timer-workspace";
import { workApi } from "./work-api";
import { WorkInterval, workTime } from "./work-fields";

type Schema = components["schemas"];
export type CorrectionRequest = Schema["CorrectionPreviewRequest"];
type Target = Exclude<CorrectionRequest["target"], Schema["CorrectionSelection"]>;
export type Candidate = {
  target: Target;
  start: string;
  end?: string | null;
  task: string | null;
  plan: string | null;
  note?: string | null;
};
export const targetKey = (target: Target) => target.kind === "saved" ? `saved:${target.work_id}` : `${target.kind}:${target.segment_id}`;
export const targetLabel = ({ kind }: Target) => kind === "running" ? "Running interval" : kind === "buffered" ? "Buffered interval" : "Saved recorded interval";

export function sameCorrectionRequest(signed: CorrectionRequest, requested: CorrectionRequest) {
  const keys = (target: CorrectionRequest["target"]) => (target.kind === "selection" ? target.targets : [target])
    .map(item => item.kind === "saved" ? `${targetKey(item)}@${item.expected_revision}` : targetKey(item)).sort();
  if (signed.target.kind !== requested.target.kind ||
    JSON.stringify(keys(signed.target)) !== JSON.stringify(keys(requested.target))) return false;
  // The daemon canonicalizes UTC and sorts selected targets. Do not round away
  // the fractional evidence or rebuild the envelope for commit.
  const utc = (value: string) => value.replace(/(?:Z|\+00:00)$/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  const a = signed.change, b = requested.change;
  if (a.kind === "set_start" && b.kind === "set_start") return a.timezone === b.timezone &&
    a.local_datetime === b.local_datetime && a.offset_seconds === b.offset_seconds && utc(a.start_utc) === utc(b.start_utc);
  if (a.kind === "exclude" && b.kind === "exclude") return a.timezone === b.timezone &&
    a.start_local_datetime === b.start_local_datetime && a.end_local_datetime === b.end_local_datetime &&
    a.start_offset_seconds === b.start_offset_seconds && a.end_offset_seconds === b.end_offset_seconds &&
    utc(a.start_utc) === utc(b.start_utc) && utc(a.end_utc) === utc(b.end_utc);
  return false;
}

export async function readCorrectionCandidates(timer: ActiveTimer): Promise<Candidate[]> {
  // Saved summaries are membership evidence only. Obtain current saved geometry
  // and revision from its own read boundary, never from task/time overlap.
  const closed = await Promise.all((timer.segments ?? []).map(async (segment): Promise<Candidate> => {
    if (segment.recorded_work_id) {
      const row = await workApi.readWork(segment.recorded_work_id);
      return { target: { kind: "saved", work_id: row.id, expected_revision: row.revision },
        start: row.start_time, end: row.end_time, task: row.task_id, plan: row.scheduled_session_id, note: row.notes };
    }
    if (!segment.start_time || !segment.end_time) throw new Error("An unfinished interval has no authoritative endpoints.");
    return { target: { kind: "buffered", segment_id: segment.id }, start: segment.start_time, end: segment.end_time,
      task: segment.task_id ?? null, plan: segment.scheduled_session_id ?? null, note: segment.notes };
  }));
  return timer.state === "running" && timer.running_start && timer.running_segment_id ? [{
    target: { kind: "running", segment_id: timer.running_segment_id }, start: timer.running_start,
    task: timer.task_id, plan: timer.scheduled_session_id,
  }, ...closed] : closed;
}

export function CorrectionOwnership({ candidate }: { candidate: Candidate }) {
  return <span>Task: {candidate.task ?? "unassigned"} · Linked plan: {candidate.plan ?? "none"}</span>;
}

export function TimerCorrectionPreview({ approval, candidates }: { approval: Correction; candidates: Candidate[] }) {
  const plan = "plan" in approval ? approval.plan : approval;
  const { change } = approval.request;
  const zone = change.kind === "step_start" ? undefined : change.timezone;
  const context = (source: string) => candidates.find(({ target }) => target.kind === "saved" ?
    `saved:${target.work_id}` === source : target.segment_id === source);
  return <section className="work-preview" aria-label="Signed correction preview">
    <p>Accepted cutoff: <time dateTime={approval.cutoff}>{workTime(approval.cutoff, zone)}</time></p>
    {change.kind === "set_start" && <p>Signed local start: {change.local_datetime} · {change.timezone} · UTC offset {change.offset_seconds}s</p>}
    {change.kind === "exclude" && <p>Signed break: {change.start_local_datetime} (UTC offset {change.start_offset_seconds}s) – {change.end_local_datetime} (UTC offset {change.end_offset_seconds}s) · {change.timezone}</p>}
    {(["before", "after"] as const).map(side => {
      const intervals = plan[side];
      return <div key={side}>
        <h3>{side === "before" ? "Before" : "Retained after"}</h3>
        <ul>{(Array.isArray(intervals) ? intervals : [intervals]).map((interval: Schema["CorrectionInterval" | "CorrectionFragment"]) => {
          const fragment = "source_segment_id" in interval ? interval : null;
          const owner = fragment ? context(fragment.source_segment_id) : candidates[0];
          return <li key={fragment?.segment_id ?? interval.start_utc}>
            <WorkInterval start={interval.start_utc} end={interval.end_utc} timeZone={zone} />
            {owner && <div>{targetLabel(owner.target)} · <CorrectionOwnership candidate={owner} /></div>}
            {fragment && side === "after" && <div>{fragment.segment_id === fragment.source_segment_id ?
              "Original identity retained" : `New retained fragment · ${fragment.segment_id}`}{fragment.running ? " · Continues recording" : ""}</div>}
          </li>;
        })}</ul>
      </div>;
    })}
    {plan.action === "exclude" ? <p>{plan.removed_seconds}s of selected work removed; {plan.already_uncredited_seconds}s already uncredited;
      {" "}{plan.unselected_covered_seconds}s of unselected coverage unchanged.</p> : <p>{plan.duration_seconds}s retained at the cutoff. The selected interval keeps its identity.</p>}
    {plan.action === "set_start" && plan.presentation?.day_rebucket === "True" &&
      <p>Start day changes from {plan.presentation.before_local_day} to {plan.presentation.after_local_day}.</p>}
    {"plan" in approval && <p>The earliest retained part of saved work keeps its original identity. Ratings and reviews are not copied to new fragments.</p>}
    <p>Retained work keeps its task and explicit plan link. Schedules stay unchanged; paused timers stay paused. Work after the cutoff is not included in this preview.</p>
    {[...new Set([...approval.warnings, ...plan.warnings])].map(warning => <p key={warning}>{warning}</p>)}
  </section>;
}
