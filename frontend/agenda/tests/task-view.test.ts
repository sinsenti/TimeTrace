import assert from "node:assert/strict";
import test from "node:test";
import { taskBoardHref, taskDetailsFromBoard, viewContext } from "../src/tasks/model.ts";

function context({ raw = null, narrow = true, search = "", blocked = false }: {
  raw?: string | null; narrow?: boolean; search?: string; blocked?: boolean;
} = {}) {
  const originals = Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis, {
    location: { search },
    localStorage: { getItem(key: string) {
      assert.equal(key, "timetrace_user_settings");
      if (blocked) throw new Error("Storage blocked");
      return raw;
    } },
    getUserSettings: () => {
      try {
        const saved = JSON.parse(raw ?? "{}");
        return { taskView: ["kanban", "grouped", "outline"].includes(saved?.taskView) ? saved.taskView : "kanban" };
      } catch { return { taskView: "kanban" }; }
    },
    matchMedia: (query: string) => {
      assert.equal(query, "(width < 50rem)");
      return { matches: narrow };
    },
  });
  try { return viewContext(); }
  finally {
    for (const key of ["location", "localStorage", "getUserSettings", "matchMedia"]) {
      if (originals[key]) Object.defineProperty(globalThis, key, originals[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
}

test("unconfigured narrow Tasks uses Grouped without changing the desktop Kanban default", () => {
  assert.equal(context().view, "grouped");
  assert.equal(context({ raw: '{"appearance":"dark"}' }).view, "grouped");
  assert.equal(context({ narrow: false }).view, "kanban");
});

test("every saved Tasks view wins on both narrow and wide screens", () => {
  for (const view of ["kanban", "grouped", "outline"]) {
    for (const narrow of [true, false]) {
      assert.equal(context({ raw: JSON.stringify({ taskView: view }), narrow }).view, view);
    }
  }
});

test("explicit Tasks route view wins over browser preference and narrow fallback", () => {
  for (const view of ["kanban", "grouped", "outline"]) {
    assert.equal(context({ search: `?view=${view}` }).view, view);
    assert.equal(context({ raw: '{"taskView":"outline"}', search: `?view=${view}` }).view, view);
  }
  assert.equal(context({ search: "?view=invalid" }).view, "grouped");
});

test("unknown or blocked preferences are not treated as an unconfigured browser", () => {
  for (const raw of ["bad JSON", "null", "[]", '"kanban"', '{"taskView":null}', '{"taskView":"obsolete"}']) {
    assert.equal(context({ raw }).view, "kanban");
  }
  assert.equal(context({ blocked: true }).view, "kanban");
});

test("narrow fallback retains search and exact inspector/Task details return context", () => {
  const id = "019f0000-0000-7000-8000-000000000134";
  const value = context({ search: `?q=notes&selected=${id}` });
  assert.deepEqual(value, { view: "grouped", q: "notes", selected: id });
  const path = taskBoardHref("/tasks-preview", value);
  assert.equal(path, `/tasks-preview?view=grouped&q=notes&selected=${id}`);
  const details = new URL(taskDetailsFromBoard(id, value), "http://localhost");
  assert.equal(details.searchParams.get("task"), id);
  assert.equal(details.searchParams.get("return"), path);
});
