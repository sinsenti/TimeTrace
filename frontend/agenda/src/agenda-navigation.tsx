import { useEffect, useRef } from "react";
import { localDay, parseLocalDay } from "./local-day";
import { useTimerWorkspace } from "./timer-workspace";
import { PreviewNavigation } from "./preview-navigation";
import { pageHref, previewLinks, previewRoutes } from "./preview-routes";

export function agendaEntry(search: string) {
  const query = new URLSearchParams(search);
  return {
    day: parseLocalDay(query.get("date")) ?? localDay(),
    entry: query.get("entry") || null,
    timer: query.get("timer") || null,
  };
}

export function AgendaNavigation({ day, entry, requestedTimer }: { day: string; entry: string | null; requestedTimer: string | null }) {
  const { control, state } = useTimerWorkspace();
  const requested = useRef(requestedTimer);
  useEffect(() => {
    if (!state.fresh || !requested.current) return;
    const id = requested.current;
    requested.current = null;
    // A deep link only selects an exact unfinished timer, never starts or resumes one.
    control.select(id);
  }, [state.fresh, control]);
  const timer = state.selectedTimerId;
  const links = previewLinks("agenda", day);
  if (timer) links.push({ label: "Selected timer Focus settings",
    href: pageHref(previewRoutes.focus.preview, { tab: "focus", scope: "timer", timer, date: day, ...(entry ? { entry } : {}) }) });
  const fallback = pageHref(previewRoutes.agenda.current, { date: day, ...(entry ? { entry } : {}), ...(timer ? { timer } : {}) });
  return <PreviewNavigation page="agenda" fallback={fallback} links={links} />;
}
