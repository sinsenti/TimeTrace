import createClient from "openapi-fetch";
import type { components, paths } from "./api.generated";
import { hostedNativePlanning } from "./hosted-workspace";

export type SavedPlan = components["schemas"]["ScheduledSessionRead"];
export type Plan = SavedPlan | components["schemas"]["AgendaProjectedPlanRead"];
export type PlanDraft = components["schemas"]["ScheduledSessionCreate"];
export type PlanMetadataPatch = { notes?: string; task_id?: string | null };
export type PlanRemovalRequest = components["schemas"]["PlanRemovalRequest"];
export type PlanRemovalAction = PlanRemovalRequest["action"];
export const removalActions = ["remove_schedule", "delete_everything", "squeeze"] as const satisfies readonly PlanRemovalAction[];

type ManifestInterval = { id: string; start_time: string; end_time: string | null; notes?: string | null };
export type RemovalPreview = {
  google_effect?: { action: "preserve_google_copy" | "remove_linked_plans_copy"; calendar_name: string; enabled: boolean };
  consent_token: string;
  blocked: Record<PlanRemovalAction, string[]>;
  manifest: {
    plan: ManifestInterval & { end_time: string; original_start: string; original_end: string;
      revision?: number; projection_revision?: string };
    work: ManifestInterval[];
    google_publication?: unknown; google_occurrence?: unknown; google_work_publications?: unknown[];
    recurrence: unknown[]; lineage: unknown[]; ratings: unknown[]; drafts: unknown[]; unfinished_timers: unknown[];
  };
};

const client = createClient<paths>({
  baseUrl: window.location.origin,
  fetch: (request) => window.fetch(request),
});

export class PlanRequestError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string) {
    super(message);
  }
}

function unwrap<T>({ data, error, response }: { data?: T; error?: unknown; response: Response }): T {
  if (data !== undefined) return data;
  const failure = error as { detail?: unknown; code?: string } | undefined;
  throw new PlanRequestError(response.status, failure?.code,
    typeof failure?.detail === "string" ? failure.detail : `The daemon returned HTTP ${response.status}.`);
}

export function unconfirmed(error: unknown) {
  return !(error instanceof PlanRequestError) || error.status >= 500;
}

export function isSavedPlan(value: unknown): value is SavedPlan {
  const row = value as SavedPlan | null;
  return row?.kind === "scheduled_session" && row.is_virtual === false && typeof row.id === "string" && !!row.id &&
    Number.isInteger(row.revision) && row.revision > 0 && [row.start_time, row.end_time, row.original_start, row.original_end]
      .every(time => typeof time === "string" && Number.isFinite(Date.parse(time)));
}

export async function createPlan(draft: PlanDraft) {
  const saved = unwrap(await client.POST("/scheduled-sessions", { body: draft }));
  if (!isSavedPlan(saved)) throw Error("Unrecognized created plan response.");
  return saved;
}

function revision(plan: Plan) {
  return plan.is_virtual ? { expected_projection_revision: plan.projection_revision } : { expected_revision: plan.revision };
}

async function writePlan(plan: Plan, start: string, end: string, scope: "only_this" | "all_future", metadata?: PlanMetadataPatch) {
  const saved = unwrap(await client.PUT("/scheduled-sessions/{plan_id}", {
    body: { ...metadata, start_time: start, end_time: end, ...revision(plan) },
    params: { path: { plan_id: plan.id }, query: { scope } },
  }));
  if (!isSavedPlan(saved) || (!plan.is_virtual && saved.id !== plan.id)) throw Error("Unrecognized edited plan response.");
  return saved;
}

export function updatePlan(plan: Plan, start: string, end: string, scope: "only_this" | "all_future") {
  return writePlan(plan, start, end, scope);
}

