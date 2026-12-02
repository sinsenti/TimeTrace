import assert from "node:assert/strict";
import test from "node:test";

async function capabilities(workspace: string | null, management: string | null) {
  globalThis.document = {
    querySelector(selector: string) {
      const value = selector.includes('name="timetrace-workspace"') ? workspace : management;
      return value === null ? null : { getAttribute: () => value };
    },
  } as unknown as Document;
  return import(`../src/hosted-workspace.ts?workspace=${workspace}&management=${management}`);
}

test("hosted task management is an additive capability, not a local fallback", async () => {
  const local = await capabilities(null, null);
  assert.equal(local.hostedTaskWorkspace, false);
  assert.equal(local.taskManagementAvailable, true);
  const original = await capabilities("hosted-task-create-read", null);
  assert.equal(original.hostedTaskWorkspace, true);
  assert.equal(original.taskManagementAvailable, false);
  const managed = await capabilities("hosted-task-create-read", "enabled");
  assert.equal(managed.hostedTaskWorkspace, true);
  assert.equal(managed.hostedTaskManagement, true);
  assert.equal(managed.taskManagementAvailable, true);
  const integrated = await capabilities("hosted-native-plans", "enabled");
  assert.equal(integrated.hostedNativePlanning, true);
  assert.equal(integrated.taskManagementAvailable, true);
  const unknown = await capabilities("unknown", "enabled");
  assert.equal(unknown.hostedTaskWorkspace, true);
  assert.equal(unknown.taskManagementAvailable, false);
});
