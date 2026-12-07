import { hostedNativePlanning } from "../hosted-workspace";
import type { components } from "../api.generated";
import { createPlan, PlanRequestError, type PlanDraft } from "../plan-api";
import { client } from "../reads";
import { readWorkspaceRevision } from "../tasks/api";

export type PlanningTask = components["schemas"]["TaskReadResponse"];
type TaskCreate = components["schemas"]["TaskCreate"];
export type NewTask = Partial<TaskCreate> & { title: string };
type Hold = { title: string; token: string };
const taskHoldKey = "timetrace_calendar_preview_task_create";

function requireData<T>({ data, response, error }: { data?: T; response: Response; error?: unknown }): T {
  if (response.ok && data !== undefined) return data;
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  throw new PlanRequestError(response.status, undefined,
    typeof detail === "string" ? detail : `The daemon returned HTTP ${response.status}.`);
}

export async function planningTasks(key: string, signal: AbortSignal) {
  const [status] = JSON.parse(key) as [string, number];
  const rows = requireData(await client.GET("/api/tasks", {
    signal, cache: "no-store", params: { query: { status, sort: "smart_gap_filler" } },
  }));
  if (!Array.isArray(rows)) throw Error("Missing task list.");
  return rows;
}

export async function planningStatuses(_: string, signal: AbortSignal) {
  const rows = requireData(await client.GET("/api/tasks/statuses", { signal, cache: "no-store" }));
  if (!Array.isArray(rows)) throw Error("Missing task statuses.");
  return rows.map(row => row.name);
}

export function readTaskHold(): Hold | null {
  const raw = sessionStorage.getItem(taskHoldKey);
  if (raw === null) return null;
  const hold = JSON.parse(raw);
  if (typeof hold?.title !== "string" || typeof hold?.token !== "string") throw Error("Unreadable task safety hold.");
  return hold;
}

export function clearTaskHold(hold: Hold) {
  if (readTaskHold()?.token !== hold.token) throw Error("The task safety hold changed.");
  sessionStorage.removeItem(taskHoldKey);
}

export async function createPlanningTask(body: NewTask) {
  if (readTaskHold()) throw Error("Check the unconfirmed task before creating another one.");
  const hold = { title: body.title, token: crypto.randomUUID() };
  sessionStorage.setItem(taskHoldKey, JSON.stringify(hold));
  let acknowledgement: Pick<PlanningTask, "id" | "title" | "category" | "tags">;
  try {
    const saved = requireData(await client.POST("/api/tasks", { body: body as TaskCreate }));
    if (typeof saved.id !== "string" || !saved.id || typeof saved.title !== "string") throw Error("Missing task acknowledgement.");
    acknowledgement = { id: saved.id, title: saved.title, category: saved.category, tags: saved.tags };
  } catch (failure) {
    if (failure instanceof PlanRequestError && [400, 404, 422].includes(failure.status)) clearTaskHold(hold);
    throw failure;
  }
  // Do not mislabel a server acknowledgement even if browser storage failed.
  try { clearTaskHold(hold); } catch { /* Review remains read-only. */ }
  return acknowledgement;
}

// This is the same session-storage safety hold and read-back UI used by PlanCreate;
// a task-to-slot write must not bypass it or create a parallel retry path.
type PlanAttempt = { raw: string };
declare const planCreateSafety: {
  read(): PlanAttempt | null;
  pending(): boolean;
  begin(draft: PlanDraft): PlanAttempt;
  settle(attempt: PlanAttempt): void;
  clear(attempt: PlanAttempt): void;
  acknowledges(saved: unknown, attempt: PlanAttempt): boolean;
  rejected(status: number): boolean;
};

export function planningPlanHeld() {
  try { return planCreateSafety.pending() || Boolean(planCreateSafety.read()); }
  catch { return true; }
}

export async function schedulePlanningTask(task: PlanningTask, interval: Pick<PlanDraft, "start_time" | "end_time">) {
  const plan = await saveSlotPlan({ ...interval, task_id: task.id, tags: task.tags || "", notes: "" });
  const outcome = await markScheduled(task).catch(() => "Task status update was not confirmed. The plan remains saved.");
  return { plan, outcome };
}

async function saveSlotPlan(draft: PlanDraft) {
  const attempt = planCreateSafety.begin(draft);
  let saved;
  try {
    try {
      saved = await createPlan(draft);
      if (!planCreateSafety.acknowledges(saved, attempt)) throw Error("Missing exact plan acknowledgement.");
    } finally { planCreateSafety.settle(attempt); }
  } catch (failure) {
    if (failure instanceof PlanRequestError && planCreateSafety.rejected(failure.status)) planCreateSafety.clear(attempt);
    throw failure;
  }
  try { planCreateSafety.clear(attempt); } catch { /* The acknowledged plan is still saved. */ }
  return saved;
}

// PostgreSQL revisions cover both task and status configuration. Local reads
// have no revision contract and remain best effort.
async function markScheduled(task: PlanningTask) {
  if (task.status.toLowerCase() === "ongoing") return "Ongoing status was kept.";
  const path = { task_id: task.id };
  let latest;
  let workspaceRevision: string | undefined;
  try {
    const statusRead = await client.GET("/api/tasks/statuses", { cache: "no-store" });
    const scheduled = requireData(statusRead).find(item => item.name === "Scheduled");
    if (scheduled?.is_completed) {
      return "Task status was not updated. Scheduled is configured as completed.";
    }
    const read = await client.GET("/api/tasks/{task_id}", { cache: "no-store", params: { path } });
    latest = requireData(read);
    if (hostedNativePlanning) {
      workspaceRevision = readWorkspaceRevision(read.response);
      const statusRevision = readWorkspaceRevision(statusRead.response);
      if (!workspaceRevision || !statusRevision) return "Task status was not updated. The workspace revision is unavailable.";
      if (workspaceRevision !== statusRevision) return "Task status was not updated. The workspace changed while checking Scheduled. The plan remains saved.";
      if (scheduled?.is_completed !== false) return "Task status was not updated. Scheduled is unavailable.";
    }
  } catch { return "Task status was not updated. Current task or status configuration could not be read."; }
  if (latest.id !== task.id || typeof latest.status !== "string") return "Task status was not updated. Task identity could not be verified.";
  if (latest.status.toLowerCase() === "ongoing") return "Ongoing status was kept.";
  if (latest.status.toLowerCase() === "scheduled") return "Task was already Scheduled.";
  if (latest.status !== task.status || (latest.status_id ?? null) !== (task.status_id ?? null)) {
    return "Task status changed meanwhile. It was not overwritten.";
  }
  try {
    // The generator marks the defaulted attachments field required, but this
    // PATCH-like PUT uses exclude_unset; send only status, never attachments.
    const body = { status: "Scheduled" } as components["schemas"]["TaskUpdate"];
    const saved = requireData(await client.PUT("/api/tasks/{task_id}", { params: { path }, body,
      headers: hostedNativePlanning ? { "if-match": workspaceRevision! } : undefined }));
    if (saved.id !== task.id || saved.status !== "Scheduled" || saved.completion_policy) throw Error("Unexpected status acknowledgement.");
    return "Task status updated to Scheduled.";
  } catch (failure) {
    return failure instanceof PlanRequestError && [400, 404, 409, 422].includes(failure.status)
      ? "Task status was not updated. The plan remains saved."
      : "Task status update was not confirmed. The plan remains saved; refresh the task list to check status. No retry was sent.";
  }
}
