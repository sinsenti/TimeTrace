import assert from "node:assert/strict";
import test from "node:test";
import { canAutoRemoveDroppedPlan } from "../src/calendar/drop-removal.ts";
import type { RemovalPreview } from "../src/plan-api.ts";

const start = "2092-07-14T08:30:00Z", end = "2092-07-14T09:00:00Z";
const plan = { is_virtual: false, revision: 3 };
const clean: RemovalPreview = {
  consent_token: "0".repeat(64),
  blocked: { remove_schedule: [], delete_everything: [], squeeze: ["No linked work."] },
  manifest: {
    plan: { id: "test-plan", start_time: start, end_time: end, original_start: start, original_end: end, revision: 3 },
    work: [], recurrence: [], lineage: [], ratings: [], drafts: [], unfinished_timers: [],
  },
};

test("only the same saved revision can be removed directly", () => {
  assert.equal(canAutoRemoveDroppedPlan(plan, clean), true);
  assert.equal(canAutoRemoveDroppedPlan({ is_virtual: false }, clean), false);
  assert.equal(canAutoRemoveDroppedPlan({ ...plan, revision: 2 }, clean), false);
  assert.equal(canAutoRemoveDroppedPlan({ ...plan, is_virtual: true }, clean), false);
  assert.equal(canAutoRemoveDroppedPlan({ ...plan, series_task_id: "series" }, clean), false);
});

test("linked work, dependencies, Google effects and blocked removals always require review", () => {
  for (const field of ["work", "recurrence", "lineage", "ratings", "drafts", "unfinished_timers", "google_work_publications"] as const) {
    assert.equal(canAutoRemoveDroppedPlan(plan, {
      ...clean, manifest: { ...clean.manifest, [field]: [{ id: "dependency", start_time: start, end_time: end }] },
    }), false, field);
  }
  assert.equal(canAutoRemoveDroppedPlan(plan, {
    ...clean, manifest: { ...clean.manifest, google_publication: { id: "pending-publication" } },
  }), false);
  assert.equal(canAutoRemoveDroppedPlan(plan, {
    ...clean, google_effect: { action: "remove_linked_plans_copy", calendar_name: "Demo", enabled: true },
  }), false);
  assert.equal(canAutoRemoveDroppedPlan(plan, {
    ...clean, blocked: { ...clean.blocked, remove_schedule: ["Recover pending timer."] },
  }), false);
});
