import assert from "node:assert/strict";
import test from "node:test";
import { weeklyDailyComparison } from "../src/weekly/daily-comparison.ts";
import type { WeeklyEvidence } from "../src/weekly/data.ts";

const plan = { id: "plan", task_id: null, original_start: "2026-11-25T08:00:00Z", original_end: "2026-11-25T09:00:00Z",
  original_in_week: true, current_in_week: true, start_time: "2026-11-25T03:00:00Z", end_time: "2026-11-25T05:00:00Z" };
const week = { week_start: "2026-11-23", plans: [plan, { ...plan, id: "old", current_in_week: false }],
  daily: { rows: [{ keys: ["2026-11-24"], value: 1 }] } as WeeklyEvidence["daily"], warnings: [] };

test("Weekly comparison buckets current plans by reporting-zone start day without changing recorded totals", () => {
  const result = weeklyDailyComparison(week, "America/New_York");
  assert.equal(result.days.length, 7);
  assert.deepEqual(result.days[1], { day: "2026-11-24", planned: 2, recorded: 1 });
  assert.deepEqual(result.days[2], { day: "2026-11-25", planned: 0, recorded: 0 });
});

test("Weekly comparison never presents a truncated plan list as a complete total", () => {
  const result = weeklyDailyComparison({ ...week, warnings: ["Plan display truncated at 200; recorded global totals are independent."] }, "UTC");
  assert.equal(result.available, false);
  assert.equal(result.days[1].recorded, 1);
  assert.equal(result.days.every(row => row.planned === 0), true);
});
