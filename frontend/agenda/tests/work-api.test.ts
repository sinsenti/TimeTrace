import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkApi } from "../src/work-api.ts";

const draft = {
  start_time: "2025-08-01T08:00:00Z", end_time: "2025-08-01T08:20:00Z",
  task_id: null, notes: "Reviewed an essay",
};
const saved = { ...draft, id: "saved-work", revision: 1, kind: "recorded_work", provenance: "manual",
  scheduled_session_id: null };
const json = (value: unknown, status = 200) => Response.json(value, { status });

function fixture(respond: (request: Request) => Promise<Response>) {
  const entries = new Map<string, string>();
  const storage = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  };
  const create = () => createWorkApi("http://localhost", respond, () => storage);
  return { create, entries, storage };
}

test("a lost manual save reply blocks new entries across reload, then recovers using only the original receipt", async () => {
  const requests: string[] = [];
  const { create } = fixture(async (request) => {
    const path = new URL(request.url).pathname;
    requests.push(`${request.method} ${path}`);
    if (path === "/recorded-work") {
      assert.deepEqual(await request.json(), {
        ...draft, consent_token: "f".repeat(64), operation_id: "one", acknowledge_existing_work: true,
      });
      throw new TypeError("response lost after commit");
    }
    return json({ operation_id: "recorded-work:one", status: "finalized", result: saved });
  });
  const approval = { ...draft, consent_token: "f".repeat(64), operation_id: "one", acknowledge_existing_work: true };
  await assert.rejects(create().record(approval));
  const reloaded = create();
  await assert.rejects(reloaded.record({ ...approval, operation_id: "two" }), /previous|pending/i);
  assert.deepEqual(await reloaded.recoverRecording(), saved);
  assert.equal(reloaded.recordingAttempt(), null);
  assert.deepEqual(requests, ["POST /recorded-work", "GET /operations/recorded-work%3Aone"]);
});

test("old recordings can be inspected and released without replaying a write", async () => {
  const calls: string[] = [];
  const { create, storage } = fixture(async request => {
    const url = new URL(request.url);
    calls.push(request.method);
    assert.equal(url.pathname, "/agenda");
    assert.equal(url.searchParams.get("start"), draft.start_time);
    assert.equal(url.searchParams.get("end"), "2025-08-01T08:01:00.000Z");
    const overlap = { ...saved, id: "earlier-work", start_time: "2025-08-01T07:50:00Z" };
    return json({ items: [saved, overlap, { id: "plan", kind: "scheduled_session" }] });
  });
  const key = "timetrace_manual_work_attempt";
  const old = JSON.stringify({ payload: draft });
  storage.setItem(key, old);
  const api = create();
  const review = await api.inspectOldRecording();
  assert.deepEqual(review?.candidates, [saved]);
  assert.equal(storage.getItem(key), old);
  const newer = JSON.stringify({ payload: { ...draft, operation_id: "newer" } });
  storage.setItem(key, newer);
  assert.equal(review?.release(), false);
  assert.equal(storage.getItem(key), newer);
  assert.equal(await api.inspectOldRecording(), null);
  storage.setItem(key, old);
  assert.equal((await api.inspectOldRecording())?.release(), true);
  assert.equal(api.recordingAttempt(), null);
  assert.deepEqual(calls, ["GET", "GET"]);
});

test("record and publish journals the exact destination and recovers only native work after a lost reply", async () => {
  const requests: string[] = [];
  const approval = { ...draft, operation_id: "publish-one", consent_token: "a".repeat(64), acknowledge_existing_work: false };
  const { create } = fixture(async request => {
    const path = new URL(request.url).pathname;
    requests.push(`${request.method} ${path}`);
    if (request.method === "POST") {
      assert.equal(path, "/google-calendar/record-and-publish");
      assert.deepEqual(await request.json(), { ...approval, publication_destination_id: "owned-role", publication_consent: true });
      throw new TypeError("response lost");
    }
    return json({ operation_id: "recorded-work:publish-one", status: "finalized", result: saved });
  });
  await assert.rejects(create().record(approval, { destinationId: "owned-role" }));
  const api = create();
  assert.match(JSON.stringify(api.recordingAttempt()), /"publication_destination_id":"owned-role"/);
  assert.deepEqual(await api.recoverRecording(), saved);
  assert.deepEqual(requests, ["POST /google-calendar/record-and-publish", "GET /operations/recorded-work%3Apublish-one"]);
});

