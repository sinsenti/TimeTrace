import test from "node:test";
import assert from "node:assert/strict";
import { taskDetailContext, taskDetailHref } from "../src/task-detail/context.ts";

const origin = "http://127.0.0.1:18233";
const task = "0196f000-0000-7000-a000-000000000001";

test("exact task handoff retains a full source context and the current task identity", () => {
  const source = "/calendar-preview?date=2001-02-03&view=timeGridDay&entry=virt%3Aexample#calendar-entry";
  assert.deepEqual(taskDetailContext(origin + taskDetailHref(task, source)), {
    id: task, fallback: `/tasks-detail/${task}`, returnTo: source,
  });
});

test("task detail will not use a return target that escapes the same daemon", () => {
  for (const external of ["//example.org", "/\\example.org", "/.//example.org", "https://example.org", "javascript:alert(1)"]) {
    assert.equal(taskDetailContext(origin + taskDetailHref(task, external)).returnTo, "/tasks", external);
  }
  assert.equal(taskDetailContext(origin + taskDetailHref("../dashboard")).id, null);
});
