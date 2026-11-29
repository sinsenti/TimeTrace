import type { components } from "../api.generated";
import { client } from "../reads";

type TaskCreateSchema = components["schemas"]["TaskCreate"];
type TaskUpdateSchema = components["schemas"]["TaskUpdate"];
// The generator treats schema defaults as required. FastAPI supplies them on POST and
// intentionally distinguishes omitted fields from defaulted/null fields on PUT.
export type NewTask = Pick<TaskCreateSchema, "title"> & Partial<TaskCreateSchema>;
export type TaskPatch = Partial<TaskUpdateSchema>;
export type StatusFields = components["schemas"]["TaskStatusCreate"];
export type StatusPatch = components["schemas"]["TaskStatusUpdate"];
export type Policy = components["schemas"]["CompletionPolicyPrompt"];

class Rejected extends Error {
  constructor(readonly status: number, error: unknown) {
    const detail = (error as { detail?: unknown } | undefined)?.detail;
    super(typeof detail === "string" ? detail : `Request returned HTTP ${status}.`);
  }
}

async function checked<T>(request: Promise<{ response: Response; data?: T; error?: unknown }>) {
  const { response, data, error } = await request;
  if (!response.ok) throw new Rejected(response.status, error);
  return data as T;
}

export function uncertain(error: unknown) {
  return !(error instanceof Rejected) || error.status >= 500;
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
  return { statuses: statuses.map(identified), tasks };
}

function identified<T extends { id?: string }>(row: T): T & { id: string } {
  if (!row?.id) throw new Error("Response missing a saved identity");
  return { ...row, id: row.id };
}

const taskPath = (task_id: string) => ({ path: { task_id } });
const statusPath = (status_id: string) => ({ path: { status_id } });
export const createTask = (body: NewTask) => checked(client.POST("/api/tasks", { body: body as TaskCreateSchema })).then(identified);
export const updateTask = (id: string, body: TaskPatch) => checked(client.PUT("/api/tasks/{task_id}", {
  params: taskPath(id), body: body as TaskUpdateSchema,
})).then(identified);
export const obtainTask = (id: string, signal: AbortSignal) => checked(client.GET("/api/tasks/{task_id}", {
  params: taskPath(id), cache: "no-store", signal,
})).then(row => {
  if (row?.id !== id) throw new Error("Task read returned a different identity");
  return identified(row);
});
export const deleteTask = (id: string) => checked(client.DELETE("/api/tasks/{task_id}", { params: taskPath(id) }));
export const deleteCompleted = () => checked(client.DELETE("/api/tasks/completed"));
export const clearSchedule = (id: string, body: components["schemas"]["ClearScheduledSessionsRequest"]) =>
  checked(client.POST("/api/tasks/{task_id}/clear-scheduled-sessions", { params: taskPath(id), body }));
export const createStatus = (body: StatusFields) => checked(client.POST("/api/tasks/statuses", { body }));
export const updateStatus = (id: string, body: StatusPatch) => checked(client.PUT("/api/tasks/statuses/{status_id}", { params: statusPath(id), body }));
export const deleteStatus = (id: string) => checked(client.DELETE("/api/tasks/statuses/{status_id}", { params: statusPath(id) }));

export type Board = Awaited<ReturnType<typeof readBoard>>;
export type TaskFields = Awaited<ReturnType<typeof obtainTask>>;
