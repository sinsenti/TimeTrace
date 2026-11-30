export function localDay(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${month}-${day}`;
}

export function parseLocalDay(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T12:00:00`);
  return Number.isFinite(+parsed) && localDay(parsed) === value ? value : null;
}

export function shiftDay(day: string, delta: number) {
  // Calendar arithmetic on the date label, not elapsed hours in the user's zone.
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().split("T")[0];
}

export function dayWindow(day: string) {
  return {
    start: new Date(`${day}T00:00:00`).toISOString(),
    end: new Date(`${shiftDay(day, 1)}T00:00:00`).toISOString(),
  };
}
