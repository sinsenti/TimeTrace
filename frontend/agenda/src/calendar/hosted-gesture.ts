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

export type HostedGestureTarget = { plan: Plan; launcher: HTMLElement; title: string; owner: string };
export type HostedGestureDraft = HostedGestureTarget & { proposal: PlanEditProposal };

// Grid rows identify what the user saw; only the exact read can authorize an intent.
export function useHostedCalendarGesture({ blocked, owner, titles, open, openRemoval, refresh, notify }: {
  blocked: boolean; owner: string; titles: CalendarTitles;
  open: (draft: HostedGestureDraft) => void; openRemoval: (target: HostedGestureTarget) => void;
  refresh: () => void; notify: (message: string) => void;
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
  const allows = (row: CalendarEntry) => !blocked && !reading && !writing && !review && nativePlan(row);
  async function capture(row: CalendarEntry, launcher: HTMLElement, accept: (target: HostedGestureTarget) => void | Promise<void>) {
    if (read.current || !allows(row) || !nativePlan(row) || document.querySelector("dialog:modal")) return;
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
      await accept({ plan: exact, launcher, title: entryTitle(exact, titles), owner: target });
    } catch {
      if (!ownsEditor()) return;
      notify("Could not verify the exact schedule. Nothing was saved. Refresh plans and try again.");
    } finally {
      read.current = null;
      setReading(false);
    }
  }
  const gestures: CalendarEventGestures = {
    allows,
    canRemove: allows,
    remove: (row, launcher) => { void capture(row, launcher, openRemoval); },
    edit(row, launcher, proposal, gesture) {
      const { start, end } = proposal;
      if (!end || (gesture === "resize" && start !== row.start_time)) return;
      void capture(row, launcher, draft => {
        if (gesture === "resize" && !draft.plan.is_virtual && !draft.plan.series_task_id) {
          return resize(draft.plan, end);
        }
        open({ ...draft, proposal: { start, end, requireResizeScope: gesture === "resize" } });
      });
    },
  };
  return { gestures, capture, review, reviewed: () => { setReview(undefined); refresh(); },
    held(plan: Plan) {
      const target = writing ?? review?.row;
      return Boolean(target && entryIdentity(target) === entryIdentity(plan));
    },
  };
}
