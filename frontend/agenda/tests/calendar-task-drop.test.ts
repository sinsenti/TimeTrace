import assert from "node:assert/strict";
import test from "node:test";
import { calendarTaskDrop } from "../src/calendar/task-drop.ts";

const start = new Date("2026-12-23T15:00:00Z");

test("a drop preview calculates the exact slot using estimate, fallback and long-task cap", () => {
  assert.deepEqual(calendarTaskDrop(start, 45, +start, "local"), {
    action: "schedule", start: "2026-12-23T15:00:00.000Z", end: "2026-12-23T15:45:00.000Z",
  });
  assert.equal(calendarTaskDrop(start, null, +start, "local")?.end, "2026-12-23T15:15:00.000Z");
  assert.equal(calendarTaskDrop(start, 150, +start, "local")?.end, "2026-12-23T15:30:00.000Z");
  assert.equal(calendarTaskDrop(start, -15, +start, "local"), undefined);
});

test("a drop never bypasses publication review or directly records an elapsed slot", () => {
  assert.equal(calendarTaskDrop(start, 45, +start, "review")?.action, "review");
  assert.equal(calendarTaskDrop(start, 45, +start + 45 * 60_000, "local")?.action, "record");
  assert.equal(calendarTaskDrop(start, 45, +start + 45 * 60_000, "review")?.action, "record");
});
