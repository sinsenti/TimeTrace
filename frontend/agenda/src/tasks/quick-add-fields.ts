import { parseLocalDay } from "../local-day.ts";
import { parseTaskDue } from "../task-due.ts";

export type QuickAddFields = { title: string; tags: string; priority: string; estimate: string; assigned: string; due: string };

export function quickAddFields(raw: Record<string, unknown>): Partial<QuickAddFields> {
  const fields: Partial<QuickAddFields> = {};
  if (typeof raw.title === "string" && raw.title.trim()) fields.title = raw.title.trim();
  if (typeof raw.tags === "string" && raw.tags.trim()) {
    fields.tags = raw.tags.trim().split(/\s+/).map(tag => tag.startsWith("#") ? tag : `#${tag}`).join(" ");
  }
  if (typeof raw.priority === "string" && ["-", "low", "medium", "high"].includes(raw.priority.toLowerCase())) {
    fields.priority = raw.priority.toLowerCase();
  }
  const estimate = raw.estimated_duration_minutes;
  if (typeof estimate === "number" && Number.isSafeInteger(estimate) && estimate > 0) fields.estimate = `${estimate}m`;
  if (typeof raw.due_date === "string") {
    try {
      if (parseTaskDue(raw.due_date)) fields.due = raw.due_date.trim();
    } catch { /* Leave the existing draft field unchanged. */ }
  }
  if (typeof raw.start_time === "string") {
    const value = raw.start_time.trim();
    const match = /^(\d{4}-\d{2}-\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/i.exec(value);
    if (parseLocalDay(value) || (match && parseLocalDay(match[1]) && Number.isFinite(Date.parse(value)))) fields.assigned = value;
  }
  return fields;
}
