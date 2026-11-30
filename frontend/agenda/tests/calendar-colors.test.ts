import { strict as assert } from "node:assert";
import { test } from "node:test";
import { taskHue, taskInk } from "../src/calendar/colors.ts";

const palette = ["#7c3aed", "#2563eb", "#059669", "#d97706"];

test("Calendar preserves explicit task paint and uses the current seeded id hue for auto", () => {
  assert.equal(taskHue("task-3", "#ABC", palette, 2), "#ABC");
  assert.equal(taskHue("task-3", "auto", palette, 0), "#d97706");
  assert.equal(taskHue("task-3", "auto", palette, 2), "#059669");
  assert.equal(taskHue("task-3", "#bad-value", palette, 2), undefined);
});

test("Calendar chooses contrasting card and event ink for both short and long hex paint", () => {
  assert.equal(taskInk("#fff"), "#111827");
  assert.equal(taskInk("#000"), "#ffffff");
  assert.equal(taskInk("#b45309"), "#ffffff");
  assert.equal(taskInk("#ea580c"), "#111827");
});
