import assert from "node:assert/strict";
import test from "node:test";
import { calendarGesture } from "../src/calendar/entry-gesture.ts";

const row = { kind: "scheduled_session" as const, start_time: "2026-12-18T12:00:00.000123Z", end_time: "2026-12-18T13:00:00Z" };

test("Calendar resize preserves the unchanged edge exactly", () => {
  assert.deepEqual(calendarGesture(row, new Date(row.start_time), new Date("2026-12-18T13:30Z"), false), {
    start: row.start_time, end: "2026-12-18T13:30:00.000Z",
  });
  assert.equal(calendarGesture(row, new Date(row.start_time), new Date(row.end_time), false), undefined);
});

test("Calendar gestures do not mutate recorded work or create all-day or invalid intervals", () => {
  const start = new Date(row.start_time), end = new Date("2026-12-18T13:30Z");
  assert.equal(calendarGesture({ ...row, kind: "recorded_work" }, start, end, false), undefined);
  assert.equal(calendarGesture(row, start, end, true), undefined);
  assert.equal(calendarGesture(row, end, start, false), undefined);
  assert.equal(calendarGesture(row, start, null, false), undefined);
});

test("moving uncertain history with an unknown end leaves the end unknown", () => {
  const legacy = { ...row, kind: "legacy_uncertain" as const, end_time: null };
  const start = new Date("2026-12-18T14:00Z");
  assert.deepEqual(calendarGesture(legacy, start, null, false), { start: start.toISOString(), end: null });
});
