import { pageHref, previewRoutes } from "../preview-routes.ts";
import { hostedTaskWorkspace } from "../hosted-workspace.ts";

export const taskDetailPath = previewRoutes.taskDetail.preview;
const taskBoard = previewRoutes.tasks.current;
const sourcePaths = new Set<string>([
  previewRoutes.tasks.preview, taskBoard, "/kanban", "/tasks-view",
  previewRoutes.agenda.preview, previewRoutes.agenda.current,
  previewRoutes.calendar.preview, previewRoutes.calendar.current,
  previewRoutes.revision.preview, previewRoutes.revision.current,
  previewRoutes.weekly.preview, previewRoutes.weekly.current,
  previewRoutes.statistics.preview,
]);

export function isTaskId(value: string | null): value is string {
  return value !== null && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
}

export function taskDetailHref(task: string, returnTo?: string) {
  return pageHref(taskDetailPath, returnTo ? { task, return: returnTo } : { task });
}

export function locationContext() {
  return `${location.pathname}${location.search}${location.hash}`;
}

export function taskDetailContext(href: string) {
  const url = new URL(href);
  const id = url.searchParams.getAll("task").at(-1) ?? null;
  const requested = url.searchParams.get("return");
  let returnTo: string = taskBoard;
  if (requested?.startsWith("/") && !requested.startsWith("//") && !requested.startsWith("/\\")) {
    const source = new URL(requested, url);
    if (source.origin === url.origin && sourcePaths.has(source.pathname) &&
      (!hostedTaskWorkspace || [previewRoutes.calendar.preview, previewRoutes.tasks.preview, taskBoard, previewRoutes.revision.preview, previewRoutes.revision.current,
        previewRoutes.weekly.preview, previewRoutes.weekly.current].some(path => path === source.pathname))) {
      returnTo = `${source.pathname}${source.search}${source.hash}`;
    }
  }
  return { id: isTaskId(id) ? id : null, returnTo };
}
