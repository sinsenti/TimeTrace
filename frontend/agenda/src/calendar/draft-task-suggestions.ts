import { client } from "../reads";

export async function findCalendarDraftTasks(query: string, signal: AbortSignal) {
  const { data, response } = await client.GET("/api/tasks/launcher", {
    signal,
    cache: "no-store",
    params: { query: { q: query, view: "suggested", limit: query ? 20 : 5,
      include_completed: Boolean(query), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } },
  });
  if (!response.ok || !data) throw Error("Could not load task suggestions.");
  return data;
}
