import { client } from "../reads";
import type { components } from "../api.generated";

type Models = components["schemas"];
export type Routine = Pick<Models["FocusSettingsRequest"], "enabled" | "work_minutes" | "break_minutes" | "behavior">;
// The root daemon does not yet declare these response models in OpenAPI.
export type Defaults = Routine & { sound_enabled: boolean; revision: number };
export type Capability = { available: boolean; reason: string; sound_supported: boolean };

async function read<T>(result: Promise<{ data?: unknown; error?: unknown; response: Response }>): Promise<T> {
  const { data, error, response } = await result;
  if (response.ok && data != null) return data as T;
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  throw Object.assign(new Error(typeof detail === "string" ? detail : `Settings request failed (${response.status}).`), { status: response.status });
}

export const readDefaults = () => read<Defaults>(client.GET("/timer-focus/defaults", { cache: "no-store" }));
export const readCapability = (_: string, signal: AbortSignal) => read<Capability>(client.GET("/timer-notifications/capability", { signal, cache: "no-store" }));
export const readActivities = (_: string, signal: AbortSignal) => read<Models["TaskReadResponse"][]>(client.GET("/api/tasks", { signal, cache: "no-store" }));

// Adapter for the shipped goal and reporting editors. They own drafts, captured
// revisions and exact request recovery; Focus writes instead use TimerWorkspace.
export const goalTransport = {
  get(url: string) {
    if (url === "/goal-reporting-context") return read(client.GET(url, { cache: "no-store" }));
    if (url === "/goals?include_disabled=true") return read(client.GET("/goals", {
      params: { query: { include_disabled: true } }, cache: "no-store",
    }));
    throw Error("Unknown goal read.");
  },
  post(url: string, body: Models["GoalCreate"]) {
    if (url !== "/goals") throw Error("Unknown goal create.");
    return read(client.POST(url, { body }));
  },
  put(url: string, body: Models["GoalEdit"] | Models["ReportingContextEdit"]) {
    if (url === "/goal-reporting-context") return read(client.PUT(url, { body: body as Models["ReportingContextEdit"] }));
    const goalId = /^\/goals\/([^/]+)$/.exec(url)?.[1];
    if (!goalId) throw Error("Unknown goal edit.");
    return read(client.PUT("/goals/{goal_id}", { params: { path: { goal_id: decodeURIComponent(goalId) } }, body: body as Models["GoalEdit"] }));
  },
};
