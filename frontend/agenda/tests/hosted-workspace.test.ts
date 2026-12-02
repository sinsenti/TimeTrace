import assert from "node:assert/strict";
import test from "node:test";

for (const [name, content, expected] of [
  ["ordinary unmarked SQLite document", undefined, false],
  ["known hosted shell", "hosted-native-plans", true],
  ["unknown marked shell", "unsupported-capability", true],
  ["marked shell missing content", null, true],
] as const) {
  test(`${name} selects the correct bootstrap boundary`, async () => {
    globalThis.document = {
      querySelector: (selector: string) => selector === 'meta[name="timetrace-workspace"]' && content !== undefined
        ? { getAttribute: () => content } : null,
    };
    try {
      const workspace = await import(`../src/hosted-workspace.ts?case=${encodeURIComponent(name)}`);
      assert.equal(workspace.hostedWorkspace, expected);
      assert.equal(workspace.hostedNativePlanning, content === "hosted-native-plans");
    } finally {
      delete globalThis.document;
    }
  });
}
