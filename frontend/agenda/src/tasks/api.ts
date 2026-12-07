import type { components } from "../api.generated";
import { client } from "../reads";
import { hostedTaskManagement } from "../hosted-workspace";

export type WorkspaceRevision = { workspaceRevision?: string };
const precondition = (revision?: string) => hostedTaskManagement ? { "if-match": revision ?? "missing" } : undefined;

type TaskCreateSchema = components["schemas"]["TaskCreate"];
type TaskUpdateSchema = components["schemas"]["TaskUpdate"];
// The generator treats schema defaults as required. FastAPI supplies them on POST and
// intentionally distinguishes omitted fields from defaulted/null fields on PUT.
export type NewTask = Pick<TaskCreateSchema, "title"> & Partial<TaskCreateSchema>;
export type TaskPatch = Partial<TaskUpdateSchema>;
export type StatusFields = components["schemas"]["TaskStatusCreate"];
export type StatusPatch = components["schemas"]["TaskStatusUpdate"];
export type Policy = components["schemas"]["CompletionPolicyPrompt"] & WorkspaceRevision;

class Rejected extends Error {
  readonly code: unknown;
  constructor(readonly status: number, error: unknown) {
    const payload = error as { detail?: unknown; code?: unknown } | undefined;
    super(typeof payload?.detail === "string" ? payload.detail : `Request returned HTTP ${status}.`);
    this.code = payload?.code;
  }
}

export function readWorkspaceRevision(response: Response) {
  // Preview compression can prefix the app-owned SHA-256 revision with W/.
  // Accept only the complete server digest, returning the strong form required for If-Match.
  return /^(?:W\/)?("[a-f0-9]{64}")$/.exec(response.headers.get("ETag") ?? "")?.[1];
}

async function checked<T>(request: Promise<{ response: Response; data?: T; error?: unknown }>, expectedStatus?: number) {
  const { response, data, error } = await request;
  if (!response.ok) throw new Rejected(response.status, error);
  if (expectedStatus !== undefined && response.status !== expectedStatus) throw new Error("Unrecognized response status");
  const workspaceRevision = hostedTaskManagement ? readWorkspaceRevision(response) : undefined;
  if (hostedTaskManagement && !workspaceRevision) throw new Error("Response is missing a valid saved workspace revision");
  return (hostedTaskManagement ? Object.assign(data ?? {}, { workspaceRevision }) : data) as T & WorkspaceRevision;
}

export function uncertain(error: unknown) {
  return !(error instanceof Rejected) || error.status >= 500;
}

export function staleTaskRevision(error: unknown) {
  return error instanceof Rejected && error.status === 409 &&
    (error.code === "task_workspace_stale" || error.code === "task_status_stale");
}

export function writeError(error: unknown) {
  return uncertain(error) ? "The write was not confirmed. Check the current saved state before trying again."
    : (error as Error).message;
}

export async function readBoard(signal: AbortSignal) {
  const statuses = await checked(client.GET("/api/tasks/statuses", { signal, cache: "no-store" }));
  const tasks = await checked(client.GET("/api/tasks", {
    signal, cache: "no-store", params: { query: { status: "all", sort: "smart_gap_filler" } },
  }));
  if (!Array.isArray(statuses) || !Array.isArray(tasks)) throw new Error("Invalid task snapshot");
  if (hostedTaskManagement && (!tasks.workspaceRevision || statuses.workspaceRevision !== tasks.workspaceRevision)) {
    throw new Error("Workspace changed while loading. Retry the task read.");
  }
  return { statuses: statuses.map(row => ({ ...identified(row), workspaceRevision: statuses.workspaceRevision })),
    tasks: tasks.map(row => ({ ...row, workspaceRevision: tasks.workspaceRevision })), workspaceRevision: tasks.workspaceRevision };
}

function identified<T extends { id?: string }>(row: T): T & { id: string } {
  if (!row?.id) throw new Error("Response missing a saved identity");
  return { ...row, id: row.id };
}

const taskPath = (task_id: string) => ({ path: { task_id } });
const statusPath = (status_id: string) => ({ path: { status_id } });
export const createTask = (body: NewTask, revision?: string) => checked(client.POST("/api/tasks", {
  body: body as TaskCreateSchema, headers: precondition(revision),
})).then(identified);
export const updateTask = (id: string, body: TaskPatch, revision?: string) => checked(client.PUT("/api/tasks/{task_id}", {
  params: taskPath(id), body: body as TaskUpdateSchema, headers: precondition(revision),
})).then(row => {
  if (row?.id !== id || (row.completion_policy && row.completion_policy.task_id !== id)) {
    throw new Error("Task update returned a different identity");
  }
  return { ...identified(row), completion_policy: row.completion_policy ? {
    ...row.completion_policy, workspaceRevision: row.workspaceRevision,
  } : null };
});
export const obtainTask = (id: string, signal: AbortSignal) => checked(client.GET("/api/tasks/{task_id}", {
  params: taskPath(id), cache: "no-store", signal,
})).then(row => {
  if (row?.id !== id) throw new Error("Task read returned a different identity");
  return identified(row);
});
export async function readDeletionTarget(id: string, signal: AbortSignal) {
  try { return await obtainTask(id, signal); }
  catch (error) {
    if (error instanceof Rejected && error.status === 404) return null;
    throw error;
  }
}
export async function deleteTask(id: string, revision?: string) {
  await checked(client.DELETE("/api/tasks/{task_id}", { params: taskPath(id), headers: precondition(revision) }), 204);
}
export const deleteCompleted = () => checked(client.DELETE("/api/tasks/completed"));
export const clearSchedule = (id: string, body: components["schemas"]["ClearScheduledSessionsRequest"], revision?: string) =>
  checked(client.POST("/api/tasks/{task_id}/clear-scheduled-sessions", { params: taskPath(id), body, headers: precondition(revision) })).then(outcome => {
    if (!Array.isArray(outcome?.deleted_session_ids) || outcome.deleted_count !== outcome.deleted_session_ids.length) {
      throw new Error("Unrecognized clear response");
    }
    return outcome;
  });
export const createStatus = (body: StatusFields, revision?: string) => checked(client.POST("/api/tasks/statuses", { body, headers: precondition(revision) }));
export const updateStatus = (id: string, body: StatusPatch, revision?: string) => checked(client.PUT("/api/tasks/statuses/{status_id}", { params: statusPath(id), body, headers: precondition(revision) }));
export const deleteStatus = (id: string, revision?: string) => checked(client.DELETE("/api/tasks/statuses/{status_id}", { params: statusPath(id), headers: precondition(revision) }));

export type Board = Awaited<ReturnType<typeof readBoard>>;
export type TaskFields = Awaited<ReturnType<typeof obtainTask>>;
