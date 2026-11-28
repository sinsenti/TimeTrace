import assert from "node:assert/strict";
import test from "node:test";
import { dayWindow, localDay, shiftDay } from "../src/local-day.ts";

import { planEndpoint, planInputTime } from "../src/plan-times.ts";

process.env.TZ = "America/New_York";

test("plan endpoints reject skipped local times and preserve an untouched repeated hour", () => {
  assert.throws(() => planEndpoint("2026-03-08T02:30"), /valid local date and time/);
  const secondFold = "2026-11-01T06:30:00.432000+00:00";
  assert.equal(planInputTime(secondFold), "2026-11-01T01:30:00");
  assert.equal(planEndpoint("2026-11-01T01:30", secondFold), secondFold);
  assert.equal(planEndpoint("2026-11-01T01:30"), "2026-11-01T05:30:00.000Z");
});

test("the local calendar determines Today and the adjacent day", () => {
  assert.equal(localDay(new Date("2026-11-01T03:30Z")), "2026-10-31");
  assert.equal(shiftDay("2026-10-31", 1), "2026-11-01");
  assert.equal(shiftDay("2026-03-01", -1), "2026-02-28");
});

test("a local calendar day can contain 23 or 25 elapsed hours", () => {
  assert.deepEqual(dayWindow("2026-03-08"), {
    start: "2026-03-08T05:00:00.000Z",
    end: "2026-03-09T04:00:00.000Z",
  });
  assert.deepEqual(dayWindow("2026-11-01"), {
    start: "2026-11-01T04:00:00.000Z",
    end: "2026-11-02T05:00:00.000Z",
  });
});
