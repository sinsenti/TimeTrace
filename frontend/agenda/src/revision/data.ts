import type { components } from "../api.generated";
import { client } from "../reads";

type Schema = components["schemas"];
export type Scale = Schema["RatingDefinition"] & { id: string };
export type ScaleFields = Schema["RatingDefinitionCreate"];
export type Rating = Schema["RatingEntry"] & { definition?: Scale | null };
export type RatingWrite = Schema["RatingEntryCreate"];
export type DayWrite = Schema["DayReviewCreate"];
export type TaskWrite = Schema["TaskReviewCreate"];
export type SessionWrite = Pick<Schema["SessionUpdate"], "tags" | "notes" | "review_skipped">;
export type Task = Pick<Schema["Task"], "id" | "title" | "description" | "status" | "requires_session_review" | "is_recurring"> & { id: string };
export type Session = Schema["LegacySessionRead"] & { task?: Task | null; is_virtual?: boolean };
export type Work = Schema["AgendaRecordedWorkRead"];
export type Target = "day" | "session" | "task";

// These existing JSON reads don't declare response models in OpenAPI. Keep the
// consumed projections here; do not reproduce any totals or review accounting.
export type DayHistory = {
  date_str: string; total_hours: number; session_count: number; has_review: boolean;
  review_skipped: boolean; rating: number | null; highlights: string | null;
};
export type Day = {
  date_str: string; total_hours: number; total_sessions: number; completed_tasks_count: number;
  sessions: Session[]; day_review: Schema["DayReview"] | null; custom_ratings: Rating[];
  tag_breakdown: { tag: string; total_hours: number }[];
  task_breakdown: { task_id: string | null; title: string; total_hours: number }[];
};
export type TaskStats = {
  task: Task; sessions: Session[]; logged_hours: number; scheduled_hours: number; estimated_hours: number;
  remaining_hours: number | null; unscheduled_hours: number | null; progress_pct: number | null;
  task_review: Schema["TaskReview"] | null; custom_ratings: Rating[];
};

function fail(response: Response, error: unknown): never {
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  throw new Error(typeof detail === "string" ? detail : `Request failed (${response.status}).`);
}

function checked<T>(result: { data?: unknown; response: Response; error?: unknown }): T {
  if (!result.response.ok) fail(result.response, result.error);
  return result.data as T;
}

const read = (signal?: AbortSignal) => ({ signal, cache: "no-store" as const });
export async function readDay(date_str: string, signal?: AbortSignal) {
  const day = checked<Day>(await client.GET("/revision/day-summary", { ...read(signal), params: { query: { date_str } } }));
  if (day.date_str !== date_str) throw new Error("Day response did not match the selected date.");
  return { value: day, scales: await readScales("day", signal).catch(() => null), ratings: day.custom_ratings };
}
export async function readHistory(_: string, signal: AbortSignal) {
  return checked<DayHistory[]>(await client.GET("/revision/day-history", read(signal)));
}
export async function readScales(target_type?: Target, signal?: AbortSignal) {
  return checked<Scale[]>(await client.GET("/rating-definitions", { ...read(signal), params: { query: { target_type } } }));
}
export async function readRatings(target_type: Target, target_id: string, signal?: AbortSignal) {
  return checked<Rating[]>(await client.GET("/rating-entries", { ...read(signal), params: { query: { target_type, target_id } } }));
}
export async function readTasks(_: string, signal: AbortSignal) {
  return checked<Task[]>(await client.GET("/api/tasks", { ...read(signal), params: { query: { status: "all" } } }));
}
export async function readSessions(key: string, signal: AbortSignal) {
  const rows = checked<Session[]>(await client.GET("/sessions", read(signal)));
  const [tasks, ratings] = await Promise.allSettled([readTasks(key, signal), readRatings("session", "all", signal)]);
  return { rows, tasks: tasks.status === "fulfilled" ? tasks.value : null, ratings: ratings.status === "fulfilled" ? ratings.value : null };
}
export async function readTask(task_id: string, signal?: AbortSignal) {
  const value = checked<TaskStats>(await client.GET("/api/tasks/{task_id}/stats", { ...read(signal), params: { path: { task_id } } }));
  if (value.task.id !== task_id) throw new Error("Task response did not match the selected task.");
  return { value, ratings: value.custom_ratings, scales: await readScales("task", signal).catch(() => null) };
}
export async function readWork(work_id: string, signal?: AbortSignal) {
  const result = await client.GET("/recorded-work/{work_id}", { ...read(signal), params: { path: { work_id } } });
  if (result.response.status === 404) return null;
  const work = checked<Work>(result);
  if (work.id !== work_id || work.kind !== "recorded_work") throw new Error("Work response did not match the selected interval.");
  return work;
}
export function ratingSource(work: Work | null) {
  const source = work?.correction_lineage?.rating_source_work_id;
  return typeof source === "string" && source ? source : null;
}
export async function readSession(session_id: string, signal?: AbortSignal) {
  const [session, recorded] = await Promise.all([
    client.GET("/sessions/{session_id}", { ...read(signal), params: { path: { session_id } } }), readWork(session_id, signal),
  ]);
  const row = checked<Session>(session);
  if (row.id !== session_id || row.is_virtual) throw new Error("The exact saved session is not available.");
  const target = ratingSource(recorded) ?? session_id;
  const plan_id = recorded?.scheduled_session_id;
  const [scales, ratings, original, plan] = await Promise.all([
    readScales("session", signal), readRatings("session", target, signal),
    target === session_id ? Promise.resolve(recorded) : readWork(target, signal),
    plan_id ? client.GET("/scheduled-sessions/{plan_id}", { ...read(signal), params: { path: { plan_id } } })
      .then(result => result.data?.id === plan_id ? result.data : null, () => null) : null,
  ]);
  return { value: { row, recorded, target, original, plan }, scales, ratings };
}

export const writes = {
  day: async (body: DayWrite) => checked<Schema["DayReview"]>(await client.POST("/revision/day-review", { body })),
  task: async (body: TaskWrite) => checked<Schema["TaskReview"]>(await client.POST("/api/task-reviews", { body })),
  session: async (session_id: string, body: SessionWrite) => checked<Session>(await client.PUT("/sessions/{session_id}", { params: { path: { session_id } }, body })),
  deleteSession: async (session_id: string) => checked<void>(await client.DELETE("/sessions/{session_id}", { params: { path: { session_id } } })),
  rating: async (body: RatingWrite) => checked<Rating>(await client.POST("/rating-entries", { body })),
  clearRatings: async (target_type: Target, target_id: string) => checked<void>(await client.DELETE("/rating-entries", { params: { query: { target_type, target_id } } })),
  scale: async (body: ScaleFields, def_id?: string) => checked<Scale>(def_id
    ? await client.PUT("/rating-definitions/{def_id}", { params: { path: { def_id } }, body })
    : await client.POST("/rating-definitions", { body })),
  deleteScale: async (def_id: string) => checked<void>(await client.DELETE("/rating-definitions/{def_id}", { params: { path: { def_id } } })),
};
