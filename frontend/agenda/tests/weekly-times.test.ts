import assert from "node:assert/strict";
import test from "node:test";
import { weeklyTimes } from "../src/weekly/times.ts";

test("weekly times show minutes and the reporting zone across midnight", () => {
  const times = weeklyTimes("America/Los_Angeles", "en-US");
  assert.match(times.format("2026-12-02T00:20:00Z"), /^Dec 1, 2026,?\s+4:20\s+PM PST$/);
  assert.equal(times.timeZone, "America/Los_Angeles");
});

test("an unsupported browser timezone falls back to labelled UTC, not device time", () => {
  const times = weeklyTimes("Unsupported/Time_Zone", "en-US");
  assert.equal(times.timeZone, "UTC");
  assert.match(times.format("2026-12-02T10:00:00Z"), /10:00\s+AM UTC/);
  assert.equal(times.format("invalid"), "Time unavailable");
});
