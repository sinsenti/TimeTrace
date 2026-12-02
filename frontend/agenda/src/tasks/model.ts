import type { components } from "../api.generated";
import { pageHref, previewRoutes } from "../preview-routes.ts";
import { isTaskId, taskDetailHref } from "../task-detail/context.ts";

export type Task = components["schemas"]["TaskReadResponse"] & { workspaceRevision?: string };
export type Status = components["schemas"]["TaskStatus"] & { id: string; workspaceRevision?: string };
export const views = ["kanban", "grouped", "outline"] as const;
export type View = typeof views[number];
export const categories = ["work", "family", "personal", "study"];
export const priorities = ["high", "medium", "low", "-"];
const operators = ["", "lt", "lte", "eq", "gte"];
export type Filter = { query: string; status: string; category: string; priority: string; estOp: string; estMins: number };
export const emptyFilter: Filter = { query: "", status: "all", category: "all", priority: "all", estOp: "", estMins: 30 };
const filterKey = "timetrace_tasks_custom_filter";
const statusKey = "timetrace_tasks_status_filter";

export function readFilter() {
  let status = "all";
  let warning = "";
  try { status = localStorage.getItem(statusKey) || status; }
  catch { warning = "Browser storage is unavailable. Filters work for this visit."; }
  let raw: Partial<Filter> = {};
  try { raw = JSON.parse(localStorage.getItem(filterKey) ?? "null") ?? {}; }
  catch { /* A malformed payload does not discard the separately saved status. */ }
  return { filter: {
    query: typeof raw.query === "string" ? raw.query.trim().toLowerCase() : "",
    status: typeof raw.status === "string" && raw.status ? raw.status : status,
    category: typeof raw.category === "string" && raw.category ? raw.category : "all",
    priority: raw.priority && priorities.includes(raw.priority) ? raw.priority : "all",
    estOp: raw.estOp && operators.includes(raw.estOp) ? raw.estOp : "",
    estMins: typeof raw.estMins === "number" && Number.isFinite(raw.estMins) && raw.estMins > 0 ? raw.estMins : 30,
  }, warning };
}

export function activeFilter(filter: Filter) {
  return Boolean(filter.query || filter.status !== "all" || filter.category !== "all" || filter.priority !== "all" || filter.estOp);
}

export function writeFilter(filter: Filter) {
  localStorage.setItem(filterKey, JSON.stringify({ ...filter, isActive: activeFilter(filter) }));
  localStorage.setItem(statusKey, filter.status);
}

function unconfiguredTaskView() {
  // getUserSettings supplies a Kanban default, so inspect presence, not its merged value.
  // Unknown/unreadable preferences must never be treated as an unconfigured browser.
  try {
    const raw = localStorage.getItem("timetrace_user_settings");
    if (raw === null) return true;
    const saved: unknown = JSON.parse(raw);
    return Boolean(saved && typeof saved === "object" && !Array.isArray(saved) && !Object.hasOwn(saved, "taskView"));
  } catch { return false; }
}

export function viewContext() {
  const params = new URLSearchParams(location.search);
  const view = params.get("view") as View;
  const saved = getUserSettings() as { taskView?: View };
  const fallback = unconfiguredTaskView() && typeof matchMedia === "function" && matchMedia("(width < 50rem)").matches
    ? "grouped" : saved.taskView ?? "kanban";
  const id = params.get("selected");
  return { view: views.includes(view) ? view : fallback, q: params.get("q") ?? "",
    selected: isTaskId(id) ? id : null };
}

export type Context = ReturnType<typeof viewContext>;
export function taskBoardHref(path: string, { view, q, selected }: Context) {
  const query: Record<string, string> = { view };
  if (q) query.q = q;
  if (selected && path === previewRoutes.tasks.preview) query.selected = selected;
  return pageHref(path, query);
}
export const taskDetailsFromBoard = (id: string, context: Context) =>
  taskDetailHref(id, taskBoardHref(previewRoutes.tasks.preview, context));

export function taskStatus(task: Task, statuses: Status[]) {
  return statuses.find(status => status.id === task.status_id) ?? statuses.find(status => status.name === task.status);
}

// These are display predicates from the checked-in Tasks page, not service completion rules.
export function matches(task: Task, q: string, filter: Filter) {
  if (!`${task.title} ${task.tags} ${task.category}`.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase())) return false;
  const status = task.status.toLowerCase();
  if (filter.status === "hide_completed" ? ["done", "completed"].includes(status)
    : filter.status !== "all" && status !== filter.status.toLowerCase()) return false;
  if (filter.category !== "all" && (task.category || "work").toLowerCase() !== filter.category.toLowerCase()) return false;
  if (filter.priority !== "all" && (task.priority || "-").toLowerCase() !== filter.priority.toLowerCase()) return false;
  const estimate = task.estimated_minutes || 15;
  const target = filter.estMins;
  if ((filter.estOp === "lt" && estimate >= target) || (filter.estOp === "lte" && estimate > target) ||
      (filter.estOp === "eq" && estimate !== target) || (filter.estOp === "gte" && estimate < target)) return false;
  return !filter.query || [task.title, task.description, task.tags].some(value => value?.toLowerCase().includes(filter.query));
}

export function duration(minutes?: number | null) {
  if (!minutes) return "-";
  if (minutes >= 1440 && minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

export function outline(tasks: Task[], matched: Task[]) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const included = new Set(matched.map(task => task.id));
  for (const task of matched) {
    const seen = new Set([task.id]);
    let ancestor = byId.get(task.parent_id ?? "");
    while (ancestor && !seen.has(ancestor.id)) {
      included.add(ancestor.id);
      seen.add(ancestor.id);
      ancestor = byId.get(ancestor.parent_id ?? "");
    }
  }
  const ordered = tasks.filter(task => included.has(task.id));
  const children = new Map<string, Task[]>();
  const roots = ordered.filter(task => !task.parent_id || !included.has(task.parent_id));
  for (const task of ordered) {
    if (!task.parent_id) continue;
    const rows = children.get(task.parent_id) ?? [];
    rows.push(task);
    children.set(task.parent_id, rows);
  }
  const result: { task: Task; level: number; ancestors: string[]; branch: boolean }[] = [];
  const visited = new Set<string>();
  for (const root of [...roots, ...ordered]) {
    const pending = [{ task: root, ancestors: [] as string[] }];
    while (pending.length) {
      const { task, ancestors } = pending.pop()!;
      if (visited.has(task.id)) continue;
      visited.add(task.id);
      const next = (children.get(task.id) ?? []).filter(child => !visited.has(child.id));
      result.push({ task, level: ancestors.length, ancestors, branch: Boolean(next.length) });
      for (const child of [...next].reverse()) pending.push({ task: child, ancestors: [...ancestors, task.id] });
    }
  }
  return result;
}
