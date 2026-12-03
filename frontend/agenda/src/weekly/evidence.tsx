import { hostedWorkspace } from "../hosted-workspace";
import { pageHref, previewDestination, type PreviewPage } from "../preview-routes";
import { taskDetailHref } from "../task-detail/context";
import type { WeeklyEvidence } from "./data";
import { weeklyTimes } from "./times";
import { weeklyDailyComparison } from "./daily-comparison";

const hours = (value: number | null | undefined) => `${(value ?? 0).toFixed(2)}h`;
const duration = (seconds: number | null) => seconds === null ? "unavailable" :
  seconds > 0 && seconds < 1 ? `${seconds.toExponential(3)}s` : hours(seconds / 3600);

function goalProgress(goal: WeeklyEvidence["goals"][number]) {
  const recorded = duration(goal.summed_recorded_work_seconds);
  const target = duration(goal.target_seconds);
  return goal.direction === "at_most"
    ? `${recorded} recorded · At most ${target} · ${goal.cap_display ?? "Unavailable"}`
    : `${recorded} / ${target} · ${goal.percentage_display}`;
}

function destination(page: PreviewPage, query?: Record<string, string>) {
  return pageHref(previewDestination(page), query);
}

function TaskDetails({ id, label = "Task details", returnTo }: { id: string; label?: string; returnTo: string }) {
  return <a href={taskDetailHref(id, returnTo)}>{label}</a>;
}

