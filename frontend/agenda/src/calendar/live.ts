import { useEffect, useState } from "react";
import type { components } from "../api.generated";
import { client } from "../reads";
import { legacyUiEnabled, pageHref, previewRoutes } from "../preview-routes";

export type LivePlacement = { id: string; start: string; end: string; title: string; label: string; href: string };

// This surface is only an observer. Agenda remains the owner of timer actions.
export function useCalendarLive() {
  const [placements, setPlacements] = useState<LivePlacement[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    let next: number;
    async function observe() {
      try {
        const { data } = await client.GET("/timers", { signal: abort.signal, cache: "no-store" });
        if (abort.signal.aborted) return;
        if (!data) throw Error("Timer status unavailable.");
        setPlacements(livePlacements(data));
        setUnavailable(false);
      } catch {
        if (abort.signal.aborted) return;
        setPlacements([]);
        setUnavailable(true);
      }
      next = window.setTimeout(observe, 5_000);
    }
    void observe();
    return () => { abort.abort(); clearTimeout(next); };
  }, []);
  return { placements, unavailable };
}

function livePlacements(status: components["schemas"]["ActiveTimerListRead"]): LivePlacement[] {
  // Like the current Calendar, show only unpublished fragments and stop the
  // active span at the server's observed instant; never bridge pause/idle gaps.
  return status.timers.flatMap(timer => {
    const segments = Array.isArray(timer.segments) ? timer.segments as {
      id: string; start_time: string; end_time: string; recorded_work_id?: string | null; notes?: string | null;
    }[] : [];
    const fragments = segments.filter(segment => segment.id && !segment.recorded_work_id);
    const running = typeof timer.running_start === "string" && typeof timer.running_segment_id === "string" && status.observed_at
      ? [{ id: timer.running_segment_id, start_time: timer.running_start, end_time: status.observed_at, notes: timer.notes }] : [];
    return [...fragments, ...running].flatMap(segment => {
      if (!segment.start_time || !segment.end_time || !(Date.parse(segment.end_time) > Date.parse(segment.start_time))) return [];
      const task = timer.task_title || (timer.task_id ? "Unavailable task" : "Taskless work");
      return [{ id: `live:${timer.id}:${segment.id}`, start: segment.start_time, end: segment.end_time,
        title: segment.notes ? `${task} · ${segment.notes}` : task, label: `Live timer · ${timer.state} · Not saved work`,
        href: pageHref(legacyUiEnabled() ? previewRoutes.agenda.current : previewRoutes.agenda.preview, { timer: timer.id }) }];
    });
  });
}
