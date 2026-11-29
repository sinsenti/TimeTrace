import { dayWindow, localDay } from "../local-day.ts";
import { pageHref, previewRoutes } from "../preview-routes.ts";

export function agendaHandoff(row: { id: string; start_time: string; end_time?: string | null }) {
  const date = localDay(new Date(row.start_time));
  // Agenda's overlap read requires end > midnight (or no end). A point import exactly
  // at midnight is visible in Calendar's start cohort only. The legacy exact GET has no
  // typed kind, so it cannot safely supply an Agenda inspector row.
  const exact = !row.end_time || Date.parse(row.end_time) > Date.parse(dayWindow(date).start);
  return { exact, href: pageHref(previewRoutes.agenda.preview, { date, ...(exact ? { entry: row.id } : {}) }) };
}

export function calendarPlanHandoff(plan: { id: string; start_time: string; task_id?: string | null }) {
  const context = { date: localDay(new Date(plan.start_time)), view: "timeGridDay",
    ...(plan.task_id ? { task: plan.task_id } : {}) };
  return {
    preview: pageHref(previewRoutes.calendar.preview, { ...context, entry: plan.id }),
    current: pageHref(previewRoutes.calendar.current, context),
  };
}
