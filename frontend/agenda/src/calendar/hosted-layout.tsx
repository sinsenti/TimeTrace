import { useCallback, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { type CalendarContext, type CalendarView } from "./context";
import type { CalendarTitles } from "./data";
import { CalendarPlanning, type PlanningDrop } from "./planning";
import { usePlanningResize } from "./planning-resize";
import { CalendarToolbar, useCalendarPhone } from "./toolbar";
import { CalendarTotals } from "./totals";
import type { SavedPlan } from "../plan-api";
import type { SlotRecordingSeed } from "../work-recording";

type Props = {
  calendar: boolean; context: CalendarContext; settings: ReturnType<typeof getUserSettings>;
  update: (context: CalendarContext, replace?: boolean) => void; controls: ReactNode; children: ReactNode;
  today: () => void; showDate: (date: string) => void; showView: (view: CalendarView) => void;
  version: number; newTaskRequest: number; saved: (plan?: SavedPlan, outcome?: string, owner?: CalendarContext) => void;
  recordingBlocked: boolean; canDrop: boolean; drop: RefObject<PlanningDrop | null>;
  totals: { readKey: string; titles: CalendarTitles };
  record: (seed: SlotRecordingSeed, launcher: HTMLButtonElement, dropped?: true) => void;
  rangeTools: ReactNode; rangeElement: RefObject<HTMLElement | null>;
};

// Presentation adapter only: the existing editors and exact-read recovery still own writes.
export function HostedPlanningLayout({ calendar, controls, children, ...props }: Props) {
  return calendar ? <HostedCalendarLayout {...props} controls={controls}>{children}</HostedCalendarLayout>
    : <>{controls}{children}</>;
}

function HostedCalendarLayout({ context, settings, update, controls, children, today, showDate, showView, version, newTaskRequest, saved, recordingBlocked, record, rangeTools, rangeElement, totals, canDrop, drop }: Omit<Props, "calendar">) {
  const resize = usePlanningResize();
  const totalsResize = usePlanningResize("right");
  const [totalsVisible, setTotalsVisible] = useState(settings.totalsVisible);
  const mobile = useCalendarPhone();
  const dateField = useRef<HTMLInputElement>(null), dateButton = useRef<HTMLButtonElement>(null);
  const dateControl = useCallback(() => dateButton.current ?? dateField.current, []);
  const [options, setOptions] = useState<HTMLElement>();
  const [optionsBody, setOptionsBody] = useState<HTMLDivElement | null>(null);
  const tasksRead = useCallback(() => {}, []);
  return <div className="calendar-workspace" ref={resize.workspace}
    style={{ "--planning-rail-width": `${resize.width}px` } as CSSProperties}>
    <CalendarPlanning context={context} colors={settings} settings={settings} tasksRead={tasksRead}
      taskVersion={version} newTaskRequest={newTaskRequest} canDrop={canDrop} drop={drop}
      updateFilters={planning => update({ ...context, planning }, true)} recordingBlocked={recordingBlocked}
      record={({ launcher, dropped }, seed) => record(seed, launcher, dropped)} planSaved={(owner, plan, outcome) => saved(plan, outcome, owner)} tasksChanged={() => saved()} />
    {resize.separator}
    <section ref={rangeElement} className="calendar-range" aria-labelledby="calendar-range" tabIndex={-1}>
      <CalendarToolbar {...{ context, showDate, showView, dateField, dateButton, dateControl, mobile, options, setOptions, setOptionsBody }}
        firstDay={settings.firstDayOfWeek} today={today} createControls={controls} />
      {optionsBody && createPortal(rangeTools, optionsBody)}
      <div className="calendar-results-layout" ref={totalsResize.workspace}
        style={{ "--calendar-totals-width": `${totalsResize.width}px` } as CSSProperties}>
        <CalendarTotals {...totals} context={context} visible={totalsVisible} visibilityChanged={setTotalsVisible}
          change={filter => update({ ...context, filter, entry: null })} />
        {totalsResize.separator}
        <div className="calendar-results-main">
          {!mobile && <div className="calendar-range-tools">{rangeTools}</div>}
          {children}
        </div>
      </div>
    </section>
  </div>;
}
