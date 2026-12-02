import type { components, paths } from "./api.generated";
import { client } from "./reads.ts";

type Schema = components["schemas"];
type LaunchQuery = NonNullable<paths["/api/tasks/launcher"]["get"]["parameters"]["query"]>;
type TimerAction = paths["/timers/{timer_id}/{action}"]["post"]["parameters"]["path"]["action"];

async function unwrap<T>(result: Promise<{ data?: T; error?: unknown; response: Response }>) {
  const { data, error, response } = await result;
  if (response.ok && data != null) return data;
  const detail = error as { detail?: unknown; code?: unknown } | undefined;
  throw Object.assign(new Error(typeof detail?.detail === "string" ? detail.detail : `Timer request failed (${response.status}).`), {
    status: response.status,
    code: detail?.code,
  });
}

// The shared legacy controller/launcher speak URL + JSON. Bind their known
// routes to the generated client without changing request or receipt payloads.
export const timerTransport = {
  get(url: string) {
    const [path, search] = url.split("?");
    const id = decodeURIComponent(path.split("/").at(-1) ?? "");
    const cache = "no-store" as const;
    if (path === "/timers") return unwrap(client.GET("/timers", { cache }));
    if (path === "/api/tasks/launcher") {
      const params = new URLSearchParams(search);
      return unwrap(client.GET("/api/tasks/launcher", { cache, params: { query: {
        q: params.get("q") ?? "", limit: Number(params.get("limit")),
        view: params.get("view") as LaunchQuery["view"], priority: params.get("priority") as LaunchQuery["priority"],
        include_completed: params.get("include_completed") === "true", timezone: params.get("timezone") ?? undefined,
        tag_contains: params.get("tag_contains") ?? undefined,
      } } }));
    }
    if (path === "/api/tasks/statuses") return unwrap(client.GET("/api/tasks/statuses", { cache }));
    if (path.startsWith("/api/tasks/")) return unwrap(client.GET("/api/tasks/{task_id}", { cache, params: { path: { task_id: id } } }));
    if (path.startsWith("/operations/")) return unwrap(client.GET("/operations/{operation_id}", { cache, params: { path: { operation_id: id } } }));
    if (path.startsWith("/scheduled-sessions/")) return unwrap(client.GET("/scheduled-sessions/{plan_id}", { cache, params: { path: { plan_id: id } } }));
    throw new Error("This timer read is not supported in the preview.");
  },
  post(path: string, body: unknown) {
    if (path === "/timers") return unwrap(client.POST("/timers", { body: body as Schema["StartTimer"] }));
    if (path === "/timer-focus/defaults") return unwrap(client.POST("/timer-focus/defaults", { body: body as Schema["FocusDefaultsRequest"] }));
    if (path === "/timer-focus/initialize") return unwrap(client.POST("/timer-focus/initialize", { body: body as Schema["FocusInitializeRequest"] }));
    if (path === "/timers/correction-initialize") return unwrap(client.POST("/timers/correction-initialize", { body: body as Schema["CorrectionInitializeRequest"] }));
    const [resource, encodedId, action, extra] = path.slice(1).split("/");
    const id = decodeURIComponent(encodedId ?? "");
    if (extra !== undefined || !id) throw new Error("Unknown timer operation.");
    if (resource === "timers") {
      const params = { path: { timer_id: id } };
      if (action === "pause" || action === "resume" || action === "resolve" || action === "note" || action === "idle_preference") {
        return unwrap(client.POST("/timers/{timer_id}/{action}", {
          params: { path: { timer_id: id, action: action satisfies TimerAction } }, body: body as Schema["TimerMutation"],
        }));
      }
      if (action === "focus-settings") return unwrap(client.POST("/timers/{timer_id}/focus-settings", { params, body: body as Schema["FocusSettingsRequest"] }));
      if (action === "focus-action") return unwrap(client.POST("/timers/{timer_id}/focus-action", { params, body: body as Schema["FocusActionRequest"] }));
      if (action === "discard") return unwrap(client.POST("/timers/{timer_id}/discard", { params, body: body as Schema["DiscardTimerRequest"] }));
      if (action === "stop-review") return unwrap(client.POST("/timers/{timer_id}/stop-review", { params, body: body as Schema["StopReviewRequest"] }));
      if (action === "stop-preview") return unwrap(client.POST("/timers/{timer_id}/stop-preview", { params, body: body as Schema["StopPreviewRequest"] }));
      if (action === "stop-commit") return unwrap(client.POST("/timers/{timer_id}/stop-commit", { params, body: body as Schema["StopCommitRequest"] }));
      if (action === "correction-preview") return unwrap(client.POST("/timers/{timer_id}/correction-preview", { params, body: body as Schema["CorrectionPreviewRequest"] }));
      if (action === "correction") return unwrap(client.POST("/timers/{timer_id}/correction", { params, body: body as Schema["CorrectionCommitRequest"] }));
    }
    if (resource === "recorded-work") {
      const params = { path: { work_id: id } };
      if (action === "association") return unwrap(client.POST("/recorded-work/{work_id}/association", { params, body: body as Schema["WorkAssociationCommit"] }));
      if (action === "correction-preview") return unwrap(client.POST("/recorded-work/{work_id}/correction-preview", { params, body: body as Schema["SavedPreviewRequest"] }));
      if (action === "correction") return unwrap(client.POST("/recorded-work/{work_id}/correction", { params, body: body as Schema["SavedCommitRequest"] }));
    }
    throw new Error("This timer operation is not available in the React UI. Do not repeat an unconfirmed write.");
  },
};
