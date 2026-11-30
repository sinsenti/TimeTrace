import { parseLocalDay, shiftDay } from "../local-day.ts";
import { displayTaskDue } from "../task-due.ts";

export function planningDateCue(due: string | null | undefined, target: string | null | undefined, today: string) {
  const dueDisplay = displayTaskDue(due);
  const date = parseLocalDay(dueDisplay.slice(0, 10));
  if (date) {
    const label = date < today ? "Overdue" : date === today ? "Due today" : date === shiftDay(today, 1) ? "Due tomorrow" : `Due ${date}`;
    return { label, detail: `Due ${dueDisplay}`, urgent: date <= shiftDay(today, 1) };
  }
  const targetDay = parseLocalDay(target?.slice(0, 10) ?? "");
  return targetDay ? { label: `Target ${targetDay}`, detail: `Target ${targetDay}`, urgent: false } : undefined;
}

export function planningOpen(policy: string | boolean | undefined, lastHidden: boolean | undefined, stacked: boolean, scoped: boolean) {
  if (scoped) return true;
  if (policy === true || policy === "true") return false;
  if (policy === false || policy === "false") return true;
  return !stacked && !lastHidden;
}
