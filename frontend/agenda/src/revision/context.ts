import { localDay, parseLocalDay } from "../local-day";
import { hostedTaskWorkspace } from "../hosted-workspace";
import { pageHref, previewRoutes } from "../preview-routes";

export type Tab = "day" | "overview" | "sessions" | "tasks" | "ratings";
export type RevisionContext = { day: string; tab: Tab; session: string | null; task: string | null };

export function revisionContext(): RevisionContext {
  const query = new URLSearchParams(location.search);
  const value = location.hash.slice(1) || query.get("tab");
  const day = parseLocalDay(query.get("date"));
  return { day: day && day.slice(0, 4) !== "0000" ? day : localDay(),
    tab: value === "overview" || (value === "sessions" && !hostedTaskWorkspace) || value === "tasks" || value === "ratings" ? value as Tab : "day",
    session: hostedTaskWorkspace ? null : query.get("session") || null, task: query.get("task") || null };
}

export function revisionHref(day: string, tab: Tab, selection: Record<string, string> = {}, current = false) {
  return pageHref(current ? previewRoutes.revision.current : previewRoutes.revision.preview, { date: day, tab, ...selection });
}
