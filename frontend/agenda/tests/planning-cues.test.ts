import assert from "node:assert/strict";
import test from "node:test";
import { planningDateCue, planningOpen } from "../src/calendar/planning-cues.ts";

test("Calendar planning favors deadlines over target days and marks urgent dates", () => {
  const today = "2026-11-30", target = "2026-12-06";
  assert.deepEqual(planningDateCue("2026-11-29T23:59:00Z", target, today), { label: "Overdue", detail: "Due 2026-11-29", urgent: true });
  assert.equal(planningDateCue("2026-11-30", target, today)?.label, "Due today");
  assert.equal(planningDateCue("2026-12-01T00:00:00Z", target, today)?.label, "Due tomorrow");
  assert.equal(planningDateCue(null, target, today)?.label, "Target 2026-12-06");
});

test("Calendar honors explicit sidebar policies and opens a scoped planning deep link", () => {
  assert.equal(planningOpen("true", false, false, false), false);
  assert.equal(planningOpen("false", true, true, false), true);
  assert.equal(planningOpen("auto", true, false, false), false);
  assert.equal(planningOpen("auto", false, true, false), false);
  assert.equal(planningOpen("true", true, true, true), true);
});
