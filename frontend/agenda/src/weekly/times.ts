// Weekly evidence follows the selected reporting context, not the device's timezone.
export function weeklyTimes(timeZone: string | undefined, locale?: string) {
  let formatter: Intl.DateTimeFormat;
  const options: Intl.DateTimeFormatOptions = {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
  };
  try {
    formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: timeZone || "UTC" });
  } catch {
    formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });
  }
  const format = (value: string) => {
    const date = new Date(value);
    return Number.isFinite(+date) ? formatter.format(date) : "Time unavailable";
  };
  return { format, timeZone: formatter.resolvedOptions().timeZone };
}
