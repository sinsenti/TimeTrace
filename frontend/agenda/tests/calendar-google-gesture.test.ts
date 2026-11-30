import assert from "node:assert/strict";
import test from "node:test";
import type { CalendarEntry } from "../src/calendar/data.ts";
import { needsGoogleEdit } from "../src/calendar/google-gesture.ts";
import type { Publication } from "../src/google/api.ts";

const plan = { kind: "scheduled_session", id: "local-plan" } as CalendarEntry;
const link = { id: "publication", plan_id: "local-plan", state: "published" } as Publication;

test("provider-backed and published plans never get native Calendar move or resize", () => {
  assert.equal(needsGoogleEdit({ ...plan, provider_backed: true } as CalendarEntry, false, []), true);
  assert.equal(needsGoogleEdit(plan, true, [link]), true);
  assert.equal(needsGoogleEdit(plan, true, [{ ...link, state: "detached" }]), false);
  assert.equal(needsGoogleEdit(plan, false), false);
});

test("loading publications and linked recurring projections fail closed", () => {
  const occurrence = { ...plan, id: "virt:series:stamp", is_virtual: true, series_task_id: "series" } as CalendarEntry;
  assert.equal(needsGoogleEdit(plan, true), true);
  assert.equal(needsGoogleEdit(occurrence, true, [{ ...link, series_task_id: "series" }]), true);
  assert.equal(needsGoogleEdit(occurrence, true, [{ ...link, series_task_id: "other" }]), false);
});
