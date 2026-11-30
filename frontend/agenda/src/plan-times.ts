export function planInputTime(value: string) {
  const date = new Date(value);
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${String(date.getFullYear()).padStart(4, "0")}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  return `${day}T${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

export function planEndpoint(value: string, stored?: string) {
  const withSeconds = value.length === 16 ? `${value}:00` : value;
  if (stored && withSeconds === planInputTime(stored)) return stored;
  const date = new Date(withSeconds);
  // Date normalizes skipped wall times (and invalid day numbers). Keep the
  // existing browser choice for a newly entered repeated hour.
  if (!Number.isFinite(+date) || planInputTime(withSeconds) !== withSeconds) {
    throw new Error("Choose a valid local date and time.");
  }
  return date.toISOString();
}

const formatTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit",
  timeZoneName: "shortOffset",
});

export function planInterval(start: string, end: string) {
  return `${formatTime.format(new Date(start))} – ${formatTime.format(new Date(end))}`;
}
