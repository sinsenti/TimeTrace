import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarContext, calendarHref, calendarRange, matchesCalendarFilter, moveCalendarDate } from "../src/calendar/context.ts";

const prefs = { defaultView: "auto", lastSelectedView: "timeGridWeek", firstDayOfWeek: 0 };
const today = "2026-11-05";

test("current Calendar deep links round-trip real dates, view, and opaque identities", () => {
  const context = calendarContext("?date=2026-11-01&view=timeGridThreeDay&tag=%23reading&task=ignored&entry=virt%3Atest", prefs, today);
  assert.deepEqual(context, { date: "2026-11-01", view: "timeGridThreeDay", filter: { type: "tag", value: "#reading" }, entry: "virt:test" });
  assert.equal(calendarHref("/dashboard", context), "/dashboard?date=2026-11-01&view=timeGridThreeDay&tag=%23reading&entry=virt%3Atest");
  assert.deepEqual(calendarContext("?date=2026-02-30&view=unknown&task=__none__", prefs, today),
    { date: today, view: "timeGridWeek", filter: { type: "task", value: "__none__" }, entry: null });
});

test("three-day starts on the selected date like current Calendar and moves by one day", () => {
  assert.deepEqual(calendarRange("2026-11-01", "timeGridThreeDay", 1), { start: "2026-11-01", end: "2026-11-04" });
  assert.equal(moveCalendarDate("2026-11-01", "timeGridThreeDay", 1), "2026-11-02");
});

test("tag filters match exact entry tokens and use #general if none; task filters keep exact IDs", () => {
  const row = { tags: "#Reading #review not-a-tag", task_id: "some-task-id" };
  assert.equal(matchesCalendarFilter(row, { type: "tag", value: "#Reading" }), true);
  assert.equal(matchesCalendarFilter(row, { type: "tag", value: "#reading" }), false);
  assert.equal(matchesCalendarFilter({ ...row, tags: "plain words" }, { type: "tag", value: "#general" }), true);
  assert.equal(matchesCalendarFilter(row, { type: "task", value: "task-id" }), false);
  assert.equal(matchesCalendarFilter({ ...row, task_id: null }, { type: "task", value: "__none__" }), true);
});

test("week and month honor the current first day and month shows six weeks", () => {
  assert.deepEqual(calendarRange("2026-11-01", "timeGridWeek", 1), { start: "2026-10-26", end: "2026-11-02" });
  assert.deepEqual(calendarRange("2026-11-01", "timeGridWeek", 0), { start: "2026-11-01", end: "2026-11-08" });
  assert.deepEqual(calendarRange("2026-11-30", "dayGridMonth", 1), { start: "2026-10-26", end: "2026-12-07" });
  assert.equal(moveCalendarDate("2026-01-31", "dayGridMonth", 1), "2026-02-01");
  assert.equal(moveCalendarDate("2026-11-01", "timeGridWeek", 1, 1), "2026-11-02");
  assert.equal(moveCalendarDate("2026-11-03", "timeGridWeek", -1, 0), "2026-10-25");
});
