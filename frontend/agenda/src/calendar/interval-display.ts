export function calendarIntervalFormatter(locales?: string, timeZone?: string) {
  const date = new Intl.DateTimeFormat(locales, { dateStyle: "medium", timeZone });
  const clock = new Intl.DateTimeFormat(locales, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });
  const zone = new Intl.DateTimeFormat(locales, { timeZoneName: "shortOffset", timeZone });
  const offset = (instant: Date) => zone.formatToParts(instant).find(part => part.type === "timeZoneName")?.value;
  const describe = (day: string, time: string, shift?: string) => [day, time, shift].filter(Boolean).join(" · ");
  return (start: string, end: string | null) => {
    const from = new Date(start);
    const startDate = date.format(from), startTime = clock.format(from), startZone = offset(from);
    if (!end) return `${describe(startDate, startTime, startZone)} – End unknown`;
    const to = new Date(end);
    const endDate = date.format(to), endTime = clock.format(to), endZone = offset(to);
    return startDate === endDate && startZone === endZone ? describe(startDate, `${startTime}–${endTime}`, startZone)
      : `${describe(startDate, startTime, startZone)} – ${describe(endDate, endTime, endZone)}`;
  };
}
