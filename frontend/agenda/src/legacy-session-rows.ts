import type { components } from "./api.generated";
import { client } from "./reads";

// /sessions is declared as a list of dictionaries. Both consumers use the
// existing DTO's display fields; a bounded read also returns projections.
export type SessionRow = Pick<components["schemas"]["LegacySessionRead"],
  "id" | "task_id" | "start_time" | "end_time" | "duration_seconds" | "tags" | "notes"> & {
  kind?: "recorded_work" | "legacy_uncertain" | "scheduled_session";
  is_virtual?: boolean;
};

export async function readSessionRows(signal: AbortSignal, range?: { start: string; end: string }) {
  const { data, response } = await client.GET("/sessions", { signal, cache: "no-store", params: { query: range } });
  if (!response.ok || !Array.isArray(data)) throw Error("Saved session read unavailable.");
  return data as SessionRow[];
}
