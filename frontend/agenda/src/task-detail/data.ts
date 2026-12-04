import type { components } from "../api.generated";
import { client } from "../reads";
import { hostedTaskManagement } from "../hosted-workspace";
import { createTask, obtainTask, readBoard, type Board, type TaskPatch, type WorkspaceRevision } from "../tasks/api";

export type Task = Omit<components["schemas"]["TaskWithPolicyResponse"], "completion_policy" | "created_at"> & WorkspaceRevision;
export type TaskUpdate = TaskPatch;
export type Definition = components["schemas"]["RatingDefinition"] & { id: string };
export type Status = components["schemas"]["TaskStatus"];
export type { Policy } from "../tasks/api";
export type Rating = components["schemas"]["RatingEntry"];
export type Review = components["schemas"]["TaskReviewCreate"];

// Existing daemon tree/stats reads have no declared OpenAPI response model. Name only
// their display fields here; accounting, eligibility and recurrence stay server-owned.
export type Node = Pick<Task, "id" | "title" | "status" | "category" | "tags"> & { estimated_minutes?: number | null; subtasks: Node[] };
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

export const readTask = obtainTask;

export async function readTaskStats(id: string, signal: AbortSignal) {
  const stats = result(await client.GET("/api/tasks/{task_id}/stats", { params: path(id), ...read(signal) })) as Stats;
  if (stats?.task?.id !== id || !Array.isArray(stats.sessions)) throw Error("Unexpected task stats response.");
  return stats;
}

type Detail = { stats: Stats; tree: Node; statuses: Status[]; board?: Board };

function taskTree(root: Omit<Node, "subtasks">, tasks: Board["tasks"]): Node {
  const children = new Map<string, Board["tasks"]>();
  for (const task of tasks) {
    if (!task.parent_id) continue;
    const group = children.get(task.parent_id) ?? [];
    group.push(task);
    children.set(task.parent_id, group);
  }
  const seen = new Set<string>();
  function branch(task: Omit<Node, "subtasks">): Node {
    seen.add(task.id);
    return { ...task, subtasks: (children.get(task.id) ?? []).filter(row => !seen.has(row.id)).map(branch) };
  }
  return branch(root);
}

export async function readDetail(id: string, signal: AbortSignal): Promise<Detail> {
  if (hostedTaskManagement) {
    // Stats/reviews are display reads, never the source of editable fields or hierarchy.
    const [stats, board, task] = await Promise.all([readTaskStats(id, signal), readBoard(signal), obtainTask(id, signal)]);
    if (!board.workspaceRevision || task.workspaceRevision !== board.workspaceRevision || !board.tasks.some(row => row.id === id)) {
      throw Error("Workspace changed while loading. Retry the task read.");
    }
    return { stats: { ...stats, task }, tree: taskTree(task, board.tasks), statuses: board.statuses, board };
  }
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

export async function addChild(parent: string, body: Parameters<typeof createTask>[0], revision?: string) {
  const task = await createTask({ ...body, parent_id: parent }, revision);
  if (task.parent_id !== parent) throw Error("Unrecognized subtask response.");
  return task;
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
