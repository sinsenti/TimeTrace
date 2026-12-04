import type { components } from "../api.generated";
import { hostedNativePlanning } from "../hosted-workspace";
import { PlanRequestError, readPlan, unconfirmed, updatePlan, type Plan } from "../plan-api";
import { client } from "../reads";
import type { CalendarEntry } from "./data";

export type LegacyEntry = Extract<CalendarEntry, { kind: "legacy_uncertain" }>;
export type EditableEntry = Plan | LegacyEntry;
export type EditScope = "only_this" | "all_future";
export type DeleteScope = "only_this" | "following" | "all";

export function requiresCalendarWriteReview(error: unknown) {
  return unconfirmed(error) || (error instanceof PlanRequestError && [404, 409].includes(error.status));
}

export function classifyResizeFailure(error: unknown) {
  return { review: requiresCalendarWriteReview(error),
    message: unconfirmed(error) ? "Resize not confirmed." : (error as Error).message };
}

function refusal(response: Response, error: unknown) {
  const { detail, code } = (error ?? {}) as { detail?: unknown; code?: string };
  return new PlanRequestError(response.status, code,
    typeof detail === "string" ? detail : `The daemon returned HTTP ${response.status}.`);
}

// The range, point read and all writes must agree on the exact anchor, including
// after a projection becomes a UUID or its interval moves outside the range.
export function occurrenceIdentity(row: EditableEntry) {
  if (row.is_virtual) return row.id;
  if (!row.series_task_id || !row.occurrence_start || /\.\d*[1-9]\d*(?:Z|[+-]\d\d:\d\d)$/.test(row.occurrence_start)) return null;
  const stamp = new Date(row.occurrence_start);
  return Number.isFinite(+stamp)
    ? `virt:${row.series_task_id}:${stamp.toISOString().replace(/[-:]/g, "").replace(".000Z", "Z")}` : null;
}

export function entryIdentity(row: EditableEntry) {
  return occurrenceIdentity(row) ?? row.id;
}

export async function legacyRecurring(task: string, signal: AbortSignal) {
  if (!task) return false;
  const { data, error, response } = await client.GET("/api/tasks/{task_id}", {
    cache: "no-store", signal, params: { path: { task_id: task } },
  });
  if (!response.ok) throw refusal(response, error);
  if (data?.id !== task || typeof data.is_recurring !== "boolean") throw Error("Could not verify task recurrence.");
  return data.is_recurring;
}

// Shared with PlanCreate's exact POST acknowledgement and recovery.
declare function samePlanInstant(a: string, b: string): boolean;

export async function updateSchedule(row: Plan, from: string, to: string, scope: EditScope) {
  const saved = await updatePlan(row, from, to, scope);
  // The local daemon lets Google-origin originals follow the current schedule, even after detachment.
  const unexpectedOriginal = hostedNativePlanning &&
    (!samePlanInstant(saved.original_start, row.original_start) || !samePlanInstant(saved.original_end, row.original_end));
  const sameAnchor = saved.occurrence_start == null || row.occurrence_start == null
    ? saved.occurrence_start === row.occurrence_start : samePlanInstant(saved.occurrence_start, row.occurrence_start);
  if ((row.is_virtual && occurrenceIdentity(saved) !== row.id) ||
      (!row.is_virtual && saved.revision !== row.revision + 1) ||
      saved.series_task_id !== row.series_task_id || !sameAnchor || unexpectedOriginal ||
      !samePlanInstant(saved.start_time, from) || !samePlanInstant(saved.end_time, to)) {
    throw Error("Schedule acknowledgement did not match the exact edit.");
  }
  return saved;
}

export async function updateLegacy(row: LegacyEntry, body: components["schemas"]["SessionUpdate"], scope: EditScope) {
  const { data, error, response } = await client.PUT("/sessions/{session_id}", {
    body, params: { path: { session_id: row.id }, query: { scope } },
  });
  if (!response.ok) throw refusal(response, error);
  if (!data || data.id !== row.id || !Number.isFinite(Date.parse(data.start_time))) {
    throw Error("Unrecognized legacy edit response.");
  }
  return data;
}

export async function deleteLegacy(session_id: string, scope: DeleteScope) {
  const { response, error } = await client.DELETE("/sessions/{session_id}", {
    params: { path: { session_id }, query: { scope } },
  });
  if (!response.ok) throw refusal(response, error);
  if (response.status !== 204) throw Error("Unrecognized legacy deletion response.");
}

type Latest = Pick<EditableEntry, "id" | "start_time" | "end_time">;
export async function readLatest(row: EditableEntry): Promise<Latest | null> {
  const anchor = occurrenceIdentity(row);
  try {
    if (anchor) {
      const { data, error, response } = await client.GET("/agenda/occurrences/{occurrence_id}", {
        cache: "no-store", params: { path: { occurrence_id: anchor } },
      });
      if (!response.ok) throw refusal(response, error);
      if (!data || entryIdentity(data) !== anchor) throw Error("Occurrence identity mismatch.");
      return data;
    }
    if (row.kind === "scheduled_session") {
      const latest = await readPlan(row);
      if (latest.id !== row.id) throw Error("Schedule identity mismatch.");
      return latest;
    }
    // Legacy exact GET predates the typed range and is only an existence and
    // interval check for the UUID we had already read as legacy history.
    const { data, response, error } = await client.GET("/sessions/{session_id}", {
      cache: "no-store", params: { path: { session_id: row.id } },
    });
    if (!response.ok) throw refusal(response, error);
    const result = data as Latest | undefined;
    if (result?.id !== row.id || !Number.isFinite(Date.parse(result.start_time)) ||
      (result.end_time !== null && !Number.isFinite(Date.parse(result.end_time)))) throw Error("Entry identity mismatch.");
    return result;
  } catch (failure) {
    if (failure instanceof PlanRequestError && failure.status === 404) return null;
    throw failure;
  }
}
