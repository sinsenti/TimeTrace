import { hostedTaskWorkspace } from "./hosted-workspace.ts";

// Hosted uses the saved workspace zone; the local daemon keeps its device-zone default.
export function reportingContext(settings: { firstDayOfWeek: number; reportingTimezone?: string }) {
  return {
    timezone: settings.reportingTimezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    first_day_of_week: settings.firstDayOfWeek,
  };
}

export function currentReportingContext() {
  const settings = getUserSettings();
  return reportingContext({ firstDayOfWeek: settings.firstDayOfWeek,
    reportingTimezone: hostedTaskWorkspace ? settings.reportingTimezone : undefined });
}
