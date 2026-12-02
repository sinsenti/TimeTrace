import { client } from "./reads.ts";
import { timerTransport } from "./timer-transport.ts";

// Local qualification adapter for the shared launcher, not a hosted /launcher API.
// This complete registry read has no limit; only the displayed matches are bounded.
export const hostedTaskRegistryTransport = {
  ...timerTransport,
  async get(url: string) {
    const [path, search] = url.split("?");
    if (path !== "/api/tasks/launcher") return timerTransport.get(url);
    const params = new URLSearchParams(search);
    const [tasks, statuses] = await Promise.all([
      client.GET("/api/tasks", { cache: "no-store", params: { query: { status: "all" } } }),
      client.GET("/api/tasks/statuses", { cache: "no-store" }),
    ]);
    if (!tasks.response.ok || !tasks.data || !statuses.response.ok || !statuses.data) {
      throw new Error("Task registry unavailable.");
    }
    const query = (params.get("q") ?? "").trim().toLowerCase();
    const rows = tasks.data.map(task => {
      const status = statuses.data.find(status => status.name === task.status);
      const completed = status?.is_completed ?? ["done", "completed"].includes(task.status.toLowerCase());
      const title = task.title.toLowerCase();
      const rank = !query || title === query ? 0 : title.startsWith(query) ? 1 : title.includes(query) ? 2 : 3;
      return { task, completed, rank };
    }).filter(row => row.rank < 3 && (params.get("include_completed") === "true" || !row.completed));
    const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
    const priority = (value: string) => ({ high: 3, medium: 2, low: 1 }[value.toLowerCase()] ?? 0);
    rows.sort((a, b) => a.rank - b.rank || priority(b.task.priority) - priority(a.task.priority) ||
      compare(a.task.title.toLowerCase(), b.task.title.toLowerCase()) || compare(a.task.id, b.task.id));
    // Omit unavailable schedule/history evidence instead of inventing zero recorded work.
    return { suggestions: rows.slice(0, 20).map(({ task, completed, rank }) => ({
      id: task.id, title: task.title, priority: task.priority, completed,
      match_kind: query ? (["exact", "prefix", "contains"] as const)[rank] : "default" as const,
    })) };
  },
};
