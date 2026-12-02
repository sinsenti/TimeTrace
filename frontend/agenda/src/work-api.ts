import createClient from "openapi-fetch";
import type { components, paths } from "./api.generated.ts";
import { hostedNativePlanning } from "./hosted-workspace.ts";

export type WorkRow = components["schemas"]["AgendaRecordedWorkRead"];
export type RecordingPreview = components["schemas"]["RecordedWorkPreview"];
export type PlanRow = components["schemas"]["ScheduledSessionRead" | "AgendaProjectedPlanRead"];
export type RecordingDraft = Omit<components["schemas"]["RecordedWorkCreate"],
  "operation_id" | "consent_token" | "acknowledge_existing_work">;
export type ApprovedRecording = RecordingDraft & {
  operation_id: string; consent_token: string; acknowledge_existing_work: boolean;
};

type Journal = { payload: RecordingDraft & { operation_id?: string; publication_destination_id?: string } };
type WorkStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
// Same per-tab journal as the current Agenda and Calendar, including recovery after navigation.
const recordingKey = "timetrace_manual_work_attempt";

export class WorkHttpError extends Error {
  status: number;
  code: string | undefined;
  constructor(response: Response, error: unknown) {
    const body = object(error);
    super(typeof body?.detail === "string" ? body.detail : `Request refused (HTTP ${response.status}).`);
    this.status = response.status;
    this.code = typeof body?.code === "string" ? body.code : undefined;
  }
}

function object(value: unknown) {
  return value && typeof value === "object" ? value as Record<string, unknown> : null;
}

function isWork(value: unknown): value is WorkRow {
  const row = object(value);
  return row?.kind === "recorded_work" && typeof row.id === "string" && Number.isInteger(row.revision);
}

