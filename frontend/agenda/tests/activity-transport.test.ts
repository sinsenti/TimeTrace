import assert from "node:assert/strict";
import { test } from "node:test";

test("priority discovery forwards a literal task-tag query to FastAPI without changing untagged launcher reads", async () => {
  const requests: Request[] = [];
  const response = { suggestions: [] };
  const oldWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    location: { origin: "http://127.0.0.1:18202" },
    fetch: async (request: Request) => {
      requests.push(request);
      return Response.json(response);
    },
  } });
  try {
    const { timerTransport } = await import("../src/timer-transport.ts");
    const search = "/api/tasks/launcher?q=Orchid&include_completed=false&view=priority&priority=high&limit=20";
    assert.deepEqual(await timerTransport.get(search + "&tag_contains=work%25_%2Bdraft"), response);
    assert.deepEqual(await timerTransport.get(search), response);
    assert.deepEqual(requests.map(request => request.method), ["GET", "GET"]);
    const [tagged, untagged] = requests.map(request => new URL(request.url));
    assert.equal(tagged.pathname, "/api/tasks/launcher");
    assert.deepEqual(Object.fromEntries(tagged.searchParams), {
      q: "Orchid", limit: "20", view: "priority", priority: "high", include_completed: "false", tag_contains: "work%_+draft",
    });
    assert.equal(untagged.searchParams.has("tag_contains"), false);
  } finally {
    if (oldWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else Object.defineProperty(globalThis, "window", { configurable: true, value: oldWindow });
  }
});
