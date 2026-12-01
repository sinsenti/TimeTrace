import { useState } from "react";
import { useRead } from "../use-read";
import { readStats, type Habit } from "./data";

const shareLabels = ["Completed", "Failed", "Skipped"];
const shareColors = ["#16835b", "#c74442", "#64748b"];
const percent = (complete: number, total: number) => total ? Math.round(100 * complete / total) : 0;
const dayFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const shortDay = (day: string) => dayFormat.format(new Date(`${day}T12:00:00`));

export function HabitsInspector({ habits, revision, visible, edit }: {
  habits: Habit[]; revision: number; visible: boolean; edit: (habit: Habit) => void;
}) {
  // Default to all habits until the first explicit selection. An explicit empty
  // selection remains empty when reads finish or the user switches views.
  const [picked, setPicked] = useState<Set<string>>();
  if (!visible) return null;
  const selected = habits.filter(habit => !picked || picked.has(habit.id));
  const totals = { count: 0, completed: 0, failed: 0, skipped: 0 };
  const dates = new Map<string, number>();
  const rows = selected.map(habit => {
    const row = { count: 0, completed: 0, failed: 0, skipped: 0 };
    for (const [date, log] of Object.entries(habit.logs)) {
      row.count++;
      const status = log.status;
      if (status === "completed" || status === "failed" || status === "skipped") row[status]++;
      dates.set(date, (dates.get(date) ?? 0) + Number(status === "completed"));
    }
    totals.count += row.count;
    totals.completed += row.completed;
    totals.failed += row.failed;
    totals.skipped += row.skipped;
    return { habit, ...row, rate: percent(row.completed, row.count) };
  });
  const daily = [...dates].sort(([left], [right]) => left.localeCompare(right)).slice(-30);
  const shares = [totals.completed, totals.failed, totals.skipped];
  const shareTotal = shares.reduce((sum, value) => sum + value, 0);
  const maximum = Math.max(1, ...daily.map(([, count]) => count));

  return <section aria-label="Charts and Inspector" className="habit-preview-inspector">
    <h2>Habit Inspector</h2>
    <div className="habit-preview-actions" role="group" aria-label="Choose habits to inspect">
      <button type="button" onClick={() => setPicked(undefined)}>Select All</button>
      <button type="button" onClick={() => setPicked(new Set())}>Deselect All</button>
      {habits.map(habit => <button type="button" key={habit.id} aria-pressed={!picked || picked.has(habit.id)} onClick={() => {
        const next = new Set(picked ?? habits.map(row => row.id));
        if (!next.delete(habit.id)) next.add(habit.id);
        setPicked(next);
      }}>{habit.name}</button>)}
    </div>
    {rows.length === 0 ? <p>{habits.length ? "No habits selected. Choose habits to inspect." : "No habits available."}</p> : <>
      <h3>Completeness Summary Report</h3>
      <p>Selected habits: {rows.length} · Completed days: {totals.completed} · Compliance score: {percent(totals.completed, totals.count)}%</p>
      <div className="habit-preview-grid">
        {rows.map(({ habit, count, completed, failed, skipped, rate }) => <article className="habit-preview-card habit-inspector-summary" key={habit.id} aria-label={`${habit.name} completeness`}>
          <header className="habit-preview-row"><h4>{habit.name}</h4><button type="button" onClick={() => edit(habit)}>Edit</button></header>
          <p className="habit-inspector-kind">{habit.habit_type === "numeric" ? `${habit.target_value} ${habit.unit}` : "Checkmark"}</p>
          <dl className="habit-inspector-stats"><div><dt>Total logs</dt><dd>{count}</dd></div><div><dt>Completed</dt><dd>{completed}</dd></div>
            <div><dt>Failed</dt><dd>{failed}</dd></div><div><dt>Skipped</dt><dd>{skipped}</dd></div>
            <div className="habit-inspector-compliance"><dt>Compliance</dt><dd>
              <span className="habit-inspector-rate">{rate}%</span><span className="habit-inspector-separator"> · </span>
              <span className="habit-inspector-assessment">{rate >= 70 ? "Optimal" : "Needs Focus"}</span>
            </dd></div></dl>
        </article>)}
      </div>
      <div className="habit-preview-grid">
        <section className="habit-preview-card">
          <h3>Overall Compliance Share</h3>
          {shareTotal > 0 && <div className="habit-preview-shares" aria-hidden="true">
            {shares.map((count, i) => <span key={i} style={{ flexGrow: count, background: shareColors[i] }} />)}
          </div>}
          <dl>{shares.map((count, i) => <div key={i}><dt>{shareLabels[i]}</dt><dd>{count}</dd></div>)}</dl>
        </section>
        <section className="habit-preview-card habit-daily-progress">
          <h3>Habits completed per day</h3>
          <p>Latest 30 dates with logs. Dates without logs aren’t shown.</p>
          {daily.length === 0 ? <p>No logged dates.</p> : <>
            <div className="habit-daily-chart" aria-hidden="true">
              <div className="habit-daily-scale"><span>{maximum}</span><span>0</span></div>
              <div className="habit-preview-bars">
                {daily.map(([day, count]) => <div key={day} title={`${day}: ${count}`}>
                  <span style={{ height: `${100 * count / maximum}%` }} />
                </div>)}
              </div>
              <div className="habit-daily-axis"><span>{shortDay(daily[0][0])}</span>
                {daily.length > 1 && <span>{shortDay(daily[daily.length - 1][0])}</span>}
              </div>
            </div>
            <details><summary>Daily counts</summary><dl>{daily.map(([day, count]) => <div key={day}><dt><time dateTime={day}>{day}</time></dt><dd>{count}</dd></div>)}</dl></details>
          </>}
        </section>
      </div>
      {selected.length === 1 && selected[0].habit_type === "numeric" && <GoalProgression key={`${selected[0].id}/${revision}`} habit={selected[0]} />}
    </>}
  </section>;
}