export function createWorkApi(baseUrl: string, fetcher: typeof fetch, storage: () => WorkStorage) {
  const client = createClient<paths>({ baseUrl, fetch: fetcher });
  let recordingPending = false;
  function recordingAttempt(): Journal | null {
    const raw = storage().getItem(recordingKey);
    if (raw === null) return null;
    const value = JSON.parse(raw) as Journal;
    if (!value?.payload || typeof value.payload.start_time !== "string" || typeof value.payload.end_time !== "string") {
      throw new Error("Recording safety journal is unreadable. No recording sent.");
    }
    return value;
  }
  function clearIfOwned(raw: string) {
    try {
      if (storage().getItem(recordingKey) === raw) storage().removeItem(recordingKey);
    } catch { /* ACK is not undone by a local storage failure. The journal may still block. */ }
  }
  return {
    recordingAttempt,
    async findTasks(query: string, signal: AbortSignal) {
      if (!query) return null;
      if (hostedNativePlanning) {
        const { data, error, response } = await client.GET("/api/tasks", {
          signal, cache: "no-store", params: { query: { status: "all" } },
        });
        if (!response.ok) throw new WorkHttpError(response, error);
        if (!data) throw new Error("Task registry unavailable.");
        const titles = new Map(data.map(task => [task.id, task.title]));
        return { suggestions: data.filter(task => task.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
          .slice(0, 20).map(task => ({ id: task.id, title: task.title,
            parent_title: task.parent_id ? titles.get(task.parent_id) ?? null : null })) };
      }
      const { data, error, response } = await client.GET("/api/tasks/launcher", {
        signal, cache: "no-store", params: { query: { q: query, limit: 20, include_completed: true, view: "priority",
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } },
      });
      if (!response.ok) throw new WorkHttpError(response, error);
      if (!data) throw new Error("Task search failed.");
      return data;
    },
    async previewRecording(body: RecordingDraft) {
      const { data, error, response } = await client.POST("/recorded-work/preview", { body: { ...body, acknowledge_existing_work: false } });
      if (!response.ok) throw new WorkHttpError(response, error);
      if (!data?.consent_token || !Array.isArray(data.existing_work)) throw new Error("Invalid recording preview.");
      return data;
    },
    async readPlan(planId: string) {
      const { data, error, response } = await client.GET("/scheduled-sessions/{plan_id}", {
        params: { path: { plan_id: planId } }, cache: "no-store",
      });
      if (!response.ok) throw new WorkHttpError(response, error);
      if (!data || data.id !== planId || "provider_backed" in data) throw new Error("Plan identity changed or must be captured first.");
      return data;
    },
    async readWork(id: string, signal?: AbortSignal) {
      const { data, error, response } = await client.GET("/recorded-work/{work_id}", {
        params: { path: { work_id: id } }, cache: "no-store", signal,
      });
      if (!response.ok) throw new WorkHttpError(response, error);
      if (!isWork(data) || data.id !== id || data.revision < 1 ||
          typeof data.start_time !== "string" || typeof data.end_time !== "string" ||
          !Number.isFinite(Date.parse(data.start_time)) || !Number.isFinite(Date.parse(data.end_time)) ||
          Date.parse(data.end_time) <= Date.parse(data.start_time) ||
          !["manual", "timer"].includes(data.provenance) ||
          !(data.task_id === null || typeof data.task_id === "string") ||
          !(data.scheduled_session_id === null || typeof data.scheduled_session_id === "string") ||
          typeof data.notes !== "string") throw new Error("Invalid recorded work response.");
      return data;
    },
    async previewAssociation(id: string, body: components["schemas"]["WorkAssociationRequest"]) {
      const { data, error, response } = await client.POST("/recorded-work/{work_id}/association-preview", {
        params: { path: { work_id: id } }, body,
      });
      if (!response.ok) throw new WorkHttpError(response, error);
      if (!data || data.resource !== `/recorded-work/${id}`) throw new Error("Invalid association review.");
      return data;
    },
    async saveNote(id: string, revision: number, notes: string) {
      const { data, error, response } = await client.PATCH("/recorded-work/{work_id}/note", {
        params: { path: { work_id: id } }, body: { expected_revision: revision, notes },
      });
      if (!response.ok) throw new WorkHttpError(response, error);
      if (!isWork(data) || data.id !== id) throw new Error("Missing note acknowledgement.");
      return data;
    },
    async remove(id: string, revision: number) {
      const { error, response } = await client.DELETE("/recorded-work/{work_id}", {
        params: { path: { work_id: id }, query: { expected_revision: revision } },
      });
      if (!response.ok) throw new WorkHttpError(response, error);
      if (response.status !== 204) throw new Error("Missing deletion acknowledgement.");
    },
    async record(body: ApprovedRecording, publication?: { destinationId: string; title?: string }) {
      if (recordingPending || recordingAttempt()) throw new Error("A previous recording is still pending or unconfirmed.");
      const payload = publication ? { ...body, publication_destination_id: publication.destinationId,
        publication_consent: true as const, publication_title: publication.title } : body;
      const raw = JSON.stringify({ payload });
      storage().setItem(recordingKey, raw);
      recordingPending = true;
      try {
        const { data, error, response } = publication && "publication_destination_id" in payload
          ? await client.POST("/google-calendar/record-and-publish", { body: payload })
          : await client.POST("/recorded-work", { body });
        if (!response.ok) {
          const refusal = new WorkHttpError(response, error);
          if ([400, 404, 409, 422].includes(refusal.status) &&
              !["operation_payload_mismatch", "reconciliation_required"].includes(refusal.code ?? "")) clearIfOwned(raw);
          throw refusal;
        }
        const envelope = publication ? object(data) : null;
        const row = publication ? envelope?.work : data;
        if (!isWork(row)) throw new Error("Missing recorded work acknowledgement.");
        clearIfOwned(raw);
        return { ...row, ...(publication ? { publicationMessage: envelope?.publication ? "Google upload queued." : "No Google upload was queued." } : {}) };
      } finally { recordingPending = false; }
    },
    async inspectOldRecording() {
      const raw = storage().getItem(recordingKey);
      const attempt = recordingAttempt();
      if (!raw || !attempt || attempt.payload.operation_id || recordingPending) return null;
      const start = attempt.payload.start_time;
      const end = new Date(Date.parse(start) + 60_000).toISOString();
      const { data, error, response } = await client.GET("/agenda", {
        params: { query: { start, end } }, cache: "no-store",
      });
      if (!response.ok) throw new WorkHttpError(response, error);
      if (!Array.isArray(data?.items)) throw new Error("Could not read saved work.");
      if (storage().getItem(recordingKey) !== raw) return null;
      return {
        candidates: data.items.filter(isWork).filter(row => {
          const time = Date.parse(row.start_time);
          return time >= Date.parse(start) && time < Date.parse(end);
        }),
        release() {
          if (recordingPending || storage().getItem(recordingKey) !== raw) return false;
          storage().removeItem(recordingKey);
          return true;
        },
      };
    },
    async recoverRecording() {
      const operation = recordingAttempt()?.payload.operation_id;
      if (!operation || recordingPending) return null;
      const raw = storage().getItem(recordingKey);
      const id = `recorded-work:${operation}`;
      const { data, error, response } = await client.GET("/operations/{operation_id}", {
        params: { path: { operation_id: id } }, cache: "no-store",
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new WorkHttpError(response, error);
      const receipt = object(data);
      if (receipt?.operation_id !== id || receipt.status !== "finalized" || !isWork(receipt.result) ||
          storage().getItem(recordingKey) !== raw || !raw) return null;
      clearIfOwned(raw);
      return receipt.result;
    },
  };
}

export const workApi = createWorkApi(globalThis.location?.origin ?? "http://localhost",
  (request) => window.fetch(request), () => window.sessionStorage);
