import type { components, paths } from "../api.generated";
import { client } from "../reads";

export type WeeklyQuery = paths["/weekly-review"]["get"]["parameters"]["query"];
type Schema = components["schemas"];
type Evidence = Schema["AnalyticsQueryResponse"];
type Epoch = { revision: number; timezone: string; first_day_of_week: number };
type Goal = {
  id: string; owner_kind: "global" | "task"; task_id: string | null; task_title: string | null;
  cadence: "day" | "week" | "total"; include_descendants: boolean; period_start: string | null;
  period_end: string | null; start_date: string | null; summed_recorded_work_seconds: number | null;
  target_seconds: number; percentage_display: string | null; direction?: "at_least" | "at_most"; cap_display?: string;
};
type Estimate = { logged_hours: number; estimated_hours: number; progress_pct: number | null };

// The existing endpoint composes this envelope from GoalService and typed analytics/session reads.
// OpenAPI exposes the request but does not describe the envelope; keep the view's projection local.
export type WeeklyEvidence = {
  week_start: string; week_end: string; context_revision: number; measurement_at: string;
  available: boolean; warnings: string[]; reporting_context: Epoch & { epochs?: Epoch[] };
  summed_recorded_work: Evidence; elapsed_recorded_time: Evidence; taskless_summed_recorded_work: Evidence;
  recorded_task_time: Evidence; daily: Evidence; tasks: Evidence;
  goals: Goal[]; daily_goals: Record<string, Goal[]>; estimate_accounting: Record<string, Estimate | undefined>;
  plans: (Pick<Schema["ScheduledSessionRead"], "id" | "task_id" | "original_start" | "original_end" | "start_time" | "end_time"> & {
    task_title?: string | null; original_in_week: boolean; current_in_week: boolean;
  })[];
  plan_cohort: string;
  uncertain_legacy: { items: Schema["AgendaLegacyRead"][]; truncated: boolean };
};

export async function readWeek(key: string, signal: AbortSignal): Promise<WeeklyEvidence> {
  const query = JSON.parse(key) as WeeklyQuery;
  const { data, response } = await client.GET("/weekly-review", { signal, cache: "no-store", params: { query } });
  if (!response.ok || !data) throw new Error("Weekly evidence unavailable");
  return data as WeeklyEvidence;
}