function GoalProgression({ habit }: { habit: Habit }) {
  const { read, retry } = useRead(readStats, habit.id);
  if (read.status === "loading") return <p role="status">Loading goal progression…</p>;
  if (read.status === "failed") return <p role="status">Could not load goal progression. <button type="button" onClick={retry}>Retry goal progression</button></p>;
  const goals = [...read.data.goal_history].sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  if (!goals.length) return null;
  const history = new Map(read.data.history.map(log => [log.date, log.value]));
  const days = [...new Set([...history.keys(), ...goals.map(goal => goal.effective_from)])].sort();
  let index = 0;
  // This is the current chart's step series, not status derivation. Existing
  // log outcomes come from the daemon and are never recalculated against it.
  const points = days.map(day => {
    while (goals[index + 1]?.effective_from <= day) index++;
    return { day, value: history.get(day), target: goals[index].target_value };
  });
  const low = points.reduce((min, point) => Math.min(min, point.target, point.value ?? point.target), Infinity);
  const high = points.reduce((max, point) => Math.max(max, point.target, point.value ?? point.target), -Infinity);
  const span = high - low || 1;
  const x = (i: number) => 8 + 284 * i / Math.max(1, days.length - 1);
  const y = (value: number) => 108 - 96 * (value - low) / span;
  const line = points.map(({ target }, i) => i === 0 ? `M${x(i)} ${y(target)}` : `H${x(i)} V${y(target)}`).join(" ");
  return <section className="habit-preview-card">
    <h3>Goal Progression</h3>
    <p>Logged {habit.unit && `(${habit.unit})`} · Target in effect</p>
    <svg viewBox="0 0 300 120" className="habit-preview-trend" aria-hidden="true">
      <path d={line} fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 3" />
      <polyline points={points.flatMap(({ value }, i) => value === undefined ? [] : [`${x(i)},${y(value)}`]).join(" ")}
        fill="none" stroke="var(--tt-action-bg, #16835b)" strokeWidth="2" />
      {points.map(({ day, target, value }, i) => <g key={day}>
        <title>{day}: Target {target}, logged {value ?? "—"}</title>
        <circle cx={x(i)} cy={y(target)} r="2" fill="currentColor" />
        {value !== undefined && <circle cx={x(i)} cy={y(value)} r="3" fill="var(--tt-action-bg, #16835b)" />}
      </g>)}
    </svg>
    <details><summary>Goal and log values</summary><dl>{points.map(({ day, target, value }) => <div key={day}>
      <dt>{day}</dt><dd>Target {target} · Logged {value ?? "—"}</dd>
    </div>)}</dl></details>
  </section>;
}
