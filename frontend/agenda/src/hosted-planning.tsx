import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { SavedWorkRecovery, WorkInspectorActions, WorkInspectorEditor, type WorkIntent } from "./work-inspector";
import { WorkInterval } from "./work-fields";
import { ActiveTimers } from "./active-timers";
import { TaskToTime } from "./task-to-time";
import { LocalEventList, useLocalEvents } from "./all-day-events";
import { HostedPlanningLayout } from "./calendar/hosted-layout";
import { CalendarFilters } from "./calendar/filters";
import { EntryDetailsDialog } from "./calendar/entry-details-dialog";
import { CalendarCursorStatus, CalendarGrid, CalendarList } from "./calendar/schedule";
import { useCalendarKeys, type Cursor } from "./calendar/keyboard";
import { calendarDraftForRange } from "./calendar/selection";
import { CalendarTimers } from "./calendar/timers";
import { useHostedCalendarGesture, type HostedGestureDraft, type HostedGestureTarget } from "./calendar/hosted-gesture";
import { ReviewAttempt } from "./calendar/review-attempt";
import { calendarReadKey, readCalendar } from "./calendar/data";
import { calendarContext, calendarHref, calendarRange, calendarSlotMinutes, matchesCalendarFilter, type CalendarView } from "./calendar/context";
import { localDay, parseLocalDay } from "./local-day";
import { LedgerEntries, rowTitle } from "./ledger";
import { readDay } from "./reads";
import { readHostedEntry } from "./hosted-entry";
import { type Plan } from "./plan-api";
import { PlanCreate, planCreatePending, type CreateDraftTask } from "./plan-create";
import { CalendarTaskCreator, type PlanningDrop } from "./calendar/planning";
import { planningStatuses } from "./calendar/planning-api";
import { PlanEdit } from "./plan-edit";
import { PlanRemoval } from "./plan-removal";
import { PlanRecovery, usePlanSafetyHold } from "./plan-confirmation";
import { planInterval } from "./plan-times";
import { PreviewNavigation } from "./preview-navigation";
import { pageHref, previewLinks, previewRoutes } from "./preview-routes";
import { useRead } from "./use-read";
import { ManualRecording, ManualRecordingRecovery, useAgendaWork, type SlotRecordingSeed } from "./work-recording";
import "./agenda-page.css";
import "./calendar/calendar.css";

type Mode = "agenda" | "calendar";
const entryHeading = () => document.getElementById("calendar-entry-title");

