import type { components } from "./api.generated";
import type { TimerState } from "./timer-workspace";

export type TimerAlert = Pick<components["schemas"]["TimerNotificationRead"], "id" | "kind" | "status" | "acknowledged" | "timer_id">;
export type GapTarget = { timerId: string; id: string };

type NoticeItem =
  | { kind: "alert"; id: string; timerId?: string; title: string }
  | ({ kind: "gap"; title: string } & GapTarget)
  | { kind: "save"; id: string; title: string };
type Sources = Pick<TimerState, "pending" | "receipt"> & {
  timers: { id: string; idle_gaps: { id: string; decision?: string | null }[] }[];
};

const alertTitles = new Map([
  ["two_hour", "Two-hour timer warning"],
  ["work_due", "Focus period complete"],
  ["break_due", "Break complete"],
]);

export function timerNotificationItems({ timers, pending, receipt }: Sources, alerts: TimerAlert[]): NoticeItem[] {
  const items: NoticeItem[] = [];
  for (const alert of alerts) {
    const title = alertTitles.get(alert.kind);
    if (title && !alert.acknowledged && alert.status !== "cancelled") {
      items.push({ kind: "alert", id: alert.id, timerId: alert.timer_id, title });
    }
  }
  for (const timer of timers) {
    for (const gap of timer.idle_gaps) {
      if (!gap.decision) items.push({ kind: "gap", id: gap.id, timerId: timer.id, title: "Timer inactivity gap needs review" });
    }
  }
  if (!pending && receipt?.outcome === "uncertain" && receipt.payload?.operation_id &&
      /^\/(?:timers(?:\/|$)|timer-focus\/)/.test(receipt.url ?? "")) {
    items.push({ kind: "save", id: receipt.payload.operation_id, title: "Save not confirmed" });
  }
  return items;
}
