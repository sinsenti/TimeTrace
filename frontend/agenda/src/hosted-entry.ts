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
  // Only genuinely absent identities allow fallback; errors never relabel history as work.
  if (!occurrence && response.status === 404) {
    const legacy = await client.GET("/agenda/legacy/{session_id}", {
      signal, cache: "no-store", params: { path: { session_id: id } },
    });
    if (legacy.response.status === 404) return workApi.readWork(id, signal);
    if (!legacy.response.ok || !legacy.data || legacy.data.kind !== "legacy_uncertain" || legacy.data.id !== id) {
      throw Error("Uncertain legacy entry unavailable.");
    }
    return legacy.data;
  }
  if (occurrence && response.ok && data?.kind === "legacy_uncertain") return data;
  if (!response.ok || !data || data.kind !== "scheduled_session" || "provider_backed" in data ||
      (!occurrence && data.id !== id) || (!data.is_virtual && !isSavedPlan(data))) {
    throw Error("Native entry unavailable.");
  }
  return data;
}
