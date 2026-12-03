import { useEffect, useRef } from "react";
import { hostedWorkspace } from "../hosted-workspace";
import { readSessionRows, type SessionRow } from "../legacy-session-rows";
import { parseLocalDay } from "../local-day";
import { pageHref, previewRoutes } from "../preview-routes";
import { client } from "../reads";
import type { Day } from "../revision/data";
import { locationContext, taskDetailHref } from "../task-detail/context";
import { useRead } from "../use-read";
import type { Widget } from "./data";

export type ReportGroup = { keys: string[]; labels: string[] };
export const groupKey = ({ keys, labels }: ReportGroup) => JSON.stringify([keys, labels]);
const buckets = {
  accurate: "Accurate Tasks (+/-15%)", underestimated: "Underestimated Tasks (>115%)", overestimated: "Overestimated Tasks (<85%)",
};

// Only the saved structured chart families with an existing current action.
export function inspectionKind(widget: Widget) {
  if (widget.spec?.mode !== "structured") return;
  const { chart, group_by } = widget.spec.query;
  if (chart === "tile" || chart === "table") return;
  if (widget.seed_key === "daily_trend" && group_by?.[0] === "day") return "day";
  if (widget.seed_key === "tags_breakdown" && group_by?.[0] === "tag") return "tag";
  if (widget.seed_key === "estimation_breakdown" && group_by?.[0] === "estimation_bucket") return "estimation";
}

type Kind = NonNullable<ReturnType<typeof inspectionKind>>;
function usable(kind: Kind, row: ReportGroup) {
  return kind === "day" ? Boolean(parseLocalDay(row.keys[0] ?? null)) : kind === "tag" ? Boolean(row.labels[0])
    : Object.hasOwn(buckets, row.keys[0] ?? "");
}

export function inspectionHref(path: string, widget: Widget, row: ReportGroup, day?: string | null) {
  return pageHref(path, { ...(day ? { date: day } : {}), dashboard: widget.dashboard_id, widget: widget.id, inspect: groupKey(row) });
}

async function readInspection(key: string, signal: AbortSignal) {
  const [kind, value, timezone] = JSON.parse(key) as [Kind, string, string];
  if (hostedWorkspace) {
    const { data, response } = await client.POST("/analytics/inspection", { signal, cache: "no-store",
      body: { kind, value, timezone } });
    if (!response.ok || !data || data.kind !== kind || data.value !== value || data.timezone !== timezone)
      throw Error("Report evidence unavailable.");
    if (kind === "estimation") {
      if (!Array.isArray(data.tasks)) throw Error("Task evidence unavailable.");
      return { type: kind, tasks: data.tasks } as const;
    }
    if (!Array.isArray(data.sessions)) throw Error("Session evidence unavailable.");
    const sessions = data.sessions as (SessionRow & { task?: { title: string } | null })[];
    if (kind === "day") return { type: kind, sessions, hours: data.total_hours } as const;
    return { type: kind, sessions } as const;
  }
  if (kind === "day") {
    const { data, response } = await client.GET("/revision/day-summary", { signal, cache: "no-store",
      params: { query: { date_str: value } } });
    const day = data as Day | undefined;
    if (!response.ok || day?.date_str !== value || !Array.isArray(day.sessions)) throw Error("Day evidence unavailable.");
    return { type: kind, sessions: day.sessions as (SessionRow & { task?: { title: string } | null })[], hours: day.total_hours } as const;
  }
  if (kind === "tag") {
    // Current Statistics uses this exact compatibility match, not the chart's
    // attribution, range, or tag-token query. Make that difference visible.
    const sessions = (await readSessionRows(signal)).filter(row => (row.tags || "").includes(value));
    return { type: kind, sessions } as const;
  }
  const [sessions, tasks] = await Promise.all([readSessionRows(signal),
    client.GET("/api/tasks", { signal, cache: "no-store", params: { query: { status: "all" } } })]);
  if (!tasks.response.ok || !Array.isArray(tasks.data)) throw Error("Task evidence unavailable.");
  const seconds = new Map<string, number>();
  for (const row of sessions) if (row.task_id) seconds.set(row.task_id, (seconds.get(row.task_id) ?? 0) + (row.duration_seconds || 0));
  const rows = tasks.data.flatMap(task => {
    const actual = seconds.get(task.id) ?? 0;
    if (!actual) return [];
    const estimate = task.estimated_minutes || 15;
    const ratio = actual / (estimate * 60);
    const bucket = ratio >= .85 && ratio <= 1.15 ? "accurate" : ratio > 1.15 ? "underestimated" : "overestimated";
    return bucket === value ? [{ task, estimate, actual }] : [];
  });
  return { type: kind, tasks: rows } as const;
}

