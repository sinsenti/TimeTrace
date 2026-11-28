import createClient from "openapi-fetch";
import type { paths } from "./api.generated";
import { dayWindow } from "./local-day";

const client = createClient<paths>({
  baseUrl: window.location.origin,
  fetch: (request) => window.fetch(request),
});

export async function readDay(day: string, signal: AbortSignal) {
  const { data } = await client.GET("/agenda", {
    signal,
    cache: "no-store",
    params: { query: { ...dayWindow(day), include_task_titles: true } },
  });
  if (!data) throw new Error("Agenda read failed");
  return data;
}

export async function discoverTasks(query: string, signal: AbortSignal) {
  const { data } = await client.GET("/api/tasks/launcher", {
    signal,
    cache: "no-store",
    params: { query: {
      q: query,
      limit: 20,
      view: "priority",
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    } },
  });
  if (!data) throw new Error("Task discovery failed");
  return data;
}

export async function readTimers(_: string, signal: AbortSignal) {
  const { data } = await client.GET("/timers", { signal, cache: "no-store" });
  if (!data) throw new Error("Timer read failed");
  return data;
}
