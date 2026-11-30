import assert from "node:assert/strict";
import test from "node:test";
import { needsCalendarRecordingReview } from "../src/calendar/recording-review.ts";

const clean = { duplicate_warning: false, existing_work: [], plan: null };

test("Calendar saves a clean local recording without an extra confirmation", () => {
  assert.equal(needsCalendarRecordingReview(clean), false);
});

test("Calendar keeps overlap, plan attachment and publication review explicit", () => {
  assert.equal(needsCalendarRecordingReview({ ...clean, duplicate_warning: true }), true);
  assert.equal(needsCalendarRecordingReview({ ...clean, existing_work: [{ id: "other" }] }), true);
  assert.equal(needsCalendarRecordingReview({ ...clean, plan: { id: "plan" } }), true);
  assert.equal(needsCalendarRecordingReview(clean, true), true);
});