test("successful local save remains a success when publication cannot queue", async () => {
  const { create } = fixture(async () => json({ work: saved, publication: null, publication_error: "google_destination" }, 201));
  const api = create();
  const result = await api.record({ ...draft, operation_id: "saved-only", consent_token: "b".repeat(64), acknowledge_existing_work: false }, { destinationId: "old-role" });
  assert.equal(result.id, saved.id);
  assert.equal(result.publicationMessage, "No Google upload was queued.");
  assert.equal(api.recordingAttempt(), null);
});

test("stale recording approval is rejected and a fresh review is read-only and excludes old consent", async () => {
  const fresh = { consent_token: "c".repeat(64), duplicate_warning: true, existing_work: [saved], plan: null,
    start_time: draft.start_time, end_time: draft.end_time };
  const { create } = fixture(async (request) => {
    if (new URL(request.url).pathname.endsWith("/preview")) {
      assert.deepEqual(await request.json(), { ...draft, acknowledge_existing_work: false });
      return json(fresh);
    }
    return json({ code: "recording_preview_stale", detail: "Recording context changed; preview again." }, 409);
  });
  const api = create();
  await assert.rejects(api.record({ ...draft, operation_id: "stale", consent_token: "0".repeat(64),
    acknowledge_existing_work: false }), { status: 409, code: "recording_preview_stale" });
  assert.equal(api.recordingAttempt(), null);
  assert.deepEqual(await api.previewRecording(draft), fresh);
});

test("unavailable safety storage prevents a manual recording from reaching HTTP", async () => {
  let contacted = false;
  const api = createWorkApi("http://localhost", async () => {
    contacted = true;
    return json(saved, 201);
  }, () => { throw new Error("storage denied"); });
  await assert.rejects(api.record({ ...draft, operation_id: "blocked", consent_token: "0".repeat(64),
    acknowledge_existing_work: false }), /storage denied/);
  assert.equal(contacted, false);
});

test("saved note and whole-entry deletion target the exact reviewed work revision", async () => {
  const original = { ...saved, id: "actual-2", revision: 7 };
  const api = fixture(async (request) => {
    const { pathname, search } = new URL(request.url);
    if (request.method === "PATCH") {
      assert.equal(pathname, "/recorded-work/actual-2/note");
      assert.deepEqual(await request.json(), { expected_revision: 7, notes: "Revised note" });
      return json({ ...original, revision: 8, notes: "Revised note" });
    }
    if (request.method === "DELETE") {
      assert.equal(pathname + search, "/recorded-work/actual-2?expected_revision=7");
      return json({ detail: "Recorded work changed. Review again.", code: "stale_work" }, 409);
    }
    assert.equal(pathname, "/recorded-work/actual-2");
    return json({ ...original, revision: 8, notes: "Revised note" });
  }).create();
  assert.equal((await api.saveNote(original.id, original.revision, "Revised note")).notes, "Revised note");
  await assert.rejects(api.remove(original.id, original.revision), { status: 409 });
  assert.equal((await api.readWork(original.id)).revision, 8);
});

test("exact work reads preserve identity and timestamps, reject malformed intervals, and never write", async () => {
  const requests: Request[] = [];
  let response: unknown = saved;
  const api = fixture(async request => {
    requests.push(request);
    return json(response);
  }).create();
  const controller = new AbortController();
  assert.deepEqual(await api.readWork(saved.id, controller.signal), saved);
  for (const patch of [
    { id: "unrelated" }, { kind: "scheduled_session" }, { revision: 0 },
    { start_time: "invalid" }, { end_time: null }, { end_time: draft.start_time },
    { provenance: "inferred" }, { task_id: {} }, { scheduled_session_id: 1 }, { notes: {} },
  ]) {
    response = { ...saved, ...patch };
    await assert.rejects(api.readWork(saved.id), /Invalid recorded work response/);
  }
  assert.ok(requests.every(request => request.method === "GET" &&
    new URL(request.url).pathname === "/recorded-work/saved-work" && request.cache === "no-store"));
});
