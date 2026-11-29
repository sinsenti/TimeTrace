import { pageHref, previewRoutes } from "../preview-routes.ts";

export const taskDetailPath = previewRoutes.taskDetail.preview;
const taskBoard = "/tasks";

export function isTaskId(value: string | null): value is string {
  return value !== null && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
}

export function taskDetailHref(task: string, returnTo?: string) {
  return pageHref(taskDetailPath, returnTo ? { task, return: returnTo } : { task });
}

export function currentTaskHref(task: string) {
  return `${previewRoutes.taskDetail.current}/${encodeURIComponent(task)}`;
}

export function locationContext() {
  return `${location.pathname}${location.search}${location.hash}`;
}

export function taskDetailContext(href: string) {
  const url = new URL(href);
  const id = url.searchParams.getAll("task").at(-1) ?? null;
  const requested = url.searchParams.get("return");
  let returnTo = taskBoard;
  if (requested?.startsWith("/") && !requested.startsWith("//") && !requested.startsWith("/\\")) {
    const source = new URL(requested, url);
    // URL normalization can turn '/.//host' into a protocol-relative href.
    if (source.origin === url.origin && !source.pathname.startsWith("//") && source.pathname !== taskDetailPath) {
      returnTo = `${source.pathname}${source.search}${source.hash}`;
    }
  }
  return { id: isTaskId(id) ? id : null, fallback: isTaskId(id) ? currentTaskHref(id) : taskBoard, returnTo };
}
