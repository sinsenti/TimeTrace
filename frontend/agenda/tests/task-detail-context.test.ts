import test from "node:test";
import assert from "node:assert/strict";
import { taskDetailContext, taskDetailHref } from "../src/task-detail/context.ts";
import { taskDetailsFromBoard } from "../src/tasks/model.ts";

const origin = "http://127.0.0.1:18233";
const task = "0196f000-0000-7000-a000-000000000001";

test("exact task handoff retains a full source context and the current task identity", () => {
  const source = "/calendar-preview?date=2001-02-03&view=timeGridDay&entry=virt%3Aexample#calendar-entry";
  assert.deepEqual(taskDetailContext(origin + taskDetailHref(task, source)), {
    id: task, fallback: `/tasks-detail/${task}`, returnTo: source,
  });
});

test("board details retain the exact task, view and literal search on return", () => {
  const q = "Field notes & #été + ?";
  for (const view of ["kanban", "grouped", "outline"] as const) {
    const context = taskDetailContext(origin + taskDetailsFromBoard(task, { view, q }));
    const destination = new URL(context.returnTo, origin);
    assert.equal(context.id, task);
    assert.equal(context.fallback, `/tasks-detail/${task}`);
    assert.equal(destination.pathname, "/tasks-preview");
    assert.deepEqual([...destination.searchParams], [["view", view], ["q", q]]);
  }
});

test("returning to Revision restores the task or the exact interval that opened details", () => {
  const day = "/revision-preview?date=2000-10-29";
  for (const source of [`${day}&tab=tasks&task=${task}`, `${day}&tab=sessions&session=entry-id`]) {
    assert.equal(taskDetailContext(origin + taskDetailHref(task, source)).returnTo, source);
  }
});

test("Weekly task and goal links retain the exact week, view and context epoch", () => {
  const source = "/weekly-review-preview?week_start=2026-01-05&view=C&context_revision=4";
  assert.equal(taskDetailContext(origin + taskDetailHref(task, source)).returnTo, source);
});

test("task detail accepts only supported navigation sources", () => {
  for (const external of ["//example.org", "/\\example.org", "/.//example.org", "https://example.org", "javascript:alert(1)", "/settings", "/api/tasks", "/task-detail-preview"]) {
    assert.equal(taskDetailContext(origin + taskDetailHref(task, external)).returnTo, "/tasks", external);
  }
  assert.equal(taskDetailContext(origin + taskDetailHref("../dashboard")).id, null);
});
