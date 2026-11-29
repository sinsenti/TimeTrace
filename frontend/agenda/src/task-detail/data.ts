import type { components } from "../api.generated";
import { client } from "../reads";

export type Task = Omit<components["schemas"]["TaskWithPolicyResponse"], "completion_policy">;
export type TaskUpdate = Partial<components["schemas"]["TaskUpdate"]>;
export type Definition = components["schemas"]["RatingDefinition"] & { id: string };
export type Status = components["schemas"]["TaskStatus"];
export type Policy = components["schemas"]["CompletionPolicyPrompt"];
export type Rating = components["schemas"]["RatingEntry"];
export type Review = components["schemas"]["TaskReviewCreate"];

// Existing daemon tree/stats reads have no declared OpenAPI response model. Name only
// their display fields here; accounting, eligibility and recurrence stay server-owned.
export type Node = Pick<Task, "id" | "title" | "status" | "estimated_minutes" | "category" | "tags"> & { subtasks: Node[] };
export type HistoryEntry = {
  id: string; kind: string; start_time: string | null; end_time: string | null;
  tags: string; notes: string | null; duration_seconds: number | null;
};
export type Stats = {
  task: Task; logged_hours: number; scheduled_hours: number; progress_pct: number | null;
  remaining_hours: number | null; unscheduled_hours: number | null; is_unbounded: boolean;
  sessions: HistoryEntry[]; task_review: Review | null; custom_ratings: Rating[];
};

export class TaskRequestError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

function result<T>({ data, error, response }: { data?: T; error?: unknown; response: Response }): T {
  if (response.ok && data !== undefined) return data;
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  throw new TaskRequestError(response.status, typeof detail === "string" ? detail : `Request failed (${response.status}).`);
}
const path = (task_id: string) => ({ path: { task_id } });
const read = (signal: AbortSignal) => ({ signal, cache: "no-store" as const });

export async function readTask(id: string, signal: AbortSignal) {
  const task = result(await client.GET("/api/tasks/{task_id}", { params: path(id), ...read(signal) }));
  if (task.id !== id) throw Error("Unexpected task identity.");
  return task;
}

export async function readTaskStats(id: string, signal: AbortSignal) {
  const stats = result(await client.GET("/api/tasks/{task_id}/stats", { params: path(id), ...read(signal) })) as Stats;
  if (stats?.task?.id !== id || !Array.isArray(stats.sessions)) throw Error("Unexpected task stats response.");
  return stats;
}

export async function readDetail(id: string, signal: AbortSignal) {
  const options = { params: path(id), ...read(signal) };
  const [stats, treeResponse, statuses] = await Promise.all([
    readTaskStats(id, signal),
    client.GET("/api/tasks/{task_id}/tree", options),
    client.GET("/api/tasks/statuses", read(signal)),
  ]);
  const tree = result(treeResponse) as Node;
  if (tree?.id !== id || !Array.isArray(tree.subtasks)) {
    throw Error("Unexpected task detail response.");
  }
  return { stats, tree, statuses: result(statuses) };
}

export async function saveTask(id: string, body: TaskUpdate) {
  // Generated defaults mark attachments required, but FastAPI uses exclude_unset
  // for TaskUpdate. Send only explicitly edited fields to preserve saved metadata.
  const task = result(await client.PUT("/api/tasks/{task_id}", {
    params: path(id), body: body as components["schemas"]["TaskUpdate"],
  }));
  if (task.id !== id || (task.completion_policy && task.completion_policy.task_id !== id)) {
    throw Error("Unrecognized task update response.");
  }
  return task;
}

type Create = components["schemas"]["TaskCreate"];
export async function addChild(parent: string, body: Pick<Create, "title"> & Partial<Create>) {
  const task = result(await client.POST("/api/tasks", {
    body: { ...body, parent_id: parent } as Create, // Leave unspecified defaults to the daemon.
  }));
  if (!task.id || task.parent_id !== parent) throw Error("Unrecognized subtask response.");
  return { ...task, id: task.id };
}

export async function deleteTask(id: string) {
  const { response } = await client.DELETE("/api/tasks/{task_id}", { params: path(id) });
  if (response.status !== 204) throw new TaskRequestError(response.status, "Task deletion was not confirmed.");
}

export async function clearSchedules(id: string, session_ids: string[], include_subtasks: boolean) {
  const outcome = result(await client.POST("/api/tasks/{task_id}/clear-scheduled-sessions", {
    params: path(id), body: { session_ids, include_subtasks },
  }));
  if (!Array.isArray(outcome.deleted_session_ids) || outcome.deleted_count !== outcome.deleted_session_ids.length) {
    throw Error("Unrecognized clear response.");
  }
  return outcome.deleted_count;
}

export async function readRatingDefinitions(_: string, signal: AbortSignal) {
  const definitions = result(await client.GET("/rating-definitions", { ...read(signal), params: { query: { target_type: "task" } } }));
  return definitions.map((definition): Definition => {
    if (!definition.id) throw Error("Unrecognized rating definition.");
    return { ...definition, id: definition.id };
  });
}

export async function saveReview(body: Review) {
  const saved = result(await client.POST("/api/task-reviews", { body }));
  if (saved.task_id !== body.task_id) throw Error("Unrecognized review response.");
  return saved;
}

export async function saveRating(body: components["schemas"]["RatingEntryCreate"]) {
  const saved = result(await client.POST("/rating-entries", { body }));
  if (saved.target_id !== body.target_id || saved.rating_definition_id !== body.rating_definition_id) {
    throw Error("Unrecognized rating response.");
  }
  return saved;
}
