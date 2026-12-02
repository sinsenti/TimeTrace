import type { components, paths } from "../api.generated";
import { client } from "../reads";
import { localDay } from "../local-day";

export type Definition = components["schemas"]["Habit"] & { id: string };
export type DefinitionInput = components["schemas"]["HabitCreate"];
type LogInput = paths["/habits/{habit_id}/log"]["post"]["requestBody"]["content"]["application/json"];

// These legacy endpoints expose dictionary/unspecified response schemas. Keep their
// wire projections here rather than adding a second service or changing the daemon API.
export type Log = { id: string; habit_id: string; date_str: string; status: string; value: number };
export type Habit = Definition & { logs: Record<string, Log> };
type Stats = {
  history: { date: string; value: number; status: string }[];
  goal_history: { effective_from: string; target_value: number }[];
};

const path = (id: string) => ({ path: { habit_id: id } });

export async function readHabits(signal: AbortSignal): Promise<Habit[]> {
  const { data } = await client.GET("/habits", { signal, cache: "no-store" });
  if (!Array.isArray(data) || !data.every(row => typeof row?.id === "string" && row.logs && typeof row.logs === "object")) {
    throw new Error("Could not read habits");
  }
  return data as Habit[];
}

export async function readStats(id: string, signal: AbortSignal): Promise<Stats> {
  const { response, data } = await client.GET("/habits/{habit_id}/stats", { params: path(id), signal, cache: "no-store" });
  const stats = data as Stats | undefined;
  if (!response.ok || !Array.isArray(stats?.history) || !Array.isArray(stats?.goal_history)) {
    throw new Error("Could not read goal progression");
  }
  return stats;
}

export async function saveDefinition(id: string | undefined, fields: DefinitionInput) {
  const body = { ...fields, effective_from: localDay() };
  const result = id
    ? await client.PUT("/habits/{habit_id}", { params: path(id), body })
    : await client.POST("/habits", { body });
  if (!result.response.ok || !result.data?.id || (id && result.data.id !== id)) throw new Error("Save not acknowledged");
  return { ...result.data, id: result.data.id };
}

export async function deleteDefinition(id: string) {
  const { response } = await client.DELETE("/habits/{habit_id}", { params: path(id) });
  if (response.status !== 204) throw new Error("Delete not acknowledged");
}

export async function saveLog(id: string, date: string, fields: Omit<LogInput, "date_str">) {
  const { response, data } = await client.POST("/habits/{habit_id}/log", {
    params: path(id), body: { ...fields, date_str: date },
  });
  const row = data as Log | undefined;
  if (!response.ok || row?.date_str !== date) throw new Error("Log write not acknowledged");
  if (fields.status === "erase") {
    if (row.status !== "erased") throw new Error("Clear not acknowledged");
    return null;
  }
  if (row.habit_id !== id || !row.id || !Number.isFinite(row.value) || typeof row.status !== "string") {
    throw new Error("Log write not acknowledged");
  }
  return row;
}
