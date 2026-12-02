import assert from "node:assert/strict";
import test from "node:test";
import { reportingContext } from "../src/reporting-context.ts";
import { calendarContext, calendarRange, calendarSlotMinutes } from "../src/calendar/context.ts";

test("hosted saved preferences drive Calendar ranges and reporting context independently of device zone", () => {
  const saved = { reportingTimezone: "America/Los_Angeles", firstDayOfWeek: 0,
    defaultView: "timeGridWeek", lastSelectedView: "timeGridDay", slotDuration: 30, lastSelectedSlot: 15, autoScrollNow: false };
  assert.deepEqual(reportingContext(saved), { timezone: "America/Los_Angeles", first_day_of_week: 0 });
  const context = calendarContext("", saved, "2090-05-04");
  assert.equal(context.view, "timeGridWeek");
  assert.deepEqual(calendarRange(context.date, context.view, saved.firstDayOfWeek), { start: "2090-04-30", end: "2090-05-07" });
  assert.equal(calendarSlotMinutes(saved), 30);
});

test("local reporting context retains device zone when no hosted preference exists", () => {
  assert.deepEqual(reportingContext({ firstDayOfWeek: 1 }), {
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, first_day_of_week: 1,
  });
});

test("local stored unknown hosted-zone keys cannot change the local reporting request", async () => {
  const { currentReportingContext } = await import("../src/reporting-context.ts");
  globalThis.getUserSettings = () => ({ reportingTimezone: "America/Los_Angeles", firstDayOfWeek: 1 });
  assert.deepEqual(currentReportingContext(), {
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, first_day_of_week: 1,
  });
});
