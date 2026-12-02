import { client } from "./reads.ts";
import { isSavedPlan } from "./plan-api.ts";
import { workApi } from "./work-api.ts";

// Exact selection is independent of the visible range's Calendar/Agenda cohort.
export async function readHostedEntry(key: string, signal: AbortSignal) {
  const [id, kind] = JSON.parse(key) as [string | null, string | undefined];
  if (!id) return null;
  if (kind === "recorded_work") return workApi.readWork(id, signal);
  const occurrence = id.startsWith("virt:");
  const { data, response } = occurrence
    ? await client.GET("/agenda/occurrences/{occurrence_id}", {
      signal, cache: "no-store", params: { path: { occurrence_id: id } },
    })
    : await client.GET("/scheduled-sessions/{plan_id}", {
      signal, cache: "no-store", params: { path: { plan_id: id } },
    });
  // Only an absent persisted plan can instead be an exact work identity. A failed
  // read, malformed response or virtual anchor must not be relabeled as work.
  if (!occurrence && response.status === 404) return workApi.readWork(id, signal);
  if (!response.ok || !data || data.kind !== "scheduled_session" || "provider_backed" in data ||
      (!occurrence && data.id !== id) || (!data.is_virtual && !isSavedPlan(data))) {
    throw Error("Native entry unavailable.");
  }
  return data;
}
