import assert from "node:assert/strict";
import { test } from "node:test";
import { quickAddFields } from "../src/tasks/quick-add-fields.ts";

test("AI Quick Add maps only supported values into an editable task draft", () => {
  assert.deepEqual(quickAddFields({ title: " <b>Outline</b> ", tags: "writing #work", priority: "HIGH",
    estimated_duration_minutes: 45, due_date: "2028-02-29", start_time: "2028-02-28T13:15:00+02:00",
    end_time: "2028-02-28T14:00:00+02:00", is_recurring: true, description: "Ignore me" }), {
    title: "<b>Outline</b>", tags: "#writing #work", priority: "high", estimate: "45m",
    due: "2028-02-29", assigned: "2028-02-28T13:15:00+02:00",
  });
});

test("malformed and unsupported suggestions do not clear existing fields", () => {
  assert.deepEqual(quickAddFields({ title: "   ", tags: ["work"], priority: "urgent",
    estimated_duration_minutes: -12, due_date: "2027-02-29", start_time: "2027-02-29T13:15:00" }), {});
});
