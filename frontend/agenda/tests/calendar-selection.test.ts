import assert from "node:assert/strict";
import test from "node:test";
import { calendarDraftForRange } from "../src/calendar/selection.ts";

test("a Calendar selection opens a recording only when its entire range has elapsed", () => {
  const start = new Date("2026-12-17T09:00:00Z");
  const end = new Date("2026-12-17T09:30:00Z");
  const interval = { start: start.toISOString(), end: end.toISOString() };
  assert.deepEqual(calendarDraftForRange(start, end, +start), { kind: "plan", interval });
  assert.deepEqual(calendarDraftForRange(start, end, +end - 1), { kind: "plan", interval });
  assert.deepEqual(calendarDraftForRange(start, end, +end), { kind: "record", interval });
});

test("a Calendar range preserves repeated-hour instants and rejects invalid or reversed dates", () => {
  const start = new Date("2026-11-01T01:15:00-04:00");
  const end = new Date("2026-11-01T01:15:00-05:00");
  assert.deepEqual(calendarDraftForRange(start, end, 0), { kind: "plan", interval: {
    start: "2026-11-01T05:15:00.000Z", end: "2026-11-01T06:15:00.000Z",
  } });
  assert.equal(calendarDraftForRange(end, start, 0), undefined);
  assert.equal(calendarDraftForRange(start, start, 0), undefined);
  assert.equal(calendarDraftForRange(new Date(NaN), end, 0), undefined);
});