function HostedDraftTaskCreator({ draft: [launcher, attach], close, changed }: {
  draft: Parameters<CreateDraftTask>; close: () => void; changed: () => void;
}) {
  const { read } = useRead(planningStatuses, "calendar-draft");
  return <CalendarTaskCreator launcher={launcher} close={close} statuses={read.status === "ready" ? read.data : []}
    created={task => { if (task) attach(task); changed(); }} />;
}
// A capability-limited composition of the ordinary editors/grid/ledger, not another domain UI.
// As hosted capabilities land, converge this composition with the full page containers.
export function HostedPlanning({ mode }: { mode: Mode }) {
  const [workIntent, setWorkIntent] = useState<WorkIntent>();
  const [settings] = useState(getUserSettings);
  const [vim, setVim] = useState(settings.enableVimMotions);
  const [cursor, setCursor] = useState<Cursor>();
  const [newTaskRequest, requestTask] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const restoreGridFocus = useRef(false);
  const slotMinutes = calendarSlotMinutes(settings);
  const [context, setContext] = useState(() => calendarContext(location.search, settings));
  const [listLayout, setListLayout] = useState(false);
  const [scrollNow, recenter] = useState(0);
  const [scheduleNotice, setScheduleNotice] = useState("");
  const [slotRecording, setSlotRecording] = useState<{
    day: string; slot: SlotRecordingSeed; range?: true; dropped?: true; launcher?: HTMLElement;
  }>();
  const planningDrop = useRef<PlanningDrop>(null);
  const [version, setVersion] = useState(0);
  const work = useAgendaWork(context.date);
  const recordingSaved: typeof work.recordingSaved = row => {
    work.recordingSaved(row);
    setVersion(value => value + 1);
  };
  const [intent, setIntent] = useState<
    { action: "create"; launcher: HTMLElement; range?: { interval: { start: string; end: string }; owner: string } } |
    { action: "edit" | "remove"; launcher: HTMLButtonElement; plan: Plan; title: string } |
    ({ action: "exact-edit"; proposal?: HostedGestureDraft["proposal"] } & HostedGestureTarget) |
    ({ action: "exact-remove"; dropped: boolean } & HostedGestureTarget)
  >();
  const [nestedTask, setNestedTask] = useState<Parameters<CreateDraftTask>>();
  const launcher = useRef<HTMLButtonElement>(null);
  const createDraftTask: CreateDraftTask = (from, attach) => setNestedTask([from, attach]);
  const recordButton = useRef<HTMLButtonElement>(null);
  const timerIdle = useRef(false);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const calendarRangeElement = useRef<HTMLElement>(null);
  const rangeFocus = useCallback(() => calendarRangeElement.current?.querySelector<HTMLElement>(
    ".calendar-phone-date, .calendar-date-switch input",
  ) ?? calendarRangeElement.current, []);
  const slotLauncher = slotRecording?.launcher;
  const slotFocus = useCallback(() => slotLauncher?.isConnected && !slotLauncher.matches(":disabled") &&
    slotLauncher.getClientRects().length ? slotLauncher : rangeFocus(), [slotLauncher, rangeFocus]);
  const entryLauncher = useRef<{ id: string; node: HTMLElement }>(null);
  const previousEntry = useRef(context.entry);
  const closedEntry = useRef<string>(null);
  const isCalendar = mode === "calendar";
  const keyboard = isCalendar && vim && !listLayout;
  const range = calendarRange(context.date, mode === "agenda" ? "timeGridDay" : context.view, settings.firstDayOfWeek);
  const local = useLocalEvents(range.start, range.end);
  const windowRead = useRead(mode === "agenda" ? readDay : readCalendar,
    isCalendar ? calendarReadKey(range) : context.date, 0, version);
  const data = windowRead.read.status === "ready" ? windowRead.read.data : null;
  const selected = data?.items.find(row => row.id === context.entry);
  const exact = useRead(readHostedEntry, JSON.stringify([context.entry, selected?.kind, version]));
  const entry = exact.read.status === "ready" ? exact.read.data : null;
  const selectedWork = entry?.kind === "recorded_work" ? entry : null;
  const legacy = entry?.kind === "legacy_uncertain" ? entry : null;
  useEffect(() => {
    if (mode !== "calendar") return;
    const restore = () => {
      setCursor(undefined);
      restoreGridFocus.current = false;
      setContext(calendarContext(location.search, getUserSettings()));
    };
    const preferenceChanged = () => {
      const enabled = getUserSettings().enableVimMotions;
      setVim(enabled);
      if (!enabled) setCursor(undefined);
    };
    window.addEventListener("popstate", restore);
    window.addEventListener("storage", preferenceChanged);
    window.addEventListener("pageshow", preferenceChanged);
    return () => {
      window.removeEventListener("popstate", restore);
      window.removeEventListener("storage", preferenceChanged);
      window.removeEventListener("pageshow", preferenceChanged);
    };
  }, [mode]);
  useEffect(() => {
    if (!keyboard || windowRead.read.status === "failed") restoreGridFocus.current = false;
    if (!restoreGridFocus.current || !grid.current) return;
    restoreGridFocus.current = false;
    if (document.activeElement === document.body) grid.current.focus({ preventScroll: true });
  }, [data, keyboard, context.date, context.view, windowRead.read.status]);
  useEffect(() => {
    const refreshWork = () => setVersion(value => value + 1);
    window.addEventListener("timetrace:timer-mutated", refreshWork);
    return () => window.removeEventListener("timetrace:timer-mutated", refreshWork);
  }, []);
  const hold = usePlanSafetyHold();
  const blocked = Boolean(hold.operation || hold.error);
  const plan = entry?.kind === "scheduled_session" ? entry : null;
  const rows = data?.items.filter(row => row.kind === "recorded_work" || row.kind === "legacy_uncertain" ||
    (row.kind === "scheduled_session" && !("provider_backed" in row)))
    .filter(row => mode !== "calendar" || matchesCalendarFilter(row, context.filter)) ?? [];
  const title = plan ? rowTitle(plan, data?.task_titles) : "";
  function select(entry: string | null) {
    setContext(current => ({ ...current, entry }));
    const url = new URL(location.href);
    if (entry) url.searchParams.set("entry", entry);
    else url.searchParams.delete("entry");
    history.replaceState(null, "", url);
  }
  function refresh(saved?: Plan, owner?: string) {
    if (saved && (!isCalendar || !owner || new URLSearchParams(location.search).get("entry") === owner)) select(saved.id);
    setVersion(value => value + 1);
  }
  const gesture = useHostedCalendarGesture({
    blocked: blocked || Boolean(intent || context.entry || workIntent || work.recording || slotRecording || local.dialog || listLayout),
    owner: location.href, titles: data?.task_titles,
    open: draft => setIntent({ action: "exact-edit", ...draft }),
    openRemoval: target => { setScheduleNotice(""); setIntent({ action: "exact-remove", dropped: true, ...target }); },
    refresh: () => refresh(), notify: setScheduleNotice,
  });
  function href(mode: Mode) {
    return pageHref(previewRoutes[mode].preview, {
      date: entry ? localDay(new Date(entry.start_time)) : context.date,
      view: "timeGridDay", ...(context.entry ? { entry: context.entry } : {}),
    });
  }
  function update(next: typeof context, replace = false) {
    const href = calendarHref(previewRoutes.calendar.preview, next);
    if (replace) history.replaceState(null, "", href);
    else if (`${location.pathname}${location.search}` !== href) history.pushState(null, "", href);
    setContext(next);
  }
  function showDate(date: string, fromKeys = false) {
    if (!fromKeys) setCursor(undefined);
    if (date === context.date) return;
    restoreGridFocus.current = fromKeys && document.activeElement === grid.current;
    update({ ...context, date, entry: null });
  }
  function showView(view: CalendarView, fromKeys = false) {
    if (view === context.view) return;
    if (!fromKeys) setCursor(undefined);
    restoreGridFocus.current = fromKeys && document.activeElement === grid.current;
    try { saveUserSettings({ ...getUserSettings(), lastSelectedView: view }); } catch { /* URL owns the view. */ }
    update({ ...context, view });
  }
  function today(fromKeys = false) {
    showDate(localDay(), fromKeys);
    recenter(value => value + 1);
  }
  // Preserve the launcher through loading and nested editors, but never scroll the
  // Calendar to focus a fallback after an exact link or a removed occurrence.
  useEffect(() => {
    if (!isCalendar) return;
    if (!context.entry && previousEntry.current) closedEntry.current = previousEntry.current;
    previousEntry.current = context.entry;
    if (context.entry) { closedEntry.current = null; return; }
    if (!closedEntry.current || intent || workIntent || work.recording) return;
    const frame = requestAnimationFrame(() => {
      const id = closedEntry.current;
      if (!id) return;
      closedEntry.current = null;
      if (document.querySelector("dialog:modal")) return; // A still-open Calendar options sheet owns focus.
      const from = entryLauncher.current;
      const range = calendarRangeElement.current;
      const exactLink = (node: HTMLElement) => node.isConnected && node.getClientRects().length > 0 &&
        new URLSearchParams(node.getAttribute("href")?.split("?")[1]).get("entry") === id;
      const target = from?.id === id && exactLink(from.node) ? from.node :
        Array.from(range?.querySelectorAll<HTMLAnchorElement>(".calendar-grid a[href], .calendar-list a[href]") ?? []).find(exactLink);
      const dateControl = range?.querySelector<HTMLElement>(".calendar-phone-date, .calendar-date-switch input");
      (target ?? dateControl ?? range)?.focus({ preventScroll: true });
      entryLauncher.current = null;
    });
    return () => cancelAnimationFrame(frame);
  }, [context.entry, isCalendar, intent, workIntent, work.recording]);

  const controls = <>
    <button ref={launcher} type="button" disabled={blocked} onClick={event => {
      setIntent({ action: "create", launcher: event.currentTarget });
    }}>Plan session</button>
    <button ref={recordButton} type="button" disabled={work.recordingBlocked} onClick={work.openRecording}>Record actual work</button>
    <button type="button" onClick={() => refresh()}>Refresh plans</button>
  </>;
  const addEvent = <button type="button" onClick={event => local.create(event.currentTarget, context.date)}>Add all-day event</button>;
  const rangeTools = isCalendar ? <>
    <CalendarFilters rows={data?.items ?? []} titles={data?.task_titles} filter={context.filter}
      change={filter => update({ ...context, filter, entry: null })} />
    {addEvent}
    <button type="button" className="calendar-layout-toggle" onClick={() => { setCursor(undefined); setListLayout(value => !value); }}>
      {listLayout ? "Show calendar grid" : "Show as list"}
    </button>
  </> : addEvent;
  function selectRange(start: Date, end: Date, fromKeys = false) {
    if (intent || work.recording || slotRecording || document.querySelector("dialog:modal")) return;
    const draft = calendarDraftForRange(start, end, Date.now());
    if (!draft || (draft.kind === "plan" ? blocked || planCreatePending() : work.recordingBlocked)) return;
    const from = (fromKeys && grid.current) || [launcher.current, recordButton.current,
      calendarRangeElement.current?.querySelector<HTMLButtonElement>(".calendar-phone-date"),
    ].find(button => button?.getClientRects().length && !button.disabled);
    if (!from) return;
    // Keep the grid as the return point for keys, and the toolbar for empty-space gestures.
    setCursor(undefined);
    from.focus({ preventScroll: true });
    if (draft.kind === "record") {
      setSlotRecording({ day: context.date, range: true, launcher: fromKeys ? from : undefined,
        slot: { ...draft.interval, task: { id: null, title: "Unassigned" }, tags: "" } });
    } else {
      setIntent({ action: "create", launcher: from, range: { interval: draft.interval, owner: location.search } });
    }
  }
  useCalendarKeys({ enabled: keyboard, date: context.date, view: context.view, step: slotMinutes, cursor, setCursor, rows,
    select: data ? (start, end) => selectRange(start, end, true) : undefined,
    action(row, mode) {
      const from = grid.current;
      if (!from) return;
      const focused = document.activeElement;
      void gesture.capture(row, from, target => {
        // An exact read that settles after Tab must not take over a different control.
        if (document.activeElement !== focused) return;
        setScheduleNotice("");
        setIntent(mode === "edit" ? { action: "exact-edit", ...target } : { action: "exact-remove", dropped: false, ...target });
      });
    },
    newTask: () => requestTask(value => value + 1), today: () => today(true),
    goTo: date => showDate(date, true), changeView: view => showView(view, true),
  });
  const scheduleProps = { context, range, firstDay: settings.firstDayOfWeek, slotMinutes, autoScroll: settings.autoScrollNow,
    rows, titles: data?.task_titles, live: [], ghosts: [], googleEvents: [], inspectGoogle: () => {},
    localEvents: local.events, inspectLocal: local.inspect, inspect: (id: string, from: HTMLElement) => {
      setCursor(undefined);
      entryLauncher.current = { id, node: from };
      update({ ...context, entry: id });
    } };
  const details = legacy ? <section id="entry-details" className="panel" role="region" aria-label="Uncertain legacy details">
    <h2>Uncertain legacy</h2>
    <h3>{rowTitle(legacy, data?.task_titles)}</h3>
    <p>{legacy.id}</p>
    <p><WorkInterval start={legacy.start_time} end={legacy.end_time} /></p>
    <p>Read-only imported history · Uncertain legacy is not performed work.</p>
    {legacy.series_task_id && <p>Series task: {legacy.series_task_id} · Original occurrence: {legacy.occurrence_start}</p>}
    {legacy.notes && <p className="notes">{legacy.notes}</p>}
    <p><a href={href(mode === "calendar" ? "agenda" : "calendar")}>Open this entry in {mode === "calendar" ? "Agenda" : "Calendar"}</a></p>
  </section> : selectedWork?.kind === "recorded_work" ? <section id="entry-details" className="panel" role="region" aria-label="Recorded work details">
    <h2>Recorded work</h2>
    <h3>{rowTitle(selectedWork, data?.task_titles)}</h3>
    <p>{selectedWork.id}</p>
    <p><WorkInterval start={selectedWork.start_time} end={selectedWork.end_time} /></p>
    <p>Linked scheduled session: {selectedWork.scheduled_session_id ?? "None"}</p>
    {selectedWork.notes && <p className="notes">{selectedWork.notes}</p>}
    <p>Saved interval · Revision {selectedWork.revision}</p>
    <WorkInspectorActions hosted row={selectedWork} title={rowTitle(selectedWork, data?.task_titles)} onIntent={setWorkIntent} />
  </section> : <section id="entry-details" className="panel" role="region" aria-label="Native plan details">
    <h2 id={isCalendar ? undefined : "details-title"} tabIndex={-1}>Native plan details</h2>
    {context.entry && exact.read.status === "loading" && <p role="status">Reading exact entry…</p>}
    {context.entry && exact.read.status === "failed" && <p role="alert">This entry is unavailable. It may have been removed or require an unsupported capability.
      <button type="button" onClick={exact.retry}>Retry exact entry</button></p>}
    {plan && <>
      <h3>{title}</h3><p>{plan.id} · {plan.is_virtual ? "Projected occurrence" : `Revision ${plan.revision}`}</p>
      <dl><dt>{plan.is_virtual ? "Original plan (provisional)" : "Original plan"}</dt><dd>{planInterval(plan.original_start, plan.original_end)}</dd>
        <dt>Current schedule</dt><dd>{planInterval(plan.start_time, plan.end_time)}</dd></dl>
      {plan.notes && <p className="notes">{plan.notes}</p>}
      <p><a href={href(mode === "calendar" ? "agenda" : "calendar")}>Open this plan in {mode === "calendar" ? "Agenda" : "Calendar"}</a></p>
      <button disabled={blocked || gesture.held(plan)} onClick={event => setIntent({ action: "edit", launcher: event.currentTarget, plan, title })}>Edit current schedule</button>
      <button disabled={blocked || gesture.held(plan)} onClick={event => setIntent({ action: "remove", launcher: event.currentTarget, plan, title })}>Remove schedule</button>
      {gesture.held(plan) && <p>Close details to review the earlier Calendar resize.</p>}
      <button disabled={work.recordingBlocked} onClick={() => work.recordFromPlan?.(plan, title)}>Record work from this plan</button>
    </>}
    {!context.entry && <p>Select a native plan, recorded interval or uncertain legacy entry to inspect it.</p>}
  </section>;
  // Acknowledge the exact saved ID immediately, but let the create editor show
  // its saved result and finish before opening a new top-layer dialog.
  const entryOpen = isCalendar && Boolean(context.entry) && intent?.action !== "create";
  function rejectRemoval(message: string) {
    setScheduleNotice(message);
    setIntent(undefined);
    refresh();
  }
  const notices = (covered = false) => <>
    {work.update && <p role="status" aria-hidden={covered || undefined}>{work.update.message} {work.update.id && <code>{work.update.id}</code>}</p>}
    {isCalendar && scheduleNotice && <p role="status" aria-hidden={covered || undefined}>{scheduleNotice}</p>}
  </>;
  return <main className={isCalendar ? "preview-page-frame calendar-page hosted-calendar-page" : "preview-page-frame agenda-page"}
    style={{ "--preview-slot-height": `${settings.calendarDensity * slotMinutes / 60}px` } as CSSProperties}>
    <PreviewNavigation page={mode} links={previewLinks(mode, context.date)}
      timers={<CalendarTimers holdPlanActions={blocked} changed={() => refresh()} />} />
    <HostedPlanningLayout calendar={isCalendar} rangeElement={calendarRangeElement} canDrop={!listLayout} drop={planningDrop}
      totals={{ readKey: calendarReadKey(range, version), titles: data?.task_titles }} {...{ context, settings, update, showDate, showView, version, rangeTools, newTaskRequest }} today={() => today()} saved={(saved, outcome, owner) => {
      // A late drop acknowledgement can refresh, but not select on another viewport.
      const path = previewRoutes.calendar.preview;
      const current = calendarContext(location.search, getUserSettings());
      refresh(!owner || calendarHref(path, owner) === calendarHref(path, current) ? saved : undefined);
      if (outcome) setScheduleNotice(`Scheduled session saved. ${outcome}`);
    }}
      recordingBlocked={work.recordingBlocked} record={(slot, launcher, dropped) => {
        if (dropped) launcher.focus({ preventScroll: true });
        setSlotRecording({ day: localDay(new Date(slot.start)), slot, launcher, dropped });
      }}
      controls={isCalendar ? controls : <section className="panel" aria-label="Native planning">
        <p>Local PostgreSQL qualification: native plans, recurring occurrence edits, date-only events and reviewed manual recording. Set up native task recurrence in Tasks. Google is unavailable. Reviewed Stop records actual timer work.</p>
        <label>Local date<input type="date" value={context.date} onChange={event => {
          const date = parseLocalDay(event.currentTarget.value);
          if (date) {
            setContext(current => ({ ...current, date, entry: null }));
            history.replaceState(null, "", pageHref(previewRoutes[mode].preview, { date, view: context.view }));
          }
        }} /></label>
        {controls}
        {rangeTools}
      </section>}>
      <SavedWorkRecovery />
      <ManualRecordingRecovery changed={work.journalChanged} onSaved={recordingSaved} />
      {notices(entryOpen)}
      {gesture.review && <ReviewAttempt review={gesture.review} reviewed={gesture.reviewed} />}
      <PlanRecovery {...hold} acknowledge={result => {
        if (result.removedId === context.entry) select(null);
        refresh(result.saved);
      }} />
    {!isCalendar && <>
      <TaskToTime shortcuts={null} idleValue={timerIdle} />
      <ActiveTimers shortcuts={null} holdPlanActions={false} onTimerPlanChanged={() => refresh()} />
    </>}
    {local.error}
    {mode === "agenda" && <section aria-label="All day"><h2>All day</h2>
      <LocalEventList events={local.events} inspect={local.inspect} /></section>}
    {windowRead.read.status === "loading" && <p role="status">Loading native plans…</p>}
    {windowRead.read.status === "failed" && <p role="alert">Could not load plans. <button onClick={windowRead.retry}>Retry plans</button></p>}
    {keyboard && <CalendarCursorStatus cursor={cursor} />}
    {data && (mode === "calendar" ? listLayout
      ? <CalendarList {...scheduleProps} mobile={matchMedia("(max-width: 44rem)").matches} />
      : <CalendarGrid {...scheduleProps} taskPaints={new Map()} scrollNow={context.date === localDay() ? scrollNow : 0} keyboard={keyboard}
        gridRef={grid} cursor={keyboard ? cursor : undefined} gestures={gesture.gestures} selectRange={selectRange}
        railRemovalId={intent?.action === "exact-remove" && intent.dropped ? intent.plan.id : undefined}
        dropTask={(card, date) => {
          if (!intent && !work.recording && !slotRecording && !document.querySelector("dialog:modal")) {
            planningDrop.current?.(card, date);
          }
        }}
        mobile={matchMedia("(max-width: 44rem)").matches} /> : <LedgerEntries items={rows} titles={data.task_titles} day={context.date}
        selection={context.entry} selectedButton={selectedButton} onSelect={select} chronological
        filters={{ title: "", tag: "", note: "" }} />)}
    {isCalendar ? entryOpen && <EntryDetailsDialog close={() => update({ ...context, entry: null })}>
      {details}
      {plan && work.recordingBlocked && <p>Close details to check an earlier recording before starting another.</p>}
      {notices()}
    </EntryDetailsDialog> : details}
    </HostedPlanningLayout>
    {workIntent && <WorkInspectorEditor intent={workIntent} onClose={() => {
      setWorkIntent(undefined);
      if (isCalendar) requestAnimationFrame(() => {
        if (document.activeElement === document.body) entryHeading()?.focus({ preventScroll: true });
      });
    }} onChanged={(_message, id) => {
      if (id && (!isCalendar || new URLSearchParams(location.search).get("entry") === workIntent.row.id)) select(id);
      setVersion(value => value + 1);
    }} />}
    {local.dialog}
    {(work.recording || slotRecording) && <ManualRecording {...(work.recording || slotRecording)!} onClose={() => {
      work.closeRecording(); setSlotRecording(undefined);
    }} onSaved={recordingSaved} createDraftTask={slotRecording?.range || slotRecording?.dropped ? createDraftTask : undefined}
      suggestTasksOnOpen={slotRecording?.range} requirePreview={slotRecording?.range || slotRecording?.dropped}
      fallbackFocus={slotRecording ? slotFocus : isCalendar ? entryHeading : undefined} journalChanged={work.journalChanged} />}
    {intent?.action === "create" && <PlanCreate defaultMinutes={slotMinutes} day={context.date} launcher={intent.launcher}
      interval={intent.range?.interval} createDraftTask={intent.range ? createDraftTask : undefined}
      fallbackFocus={intent.range ? rangeFocus : undefined} close={() => setIntent(undefined)}
      acknowledge={saved => refresh(!intent.range || intent.range.owner === location.search ? saved : undefined)} />}
    {nestedTask && <HostedDraftTaskCreator draft={nestedTask} close={() => setNestedTask(undefined)} changed={() => refresh()} />}
    {intent?.action === "edit" && <PlanEdit plan={intent.plan} title={intent.title} launcher={intent.launcher}
      close={() => setIntent(undefined)} acknowledge={saved => refresh(saved, intent.plan.id)} />}
    {intent?.action === "exact-edit" && <PlanEdit plan={intent.plan} title={intent.title} launcher={intent.launcher}
      proposal={intent.proposal} fallbackFocus={rangeFocus} close={() => setIntent(undefined)} acknowledge={() => refresh()} />}
    {intent?.action === "exact-remove" && <PlanRemoval plan={intent.plan} title={intent.title} launcher={intent.launcher}
      onlySchedule fallbackFocus={rangeFocus} close={() => setIntent(undefined)} refresh={refresh}
      targetGuard={{ validate: preview => {
        if (intent.owner !== location.href) return "The Calendar selection changed. Nothing was removed.";
        if (!preview) return;
        const captured = intent.plan;
        const current = preview.manifest.plan;
        if (captured.is_virtual ? current.projection_revision !== captured.projection_revision : current.revision !== captured.revision) {
          return "The selected schedule changed before removal. Nothing was removed. Review the current block before trying again.";
        }
      }, reject: rejectRemoval }} autoFailure={intent.dropped ? rejectRemoval : undefined} acknowledge={result => {
        setScheduleNotice(result.message);
        refresh();
      }} />}
    {intent?.action === "remove" && <PlanRemoval plan={intent.plan} title={intent.title} launcher={intent.launcher}
      onlySchedule close={() => setIntent(undefined)} refresh={refresh} acknowledge={result => {
        const selectedId = isCalendar ? new URLSearchParams(location.search).get("entry") : context.entry;
        if (result.removedId === selectedId) select(null);
        refresh(result.saved, intent.plan.id);
      }} />}
  </main>;
}
