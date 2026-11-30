import assert from "node:assert/strict";
import { test } from "node:test";
import { displayTaskDue, parseTaskDue } from "../src/task-due.ts";

process.env.TZ = "America/Los_Angeles";

test("task due time round trips as the same local wall time", () => {
  assert.equal(parseTaskDue("2026-07-01 10:01"), "2026-07-01T17:01:00.000Z");
  assert.equal(displayTaskDue("2026-07-01T17:01:00+00:00"), "2026-07-01 10:01");
  assert.equal(parseTaskDue("2026-07-01"), "2026-07-01T23:59:00");
  assert.equal(displayTaskDue("2026-07-01T23:59:00+00:00"), "2026-07-01");
});

test("task due time does not guess a DST gap or repeated hour", () => {
  assert.throws(() => parseTaskDue("2026-03-08 02:30"), /valid local/);
  assert.throws(() => parseTaskDue("2026-11-01 01:30"), /occurs twice/);
  assert.equal(parseTaskDue("2026-11-01 01:30-08:00"), "2026-11-01T09:30:00.000Z");
});
