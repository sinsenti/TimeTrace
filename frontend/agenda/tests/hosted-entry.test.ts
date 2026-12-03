import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";

const origin = "http://localhost";
let respond: (request: Request) => Response;
globalThis.window = { location: { origin }, fetch: async (request: Request) => respond(request) } as unknown as Window & typeof globalThis;
// Use Vite's locked transformer for the production module's browser-only imports.
const bundle = await build({ entryPoints: [new URL("../src/hosted-entry.ts", import.meta.url).pathname],
  bundle: true, write: false, format: "esm", platform: "browser" });
const { readHostedEntry } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);
const signal = new AbortController().signal;
const legacy = { id: "legacy-id", kind: "legacy_uncertain", is_virtual: false, revision: 1,
  start_time: "2025-05-04T09:00:00.123456Z", end_time: null };

test("exact ordinary legacy selection works without a visible-range kind hint", async () => {
  const paths: string[] = [];
  respond = request => {
    paths.push(new URL(request.url).pathname);
    return Response.json(paths.length === 1 ? {} : legacy, { status: paths.length === 1 ? 404 : 200 });
  };
  assert.deepEqual(await readHostedEntry(JSON.stringify([legacy.id]), signal), legacy);
  assert.deepEqual(paths, ["/scheduled-sessions/legacy-id", "/agenda/legacy/legacy-id"]);
});

test("legacy recurrence anchor resolves its current occupant without changing identity", async () => {
  const paths: string[] = [];
  respond = request => { paths.push(new URL(request.url).pathname); return Response.json(legacy); };
  assert.deepEqual(await readHostedEntry(JSON.stringify(["virt:anchor"]), signal), legacy);
  assert.deepEqual(paths, ["/agenda/occurrences/virt%3Aanchor"]);
});

for (const status of [403, 409, 500]) test(`failed legacy read (${status}) never falls through to work`, async () => {
  const paths: string[] = [];
  respond = request => {
    paths.push(new URL(request.url).pathname);
    return Response.json({}, { status: paths.length === 1 ? 404 : status });
  };
  await assert.rejects(readHostedEntry(JSON.stringify([legacy.id]), signal));
  assert.deepEqual(paths, ["/scheduled-sessions/legacy-id", "/agenda/legacy/legacy-id"]);
});

test("malformed or mismatched legacy success is refused, not relabeled as work", async () => {
  for (const row of [{ ...legacy, id: "another" }, { ...legacy, kind: "recorded_work" }]) {
    const paths: string[] = [];
    respond = request => {
      paths.push(new URL(request.url).pathname);
      return Response.json(paths.length === 1 ? {} : row, { status: paths.length === 1 ? 404 : 200 });
    };
    await assert.rejects(readHostedEntry(JSON.stringify([legacy.id]), signal));
    assert.equal(paths.length, 2);
  }
});

test("only genuine absent plan and legacy reads may fall through to exact recorded work", async () => {
  const paths: string[] = [];
  const work = { ...legacy, kind: "recorded_work", provenance: "manual", scheduled_session_id: null,
    end_time: "2025-05-04T09:10:00.123456Z", task_id: null, notes: "Retained work" };
  respond = request => {
    paths.push(new URL(request.url).pathname);
    return Response.json(paths.length < 3 ? {} : work, { status: paths.length < 3 ? 404 : 200 });
  };
  assert.deepEqual(await readHostedEntry(JSON.stringify([legacy.id]), signal), work);
  assert.deepEqual(paths, ["/scheduled-sessions/legacy-id", "/agenda/legacy/legacy-id", "/recorded-work/legacy-id"]);
});
