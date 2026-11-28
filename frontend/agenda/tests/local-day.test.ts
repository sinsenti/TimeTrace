import assert from "node:assert/strict";
import test from "node:test";
import { dayWindow, localDay, shiftDay } from "../src/local-day.ts";

process.env.TZ = "America/New_York";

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