export function ReportInspection({ widget, rows, target, day, timezone }: {
  widget: Widget; rows?: ReportGroup[]; target: string; day: string | null; timezone: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const kind = inspectionKind(widget);
  const row = rows?.find(row => groupKey(row) === target);
  useEffect(() => { heading.current?.focus(); }, [target]);
  const close = pageHref(previewRoutes.statistics.preview, { ...(day ? { date: day } : {}), dashboard: widget.dashboard_id });
  return <section className="statistics-inspection" aria-labelledby="statistics-inspector">
    <h4 id="statistics-inspector" ref={heading} tabIndex={-1}>Report inspection</h4>
    <a href={`${close}#widget_${widget.id}`}>Close inspection</a>
    {kind && row && usable(kind, row) ? <>
      <InspectionEvidence kind={kind} value={kind === "tag" ? row.labels[0] : row.keys[0]} timezone={timezone} />
    </> : <p role="status">That report group is no longer available for inspection.</p>}
  </section>;
}

export function canInspectGroup(widget: Widget, row: ReportGroup) {
  const kind = inspectionKind(widget);
  return Boolean(kind && usable(kind, row));
}

function InspectionEvidence({ kind, value, timezone }: { kind: Kind; value: string; timezone: string }) {
  const { read, retry } = useRead(readInspection, JSON.stringify([kind, value, timezone]));
  const title = kind === "day" ? `Daily Inspection: ${value}` : kind === "tag" ? `Tag Inspection: ${value}` : buckets[value as keyof typeof buckets];
  return <>
    <h5>{title}</h5>
    <p className="statistics-note">{kind === "day" ? hostedWorkspace ? `Chart reporting day in ${timezone}; whole saved session durations selected by start, not performed-work-only.` : "Current Statistics’ local day summary; saved session durations, not performed-work-only."
      : kind === "tag" ? "Current Statistics’ all-time text match on stored session tags; chart range, attribution and additional chart filters are not applied to this evidence."
      : "Current Statistics’ all-time stored session duration versus each task estimate. Chart filters do not change this inspection cohort."}</p>
    {hostedWorkspace && <p className="statistics-note">Read-only evidence, limited to 2000 matching items. Oversized reads return no partial list. Times are shown in {timezone}.</p>}
    {read.status === "loading" && <p role="status">Reading inspection evidence…</p>}
    {read.status === "failed" && <p role="alert">Inspection evidence unavailable. <button type="button" onClick={retry}>Retry inspection</button></p>}
    {read.status === "ready" && (read.data.type === "estimation" ? <>
      <p>{read.data.tasks.length} matching tasks</p>
      <ul>{read.data.tasks.map(({ task, estimate, actual }) => <li key={task.id}>
        <a href={taskDetailHref(task.id, locationContext())}>{task.title}</a> · {task.status} · Est: {estimate}m / Stored: {(actual / 3600).toFixed(1)}h
      </li>)}</ul>
    </> : <>
      <p>{read.data.sessions.length} matching stored sessions{read.data.type === "day" && ` totaling ${read.data.hours} hours`}</p>
      {read.data.sessions.length === 0 && <p>No matching items found.</p>}
      <ul>{read.data.sessions.map((row: SessionRow & { task?: { title: string } | null }) => <li key={row.id}>
        <strong>{row.task?.title || row.notes || "Direct Session Log"}</strong> · {new Date(row.start_time).toLocaleString(undefined, hostedWorkspace ? { timeZone: timezone } : undefined)} · {Math.round((row.duration_seconds || 0) / 6) / 10} min
        {row.kind === "recorded_work" ? " · Recorded interval" : row.kind === "legacy_uncertain" ? " · Uncertain legacy" : " · Session type unavailable"}{row.task && row.notes && <p>{row.notes}</p>}
      </li>)}</ul>
    </>)}
  </>;
}
