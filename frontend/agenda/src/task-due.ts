import { parseLocalDay } from "./local-day.ts";
import { planEndpoint, planInputTime } from "./plan-times.ts";

export function displayTaskDue(value?: string | null) {
  if (!value) return "";
  // The server has no date-only flag. Preserve the existing UTC date markers.
  if (/^\d{4}-\d{2}-\d{2}[T ](?:23:59|00:00)(?::00(?:\.0+)?)?(?:Z|\+00:00)?$/.test(value)) return value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) ? planInputTime(value).slice(0, 16).replace("T", " ") : value;
}

export function parseTaskDue(text: string) {
  const value = text.trim();
  if (!value) return null;
  if (parseLocalDay(value)) return `${value}T23:59:00`;
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:([zZ]|[+-]\d{2}:\d{2}))?$/.exec(value);
  if (!match || !parseLocalDay(match[1])) throw Error("Use YYYY-MM-DD or YYYY-MM-DD HH:MM for the due date.");
  const [, day, clock, offset] = match;
  const wall = `${day}T${clock.length === 5 ? `${clock}:00` : clock}`;
  if (offset) {
    const instant = new Date(`${wall}${offset}`);
    if (!Number.isFinite(+instant)) throw Error("Choose a valid date, time and UTC offset.");
    return instant.toISOString();
  }
  const iso = planEndpoint(wall); // Reject skipped local times instead of normalizing them.
  const instant = new Date(iso);
  const zone = instant.getTimezoneOffset();
  for (const days of [-1, 1]) {
    const neighbor = new Date(+instant + days * 86_400_000).getTimezoneOffset();
    const alternative = new Date(+instant + (neighbor - zone) * 60_000).toISOString();
    if (alternative !== iso && planInputTime(alternative) === wall) {
      throw Error("This local hour occurs twice. Enter a UTC offset to choose the exact due time.");
    }
  }
  return iso;
}
