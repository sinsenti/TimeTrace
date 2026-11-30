import type { RemovalPreview } from "../plan-api";

export function canAutoRemoveDroppedPlan(plan: { is_virtual: boolean; revision?: number; series_task_id?: string | null }, preview: RemovalPreview) {
  const { manifest } = preview;
  return !plan.is_virtual && !plan.series_task_id && typeof plan.revision === "number" && manifest.plan.revision === plan.revision &&
    !preview.google_effect && !manifest.google_publication && !manifest.google_occurrence &&
    !manifest.google_work_publications?.length && !preview.blocked.remove_schedule.length &&
    [manifest.work, manifest.recurrence, manifest.lineage, manifest.ratings, manifest.drafts, manifest.unfinished_timers]
      .every(rows => rows.length === 0);
}
