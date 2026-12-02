import assert from "node:assert/strict";
import { test } from "node:test";

test("hosted launcher searches the complete registry with exact identities and no invented ranking evidence", async () => {
  const requests: Request[] = [];
  const oldWindow = globalThis.window;
  const tasks = Array.from({ length: 205 }, (_, i) => ({
    id: `task-${String(i).padStart(3, "0")}`, title: `Other ${i}`, priority: "high", status: "To Do",
  }));
  tasks.push(
    { id: "exact-low", title: "Coast", priority: "low", status: "To Do" },
    { id: "exact-high-b", title: "Coast", priority: "high", status: "To Do" },
    { id: "exact-high-a", title: "Coast", priority: "high", status: "To Do" },
    { id: "prefix", title: "Coast survey", priority: "high", status: "To Do" },
    { id: "contains", title: "Survey coast", priority: "high", status: "To Do" },
    { id: "done", title: "Coast", priority: "high", status: "Archived" },
    { id: "literal", title: "100%_coast", priority: "low", status: "To Do" },
  );
  let unavailable = false;
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    location: { origin: "http://127.0.0.1:18144" },
    fetch: async (request: Request) => {
      requests.push(request);
      if (unavailable) return Response.json({ detail: "unavailable" }, { status: 503 });
      return Response.json(new URL(request.url).pathname.endsWith("/statuses")
        ? [{ name: "To Do", is_completed: false }, { name: "Archived", is_completed: true }]
        : tasks);
    },
  } });
  try {
    const { hostedTaskRegistryTransport: api } = await import("../src/hosted-task-registry.ts");
    const query = "/api/tasks/launcher?q=COAST&limit=20&include_completed=false";
    const found = await api.get(query);
    assert.deepEqual(found.suggestions.map(row => row.id), [
      "exact-high-a", "exact-high-b", "exact-low", "prefix", "contains", "literal",
    ]);
    assert.deepEqual(found.suggestions[0], {
      id: "exact-high-a", title: "Coast", priority: "high", completed: false, match_kind: "exact",
    });
    assert.equal(found.suggestions.some(row => "recorded_hours" in row || "scheduled_state" in row), false);
    const literal = await api.get("/api/tasks/launcher?q=100%25_&include_completed=true");
    assert.deepEqual(literal.suggestions.map(row => row.id), ["literal"]);
    const completed = await api.get(query.replace("false", "true"));
    assert.ok(completed.suggestions.some(row => row.id === "done" && row.completed));
    const bounded = await api.get("/api/tasks/launcher?q=&include_completed=false");
    assert.equal(bounded.suggestions.length, 20);
    for (const request of requests) {
      const url = new URL(request.url);
      assert.equal(request.method, "GET");
      assert.ok(["/api/tasks", "/api/tasks/statuses"].includes(url.pathname));
      if (url.pathname === "/api/tasks") assert.deepEqual(Object.fromEntries(url.searchParams), { status: "all" });
    }
    unavailable = true;
    await assert.rejects(api.get(query), /Task registry unavailable/);
  } finally {
    if (oldWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else Object.defineProperty(globalThis, "window", { configurable: true, value: oldWindow });
  }
});