export async function updatePlanMetadata(plan: SavedPlan, patch: PlanMetadataPatch) {
  const saved = await writePlan(plan, plan.start_time, plan.end_time, "only_this", patch);
  if (saved.start_time !== plan.start_time || saved.end_time !== plan.end_time ||
      saved.original_start !== plan.original_start || saved.original_end !== plan.original_end || saved.tags !== plan.tags ||
      saved.notes !== (patch.notes ?? plan.notes) || saved.task_id !== ("task_id" in patch ? patch.task_id : plan.task_id)) {
    throw Error("Schedule acknowledgement did not match the detail edit.");
  }
  return saved;
}

export async function readPlan(plan: Plan) {
  const row = plan.is_virtual
    ? unwrap(await client.GET("/agenda/occurrences/{occurrence_id}", {
      cache: "no-store", params: { path: { occurrence_id: plan.id } },
    }))
    : unwrap(await client.GET("/scheduled-sessions/{plan_id}", {
      cache: "no-store", params: { path: { plan_id: plan.id } },
    }));
  if (row.kind !== "scheduled_session" || "provider_backed" in row) throw Error("This occurrence is no longer a scheduled plan.");
  return row;
}

export async function extendPlan(plan: Plan, end: string, operation_id: string) {
  return unwrap(await client.POST("/scheduled-sessions/{plan_id}/extend", {
    body: { end_time: end, operation_id, ...revision(plan) },
    params: { path: { plan_id: plan.id } },
  }));
}

export async function previewRemoval(plan: Plan, signal: AbortSignal): Promise<RemovalPreview> {
  const preview = unwrap(await client.GET("/scheduled-sessions/{plan_id}/removal-preview", {
    params: { path: { plan_id: plan.id } }, signal, cache: "no-store",
  })) as RemovalPreview | null;
  const manifest = preview?.manifest;
  const timestamp = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));
  if (!preview || !manifest || manifest.plan?.id !== plan.id ||
      ![manifest.plan.start_time, manifest.plan.end_time, manifest.plan.original_start, manifest.plan.original_end].every(timestamp) ||
      typeof preview.consent_token !== "string" || !/^[a-f0-9]{64}$/.test(preview.consent_token) ||
      !removalActions.every(action => Array.isArray(preview.blocked?.[action]) && preview.blocked[action].every(x => typeof x === "string")) ||
      ![manifest.work, manifest.recurrence, manifest.lineage, manifest.ratings, manifest.drafts, manifest.unfinished_timers].every(Array.isArray) ||
      !manifest.work.every(row => row && typeof row.id === "string" && timestamp(row.start_time) &&
        (timestamp(row.end_time) || row.end_time === null) && (row.notes == null || typeof row.notes === "string"))) {
    throw Error("The daemon did not return a complete ownership preview. No action is allowed.");
  }
  return preview;
}

export async function removePlan(plan_id: string, body: PlanRemovalRequest): Promise<unknown> {
  return unwrap(await client.POST("/scheduled-sessions/{plan_id}/removal", {
    body, params: { path: { plan_id } },
  }));
}

export async function readPlanReceipt(operation_id: string): Promise<unknown> {
  return unwrap(await client.GET("/operations/{operation_id}", {
    params: { path: { operation_id } }, cache: "no-store",
  }));
}

export async function findPlanTasks(query: string, signal: AbortSignal): Promise<{
  suggestions: { id: string; title: string; parent_title: string | null }[];
}> {
  if (hostedNativePlanning) {
    const tasks = unwrap(await client.GET("/api/tasks", {
      signal, cache: "no-store", params: { query: { status: "all" } },
    }));
    const titles = new Map(tasks.map(task => [task.id, task.title]));
    return { suggestions: tasks.filter(task => !task.is_recurring && !task.recurrence_rrule && !task.recurrence_rule &&
      task.title.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(task => ({
        id: task.id, title: task.title, parent_title: task.parent_id ? titles.get(task.parent_id) ?? null : null,
      })) };
  }
  return unwrap(await client.GET("/api/tasks/launcher", {
    signal,
    cache: "no-store",
    params: { query: { q: query, view: "priority", limit: 20, include_completed: true } },
  }));
}
