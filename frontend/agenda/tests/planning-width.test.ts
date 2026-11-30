import assert from "node:assert/strict";
import test from "node:test";
import { planningMaxWidth, planningWidth } from "../src/calendar/planning-width.ts";

test("Calendar restores a valid stored rail width and falls back for invalid values", () => {
  assert.equal(planningWidth(390), 390);
  assert.equal(planningWidth(NaN), 256);
  assert.equal(planningWidth(15), 160);
});

test("Calendar clamps the visible rail but can retain a wider preference", () => {
  const saved = 580;
  assert.equal(planningWidth(saved, planningMaxWidth(820)), 451);
  assert.equal(planningWidth(saved, planningMaxWidth(1440)), saved);
  assert.equal(planningMaxWidth(320), 160);
  assert.equal(planningMaxWidth(2400), 640);
});
