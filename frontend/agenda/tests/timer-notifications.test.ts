import assert from "node:assert/strict";
import { test } from "node:test";
import { timerNotificationItems } from "../src/timer-notification-items.ts";

test("only live, supported timer alerts contribute to Notifications", () => {
  const notice = (id: string, kind: string, status = "accepted", acknowledged = false) =>
    ({ id, kind, status, acknowledged, timer_id: "one" });
  const items = timerNotificationItems({ timers: [], pending: false, receipt: null }, [
    notice("a", "two_hour", "unknown"), notice("b", "work_due"), notice("c", "break_due", "pending"),
    notice("d", "two_hour", "accepted", true), notice("e", "work_due", "cancelled"), notice("f", "future_kind"),
  ]);
  assert.deepEqual(items.map(item => item.title), ["Two-hour timer warning", "Focus period complete", "Break complete"]);
});

test("gap notices identify the exact unresolved gap, not the selected timer", () => {
  const items = timerNotificationItems({ pending: false, receipt: null, timers: [
    { id: "first", idle_gaps: [{ id: "a", decision: null }, { id: "b", decision: "claim" }] },
    { id: "second", idle_gaps: [{ id: "c", decision: null }] },
  ] }, []);
  assert.deepEqual(items, [
    { kind: "gap", timerId: "first", id: "a", title: "Timer inactivity gap needs review" },
    { kind: "gap", timerId: "second", id: "c", title: "Timer inactivity gap needs review" },
  ]);
});

test("only a retained unconfirmed timer save needs attention", () => {
  const receipt = { outcome: "uncertain" as const, url: "/timers/one/note", payload: { operation_id: "original" } };
  const items = (outcome: typeof receipt | (Omit<typeof receipt, "outcome"> & { outcome: "acknowledged" }) | null, pending = false) =>
    timerNotificationItems({ timers: [], pending, receipt: outcome }, []);
  assert.deepEqual(items(receipt), [{ kind: "save", id: "original", title: "Save not confirmed" }]);
  assert.deepEqual(items(receipt, true), []);
  assert.deepEqual(items({ ...receipt, outcome: "acknowledged" }), []);
  assert.deepEqual(items(null), []);
  assert.deepEqual(items({ ...receipt, url: "/recorded-work/one/correction" }), []);
});
