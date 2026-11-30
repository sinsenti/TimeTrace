import type { Publication } from "../google/api";
import type { CalendarEntry } from "./data";

// Provider-backed entries and published TimeTrace plans must use the Google-aware
// workflow. While the publication list is loading, don't fall through to native edits.
export function needsGoogleEdit(row: CalendarEntry, planSync: boolean, publications?: Publication[]) {
  if ("provider_backed" in row) return true;
  if (row.kind !== "scheduled_session") return false;
  return (planSync && !publications) || Boolean(publications?.some(link =>
    !["detached", "removed", "deleted"].includes(link.state) &&
    (link.plan_id === row.id || (row.is_virtual && !!row.series_task_id && link.series_task_id === row.series_task_id))));
}
