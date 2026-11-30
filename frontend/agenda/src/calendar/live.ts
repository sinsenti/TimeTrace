import { useMemo } from "react";
import { pageHref, previewRoutes } from "../preview-routes";
import { useTimerWorkspace, type ActiveTimer } from "../timer-workspace";

export type LivePlacement = { id: string; start: string; end: string; title: string; label: string; href: string };

// The Calendar timer controls and the geometry use the same authoritative snapshot.
export function useCalendarLive() {
  const { state } = useTimerWorkspace();
  const { timers, observed_at: observed, fresh } = state;
  const placements = useMemo(() => fresh ? livePlacements(timers, observed) : [], [timers, observed, fresh]);
  return { placements, unavailable: !fresh && state.message.includes("status unavailable") };
}

function livePlacements(timers: ActiveTimer[], observed: string | null): LivePlacement[] {
  // Show only unpublished fragments and stop the active span at the server's observed instant.
  return timers.flatMap(timer => {
    const fragments = (timer.segments ?? []).filter(segment => segment.id && !segment.recorded_work_id);
    const running = timer.running_start && timer.running_segment_id && observed
      ? [{ id: timer.running_segment_id, start_time: timer.running_start, end_time: observed, notes: timer.notes }] : [];
    return [...fragments, ...running].flatMap(segment => {
      if (!segment.start_time || !segment.end_time || !(Date.parse(segment.end_time) > Date.parse(segment.start_time))) return [];
      const task = timer.task_title || (timer.task_id ? "Unavailable task" : "Taskless work");
      return [{ id: `live:${timer.id}:${segment.id}`, start: segment.start_time, end: segment.end_time,
        title: segment.notes ? `${task} · ${segment.notes}` : task, label: `Live timer · ${timer.state} · Not saved work`,
        href: pageHref(previewRoutes.agenda.preview, { timer: timer.id }) }];
    });
  });
}
