import { useLayoutEffect, useRef, useState } from "react";
import { readHostedEntry } from "../hosted-entry";
import { unconfirmed, type Plan } from "../plan-api";
import type { PlanEditProposal } from "../plan-edit";
import { usePlanDepartureGuard } from "../plan-shared";
import { planInterval } from "../plan-times";
import { entryTitle, type CalendarEntry, type CalendarTitles } from "./data";
import type { WriteReview } from "./review-attempt";
import { entryIdentity, requiresCalendarWriteReview, updateSchedule } from "./mutations";
import type { CalendarEventGestures } from "./schedule";

function nativePlan(row: CalendarEntry | null): row is Plan {
  return row?.kind === "scheduled_session" && !("provider_backed" in row);
}

function samePlan(seen: Plan, exact: Plan) {
  return exact.id === seen.id && exact.start_time === seen.start_time && exact.end_time === seen.end_time &&
    exact.series_task_id === seen.series_task_id && exact.occurrence_start === seen.occurrence_start &&
    (seen.is_virtual ? exact.is_virtual && Boolean(exact.projection_revision) && exact.projection_revision === seen.projection_revision
      : !exact.is_virtual && exact.revision === seen.revision);
}

export type HostedGestureDraft = {
  plan: Plan; launcher: HTMLElement; title: string; proposal: PlanEditProposal;
};

// Grid rows identify what the pointer saw; only the exact read can authorize an intent.
export function useHostedCalendarGesture({ blocked, owner, titles, open, refresh, notify }: {
  blocked: boolean; owner: string; titles: CalendarTitles;
  open: (draft: HostedGestureDraft) => void; refresh: () => void; notify: (message: string) => void;
}) {
  const read = useRef<AbortController | null>(null);
  const [reading, setReading] = useState(false);
  const [writing, setWriting] = useState<Plan>();
  const [review, setReview] = useState<WriteReview>();
  usePlanDepartureGuard(Boolean(writing));
  useLayoutEffect(() => () => read.current?.abort(), [owner, blocked]);

  async function resize(plan: Plan, end: string) {
    setWriting(plan);
    try {
      await updateSchedule(plan, plan.start_time, end, "only_this");
      notify("Current schedule saved.");
      refresh();
    } catch (failure) {
      if (requiresCalendarWriteReview(failure)) {
        setReview({ row: plan, message: unconfirmed(failure) ? "Resize not confirmed." : (failure as Error).message,
          attempt: `Resize: ${planInterval(plan.start_time, end)}.` });
        notify("");
      } else notify((failure as Error).message);
    } finally { setWriting(undefined); }
  }
  const gestures: CalendarEventGestures = {
    allows: row => !blocked && !reading && !writing && !review && nativePlan(row),
    canRemove: () => false,
    remove: () => {},
    async edit(row, launcher, proposal, gesture) {
      if (read.current || blocked || writing || review || !nativePlan(row) || !proposal.end) return;
      if (gesture === "resize" && proposal.start !== row.start_time) return;
      const target = location.href;
      const controller = read.current = new AbortController();
      const ownsEditor = () => !controller.signal.aborted && target === location.href && !document.querySelector("dialog:modal");
      setReading(true);
      try {
        const exact = await readHostedEntry(JSON.stringify([row.id, row.kind]), controller.signal);
        if (!ownsEditor()) return;
        if (!nativePlan(exact) || !samePlan(row, exact)) {
          notify("The selected schedule changed. Nothing was saved. Review the current block before trying again.");
          refresh();
          return;
        }
        if (gesture === "resize" && !exact.is_virtual && !exact.series_task_id) {
          await resize(exact, proposal.end);
          return;
        }
        open({ plan: exact, launcher, title: entryTitle(exact, titles),
          proposal: { start: proposal.start, end: proposal.end, requireResizeScope: gesture === "resize" } });
      } catch {
        if (!ownsEditor()) return;
        notify("Could not verify the exact schedule. Nothing was saved. Refresh plans and try again.");
      } finally {
        read.current = null;
        setReading(false);
      }
    },
  };
  return { gestures, review, reviewed: () => { setReview(undefined); refresh(); },
    held(plan: Plan) {
      const target = writing ?? review?.row;
      return Boolean(target && entryIdentity(target) === entryIdentity(plan));
    },
  };
}
