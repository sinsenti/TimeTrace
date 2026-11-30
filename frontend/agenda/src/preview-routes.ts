export const previewRoutes = {
  calendar: { label: "Calendar", preview: "/calendar-preview", current: "/dashboard" },
  agenda: { label: "Agenda", preview: "/agenda-preview", current: "/agenda-view" },
  tasks: { label: "Tasks", preview: "/tasks-preview", current: "/tasks" },
  taskDetail: { label: "Task details", preview: "/task-detail-preview", current: "/tasks-detail" },
  statistics: { label: "Statistics", preview: "/stats-preview", current: "/stats" },
  habits: { label: "Habits", preview: "/habits-preview", current: "/habits-view" },
  revision: { label: "Revision", preview: "/revision-preview", current: "/revision" },
  focus: { label: "Focus & goals", preview: "/timer-settings-preview", current: "/timer-settings" },
  preferences: { label: "Preferences", preview: "/settings-preview", current: "/settings" },
  weekly: { label: "Weekly review", preview: "/weekly-review-preview", current: "/weekly-review-view" },
} as const;

export function legacyUiEnabled() {
  return typeof document === "undefined" || document.documentElement.dataset.legacyUi !== "disabled";
}

export type PreviewPage = keyof typeof previewRoutes;
export type PreviewLink = { label: string; href: string };

export function pageHref(path: string, query: Record<string, string> = {}) {
  const params = new URLSearchParams(query);
  return params.size ? `${path}?${params}` : path;
}

export function previewDestination(page: PreviewPage) {
  const route: { current: string; preview?: string } = previewRoutes[page];
  return route.preview ?? route.current;
}

export function previewLinks(page: PreviewPage, day: string, overrides: Partial<Record<PreviewPage, string>> = {}): PreviewLink[] {
  const context: Partial<Record<PreviewPage, Record<string, string>>> = {
    agenda: { date: day }, calendar: { date: day, view: "timeGridDay" },
    statistics: { date: day }, revision: { date: day }, weekly: { week_start: day }, focus: { date: day },
  };
  return (Object.keys(previewRoutes) as PreviewPage[]).filter(key => key !== page && key !== "taskDetail").map(key => {
    return { label: previewRoutes[key].label, href: overrides[key] ?? pageHref(previewDestination(key), context[key]) };
  });
}