export function Evidence({ report: d, focused, onToggleView, returnTo }: {
  report: WeeklyEvidence; focused: boolean; onToggleView: () => void; returnTo: string;
}) {
  const meta = d.summed_recorded_work.meta;
  const times = weeklyTimes(d.reporting_context.timezone || meta.timezone);
  const time = (value: string) => <time dateTime={value}>{times.format(value)}</time>;
  const comparison = d.available ? weeklyDailyComparison(d, times.timeZone) : undefined;
  const chartMax = Math.max(1, ...(comparison?.days.flatMap(row => [row.planned, row.recorded]) ?? []));
  const configured = Object.values(d.daily_goals).flat();
  const dailyTargets = configured.filter(g => g.owner_kind === "global" && g.summed_recorded_work_seconds !== null);
  return <>
    <section className="weekly-report-scope" aria-label="Reporting scope">
      <p className="weekly-date-range">{d.week_start} – {d.week_end}</p>
      <details>
        <summary>How this week is measured</summary>
        <p>Epoch {d.context_revision} · {d.reporting_context.timezone || meta.timezone} · week start {meta.first_day_of_week}
          {" · measured "}{time(d.measurement_at)}</p>
        <p className="weekly-notice">Summed recorded work counts each saved explicit interval in full, including same-task overlaps.
          Live/paused buffers, plans and uncertain legacy evidence do not advance goals. Existing unions and estimates remain separate.</p>
      </details>
      {[...new Set([...d.warnings, ...meta.warnings])].map(warning => <p key={warning}>{warning}</p>)}
      {!d.available && <p role="status">The frozen reporting context is unavailable for this period on this daemon.
        No fallback totals or goal credit are shown. Choose a supported epoch or explicitly start a current/future epoch in Goal / weekly reporting context.</p>}
    </section>
    {d.available && <>
      <dl className="panel weekly-evidence-panel weekly-metrics" aria-label="Weekly evidence totals">
        {([
          ["Summed recorded work", d.summed_recorded_work.total], ["Elapsed recorded time · union", d.elapsed_recorded_time.total],
          ["Taskless summed work", d.taskless_summed_recorded_work.total], ["Recorded task time · within-task union", d.recorded_task_time.total],
        ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{hours(value)}</dd></div>)}
      </dl>
      <p className="weekly-compact-note">Separate measures: overlaps mean these totals are not additive. Plans and live timers are not recorded work.</p>
      <section className="panel weekly-evidence-panel weekly-full-evidence" aria-labelledby="weekly-goals">
        <h3 id="weekly-goals">Personal goals · independent of estimates</h3>
        {!d.goals.length && !configured.length ? <p>No goals configured for this period. Set your own targets in Focus &amp; goals.</p> :
          <p>Daily targets appear beside each day below. Task / ancestor and different-cadence goal totals overlap;
            never add goal rows to obtain global work. Estimates keep their existing own-task accounting basis.</p>}
        <ul className="weekly-rows">{d.goals.map(g => {
          const estimate = g.task_id ? d.estimate_accounting[g.task_id] : undefined;
          return <li key={g.id}>{g.task_title || g.owner_kind} {g.cadence}: {goalProgress(g)}
            {` · ${g.cadence === "total" ? `current all-time evidence since ${g.start_date || "the beginning"}` :
              `${g.period_start} – ${g.period_end}`} · ${g.include_descendants ? "all nested subtasks" : "own work only"}`}
            {g.task_id && <> · <TaskDetails id={g.task_id} returnTo={returnTo} /></>}
            {estimate && <p>Existing own-task estimate: {hours(estimate.logged_hours)} logged / {hours(estimate.estimated_hours)} estimated
              {` (${estimate.progress_pct === null ? "unbounded" : `${estimate.progress_pct}%`})`}</p>}
          </li>;
        })}</ul>
      </section>
      <section className="panel weekly-evidence-panel" aria-labelledby="weekly-days">
        <h3 id="weekly-days">{focused ? "01 · What did you put in?" : "Your daily rhythm"}</h3>
        <p>Current scheduled time and summed recorded work, grouped by local start day. Intervals count in full, including overlap; plans never count as work.</p>
        {comparison && !comparison.available && <p role="status">Scheduled totals are unavailable because the plan list is incomplete.</p>}
        <ul className="weekly-rows weekly-comparison">{comparison?.days.map(({ day, planned, recorded }) => {
          const revision = destination("revision", { date: day });
          return <li key={day}><div className="weekly-comparison-header">
            <time dateTime={day}>{day}</time><a href={revision} target="_blank" rel="noopener">Day review</a>
          </div>
            {comparison.available && <div className="weekly-comparison-series"><span>Planned</span>
              <span aria-hidden="true" className="weekly-track"><span style={{ width: `${100 * planned / chartMax}%` }} /></span><strong>{hours(planned)}</strong></div>}
            <div className="weekly-comparison-series" data-kind="recorded"><span>Recorded</span>
              <span aria-hidden="true" className="weekly-track"><span style={{ width: `${100 * recorded / chartMax}%` }} /></span><strong>{hours(recorded)}</strong></div>
            {(d.daily_goals[day] ?? []).map(g => <p className="weekly-daily-goal" key={g.id}>{g.task_title || "Global"} daily goal: {goalProgress(g)}
              {` · ${g.include_descendants ? "all nested subtasks" : "own work only"}`}
              {g.task_id && <> · <TaskDetails id={g.task_id} returnTo={returnTo} /></>}</p>)}
          </li>;
        })}</ul>
        {dailyTargets.length > 0 && <p className="weekly-daily-goal">Global daily targets reached: {dailyTargets.filter(g => g.summed_recorded_work_seconds! >= g.target_seconds).length}
          {` / ${dailyTargets.length} configured enabled days. Unconfigured / disabled days omitted.`}</p>}
      </section>
      {!focused && <section className="panel weekly-full-report-entry" aria-label="Full weekly report">
        <p>Explore goals, task and estimate accounting, original / current plans, uncertain legacy evidence and record links.</p>
        <button type="button" onClick={onToggleView}>Open full report</button>
      </section>}
      <section className="panel weekly-evidence-panel weekly-full-evidence" aria-labelledby="weekly-tasks">
        <h3 id="weekly-tasks">{focused ? "02 · Where did your attention go?" : "Where your time went"}</h3>
        {!d.tasks.rows.length && <p>No task-associated recorded work starts in this selected week.</p>}
        <ul className="weekly-rows">{d.tasks.rows.map(row => {
          const id = row.keys[0];
          if (!id) return null; // The authoritative cohort includes only task-associated rows.
          const estimate = d.estimate_accounting[id];
          return <li key={id}><TaskDetails id={id} label={row.labels[0] || id} returnTo={returnTo} /> · {hours(row.value)} summed recorded work this week
            {estimate && <p>Existing estimate accounting (all-time, unchanged): {hours(estimate.logged_hours)} logged / {hours(estimate.estimated_hours)} estimated
              {` · ${estimate.progress_pct === null ? "unbounded" : `${estimate.progress_pct}%`}`}</p>}
          </li>;
        })}</ul>
        {d.tasks.meta.truncated && <p>Task display truncated; global totals computed independently.</p>}
      </section>
      <section className="panel weekly-evidence-panel weekly-full-evidence" aria-labelledby="weekly-plans">
        <h3 id="weekly-plans">{focused ? "03 · How did reality differ from the plan?" : "Plans are not work"}</h3>
        <p>{d.plan_cohort}</p>
        {!d.plans.length && <p>No original or current plans overlap this selected week.</p>}
        <ul className="weekly-rows">{d.plans.map(p => <li key={p.id}><strong>{p.task_title || p.task_id || "Plan"}</strong>
          <p><span className="weekly-time-kind">Original</span> {p.original_start && p.original_end ? <>{time(p.original_start)} – {time(p.original_end)}</> : "unarchived projection"}
            {` (${p.original_in_week ? "overlaps week" : "outside week / unarchived"})`}</p>
          <p><span className="weekly-time-kind">Current</span> {time(p.start_time)} – {time(p.end_time)} ({p.current_in_week ? "overlaps week" : "outside week"})</p>
        </li>)}</ul>
      </section>
      <section className="panel weekly-evidence-panel weekly-full-evidence" aria-labelledby="weekly-legacy">
        <h3 id="weekly-legacy">Uncertain legacy evidence · never goal credit</h3>
        {!d.uncertain_legacy.items.length && <p>No uncertain legacy rows start in this selected week.</p>}
        <ul className="weekly-rows">{d.uncertain_legacy.items.map(row => <li key={row.id}>
          {row.task_id ? "Assigned legacy" : "Taskless legacy"} · {row.id} · {time(row.start_time)} – {row.end_time ? time(row.end_time) : "unknown end"}
          {row.notes && <p className="notes">{row.notes}</p>}
        </li>)}</ul>
        {d.uncertain_legacy.truncated && <p>Legacy display truncated; refine in Calendar or Revision. These rows never enter recorded-work totals.</p>}
      </section>
      <section className="panel weekly-evidence-panel weekly-full-evidence" aria-labelledby="weekly-actions">
        <h3 id="weekly-actions">{focused ? "04 · Make sense of your week" : "Explore existing records"}</h3>
        <p>No new journal or automatic review submission. Notes and ratings remain in Revision and task details.</p>
        <div className="weekly-links">
          <a href={destination("revision", { date: d.week_start })} target="_blank" rel="noopener">Revision notes / ratings</a>
          <a href={destination("statistics", { date: d.week_start })} target="_blank" rel="noopener">Statistics</a>
          <a href={destination("calendar", { date: d.week_start })} target="_blank" rel="noopener">{hostedWorkspace ? "Calendar / Markdown export" : "Calendar"}</a>
          <a href={destination("agenda", { date: d.week_start })} target="_blank" rel="noopener">{hostedWorkspace ? "Agenda / corrections" : "Agenda / corrections / export"}</a>
        </div>
        <p className="muted">{hostedWorkspace
          ? "Calendar and Agenda open on the first day of the selected week. Use Calendar Markdown export for its existing UTC session-start range; it is not a weekly report export. Saved-work batch assignment is unavailable on hosted."
          : "Agenda opens on the first day of the selected week. Use its saved-history export to choose the exact dates and entries."}</p>
      </section>
    </>}
    {focused && <button type="button" onClick={onToggleView}>Return to weekly overview</button>}
  </>;
}
