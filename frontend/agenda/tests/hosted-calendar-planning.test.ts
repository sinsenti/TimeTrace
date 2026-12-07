import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const origin = "http://localhost";
let respond: (request: Request) => Response;
globalThis.window = { location: { origin }, fetch: async (request: Request) => respond(request) } as unknown as Window & typeof globalThis;
globalThis.document = { querySelector: () => ({ getAttribute: () => "hosted-native-plans" }) } as unknown as Document;
const safety = { read: () => null, pending: () => false, begin: () => ({ raw: "attempt" }), settle() {}, clear() {}, acknowledges: () => true, rejected: () => true };
Object.assign(globalThis, { planCreateSafety: safety });
const bundle = await build({ entryPoints: [new URL("../src/calendar/planning-api.ts", import.meta.url).pathname],
  bundle: true, write: false, format: "esm", platform: "browser" });
const { schedulePlanningTask } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
const task = { id: "task-1", status: "To Do", status_id: "todo", tags: "#coast" };
const interval = { start_time: "2090-05-04T09:00:00Z", end_time: "2090-05-04T09:30:00Z" };
const plan = { ...interval, original_start: interval.start_time, original_end: interval.end_time,
  id: "plan-1", kind: "scheduled_session", is_virtual: false, revision: 1 };

const revision = `"${"a".repeat(64)}"`;
for (const mode of ["acknowledged", "missing-revision", "missing-status-revision", "unrecognized-revision",
  "different-revision", "failed-read", "stale", "changed-task"] as const) {
  test(`hosted planning slot preserves its saved plan with ${mode} status update`, async () => {
    const writes: Request[] = [];
    respond = request => {
      const path = new URL(request.url).pathname;
      if (request.method !== "GET") writes.push(request);
      if (path === "/scheduled-sessions") return Response.json(plan, { status: 201 });
      const supplied = mode === "unrecognized-revision" ? '"opaque"' : revision;
      if (path === "/api/tasks/statuses") return Response.json([{ name: "Scheduled", is_completed: false }],
        { headers: mode === "missing-status-revision" ? {} : { ETag: mode === "acknowledged" ? `W/${supplied}` : supplied } });
      if (request.method === "GET") {
        if (mode === "failed-read") throw Error("Synthetic interrupted task read");
        const exact = mode === "different-revision" ? `"${"b".repeat(64)}"` : supplied;
        return Response.json(mode === "changed-task" ? { ...task, status: "Investigate" } : task,
          { headers: mode === "missing-revision" ? {} : { ETag: exact } });
      }
      assert.equal(request.headers.get("if-match"), revision);
      return mode === "stale" ? Response.json({ detail: "Changed workspace" }, { status: 409 })
        : Response.json({ ...task, status: "Scheduled" });
    };
    const result = await schedulePlanningTask(task, interval);
    assert.deepEqual(result.plan, plan);
    assert.equal(writes.filter(request => request.method === "POST").length, 1);
    assert.equal(writes.filter(request => request.method === "PUT").length,
      ["acknowledged", "stale"].includes(mode) ? 1 : 0);
    assert.match(result.outcome, mode === "acknowledged" ? /updated to Scheduled/ : /not updated|not overwritten/);
  });
}

const stored = new Map<string, string>();
Object.assign(globalThis, { sessionStorage: {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => stored.set(key, value),
  removeItem: (key: string) => stored.delete(key),
} });
const api = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

test("hosted rail task creation consumes only its exact acknowledgment", async () => {
  stored.clear();
  respond = request => {
    assert.equal(request.method, "POST");
    assert.equal(new URL(request.url).pathname, "/api/tasks");
    assert.ok(api.readTaskHold());
    return Response.json({ id: "created-task", title: "Coast", category: "study", tags: "#coast" }, { status: 201 });
  };
  assert.equal((await api.createPlanningTask({ title: "Coast" })).id, "created-task");
  assert.equal(api.readTaskHold(), null);
});

test("an uncertain hosted rail task creation retains its hold and cannot be replayed", async () => {
  stored.clear();
  let posts = 0;
  respond = () => { posts++; throw Error("Synthetic lost acknowledgment"); };
  await assert.rejects(api.createPlanningTask({ title: "Coast" }));
  assert.equal(api.readTaskHold()?.title, "Coast");
  await assert.rejects(api.createPlanningTask({ title: "Coast" }), /unconfirmed task/);
  assert.equal(posts, 1);
  stored.clear();
});
