import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { hostedNativePlanning } from "../hosted-workspace";
import { HostedPlanning } from "../hosted-planning";
import { PlanDialog } from "../plan-shared";
import { dayWindow, localDay, parseLocalDay, shiftDay } from "../local-day";
import { PreviewNavigation } from "../preview-navigation";
import { previewLinks, previewRoutes } from "../preview-routes";
import { useRead } from "../use-read";
import { locationContext, taskDetailHref } from "../task-detail/context";
import { calendarContext, calendarHref, calendarRange, calendarSlotMinutes, calendarTags, matchesCalendarFilter,
  moveCalendarDate, viewLabels, type CalendarContext, type CalendarFilter, type CalendarView } from "./context";
import { calendarReadKey, entryKind, entryTitle, readCalendar, type CalendarEntry, type CalendarTitles } from "./data";
import { CalendarGrid, CalendarList, type CalendarEventGestures } from "./schedule";
import { useAIOverlay } from "./ai-overlay";
import { aiAppliedChanged, useAIRevision } from "../assistant/review-events";
import type { ProposedTime } from "./entry-gesture";
import { CalendarTotals } from "./totals";
import { useCalendarLive } from "./live";
import { agendaHandoff } from "./handoff";
import { useCalendarActions, type CalendarChange } from "./actions";
import { CalendarMarkdownExport } from "./markdown-export";
import { CalendarTimers } from "./timers";
import { CalendarPlanning, type PlanningDrop } from "./planning";
import { usePlanningResize } from "./planning-resize";
import { useCalendarKeys, type Cursor } from "./keyboard";
import type { PlanningTask } from "./planning-api";
import { taskPaint, type TaskPaint } from "./colors";
import { useLocalEvents } from "../all-day-events";
import { useGoogleEventInspector, useGoogleEvents } from "../google/details";
import { useGoogle } from "../google/state";
import { isProviderPlan } from "../google/plan-types";
import { calendarIntervalFormatter } from "./interval-display";
import { PlanDetailsEditor } from "./plan-details-editor";
import "./calendar.css";

declare function saveUserSettings(settings: ReturnType<typeof getUserSettings>): void;

const rangeDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const monthDate = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
const phoneDayDate = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const phoneRangeDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const detailedTime = new Intl.DateTimeFormat(undefined, {
  year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset",
});
const calendarPath = previewRoutes.calendar.preview;
const noon = (day: string) => new Date(`${day}T12:00:00`);
const interval = calendarIntervalFormatter();
const phoneQuery = "(max-width: 44rem)";
const phoneMatches = () => matchMedia(phoneQuery).matches;
function subscribePhone(change: () => void) {
  const media = matchMedia(phoneQuery);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

function GoToDate({ date, launcher, close, go, jumpToday, fallbackFocus }: {
  date: string; launcher: HTMLElement; close: () => void; go: (date: string) => void;
  jumpToday: () => void; fallbackFocus: () => HTMLElement | null;
}) {
  const [value, setValue] = useState(date);
  const day = parseLocalDay(value);
  return <PlanDialog title="Go to date" launcher={launcher} cancel={close} className="calendar-date-dialog" fallbackFocus={fallbackFocus}>
    <form onSubmit={event => {
      event.preventDefault();
      if (day) { go(day); close(); }
    }}>
      <label>Local date <input type="date" required value={value} onChange={event => setValue(event.currentTarget.value)} /></label>
      <div className="plan-actions"><button type="submit" disabled={!day}>Go to date</button>
        <button type="button" onClick={() => { jumpToday(); close(); }}>Today</button>
        <button type="button" onClick={close}>Cancel</button></div>
    </form>
  </PlanDialog>;
}

function CalendarFilters({ rows, titles, filter, change }: {
  rows: CalendarEntry[]; titles: CalendarTitles; filter: CalendarFilter | null; change: (filter: CalendarFilter | null) => void;
}) {
  const tags = [...new Set(rows.flatMap(row => calendarTags(row.tags)))].sort();
  const tasks = new Map(rows.map(row => {
    const id = row.task_id || "__none__";
    return [id, row.task_id ? titles?.[id] ?? `Task unavailable · ${id.slice(-8)}` : "Direct Session Log"] as const;
  }));
  if (filter?.type === "task" && !tasks.has(filter.value)) {
    tasks.set(filter.value, filter.value === "__none__" ? "Direct Session Log" : `Task · ${filter.value.slice(-8)}`);
  }
  if (filter?.type === "tag" && !tags.includes(filter.value)) tags.unshift(filter.value);
  const tagField = useRef<HTMLSelectElement>(null), taskField = useRef<HTMLSelectElement>(null);
  const changeTo = (type: CalendarFilter["type"], value: string) => change(value ? { type, value } : null);
  return <div className="calendar-filters" role="group" aria-label="Filter schedule">
    <label>Tag<select ref={tagField} value={filter?.type === "tag" ? filter.value : ""} onChange={e => changeTo("tag", e.currentTarget.value)}>
      <option value="">All tags</option>
      {tags.map(tag => <option key={tag}>{tag}</option>)}
    </select></label>
    <label>Task<select ref={taskField} value={filter?.type === "task" ? filter.value : ""} onChange={e => changeTo("task", e.currentTarget.value)}>
      <option value="">All tasks</option>
      {[...tasks].sort((a, b) => a[1].localeCompare(b[1])).map(([id, title]) => <option value={id} key={id}>{title}</option>)}
    </select></label>
    {filter && <button type="button" onClick={() => {
      (filter.type === "tag" ? tagField : taskField).current?.focus();
      change(null);
    }}>Clear filter</button>}
  </div>;
}

function EntryDetails({ row, titles, close, heading, entryControls }: {
  row?: CalendarEntry; titles: CalendarTitles; close: () => void; heading: React.RefObject<HTMLHeadingElement | null>;
  entryControls: ReturnType<typeof useCalendarActions>["entryControls"];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const agenda = row && agendaHandoff(row);
  const taskLink = row?.task_id ? <a className="calendar-open-task" href={taskDetailHref(row.task_id, locationContext())}
    target="_blank" rel="noopener" aria-label="Open task (saved assignment, new tab)">Open task <span aria-hidden="true">↗</span></a> : null;
  const title = row ? entryTitle(row, titles) : "";
  const taskTitle = row?.task_id ? titles?.[row.task_id] ?? "Task unavailable" : "No task";
  const controls = row && entryControls({ row, title, taskTitle });
  const original = row?.kind === "scheduled_session" && !isProviderPlan(row) ? row : null;
  const extraNotes = !controls?.details && row?.notes;
  const hasMetadata = Boolean(original || row?.kind === "recorded_work" || row?.tags || extraNotes);
  const hasMore = hasMetadata || Boolean(controls?.more || agenda);
  const timeRow = row && <div className="calendar-entry-time">
    <div>
      <span className="calendar-entry-time-label">{row.kind === "scheduled_session" ? "Current schedule" : "Full interval"}</span>
      <strong>{interval(row.start_time, row.end_time)}</strong>
    </div>
    {controls?.editTime}
  </div>;
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => { if (node?.open) node.close(); };
  }, []);
  return <dialog ref={dialog} className="panel calendar-details" id="calendar-entry" aria-labelledby="calendar-entry-title"
    onCancel={event => { event.preventDefault(); if (!controls?.detailsBusy) close(); }}
    onKeyDown={event => {
      const enterOnDetails = event.key === "Enter" &&
        (event.target === heading.current || event.target === event.currentTarget) &&
        !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
      if ((!enterOnDetails && event.key !== "Escape") || event.defaultPrevented || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !controls?.detailsBusy) close();
    }}>
    <div className="section-heading">
      <h3 id="calendar-entry-title" ref={heading} tabIndex={-1} autoFocus>Entry details</h3>
      <button type="button" disabled={controls?.detailsBusy} onClick={close}>Close details</button>
    </div>
    {!row ? <p role="status">This entry is not visible in the current range and filter.</p> : <>
      <p className="calendar-entry-title-line">
        {controls?.details ? original?.title && original.title !== taskTitle && <strong>{original.title}</strong> : <strong>{title}</strong>}
        <span className="muted">{entryKind(row)}</span>
      </p>
      {!controls?.details && taskLink && <p className="calendar-task-field-heading">
        <span>{title === taskTitle ? "Task" : `Task: ${taskTitle}`}</span>{taskLink}
      </p>}
      {controls?.details
        ? <PlanDetailsEditor key={`edit-details:${row.id}`} {...controls.details} taskLink={taskLink}>{timeRow}</PlanDetailsEditor>
        : timeRow}
      {row.kind === "legacy_uncertain" && <p>This entry is not confirmed recorded work.</p>}
      {controls?.primary}
      {hasMore && <details className="calendar-entry-info" key={row.id}>
        <summary>More details and actions</summary>
        {hasMetadata && <dl className="calendar-entry-metadata">
          {original && <>
            <dt>{original.is_virtual ? "Original plan (provisional)" : "Original plan"}</dt>
            <dd>{original.original_start === original.start_time && original.original_end === original.end_time
              ? "Same as current" : interval(original.original_start, original.original_end)}</dd>
          </>}
          {row.kind === "recorded_work" && <>
            <dt>Source</dt><dd>{row.provenance === "timer" ? "Timer" : "Manual recording"}</dd>
            <dt>Plan link</dt><dd>{row.scheduled_session_id ? "Linked to a scheduled plan" : "No linked plan"}</dd>
          </>}
          {row.tags && <><dt>Tags</dt><dd>{row.tags}</dd></>}
          {extraNotes && <><dt>Notes</dt><dd className="notes">{extraNotes}</dd></>}
        </dl>}
        {controls?.more}
        {agenda && <>
          {!agenda.exact && <p>Agenda does not include this entry in its start-day view. The link opens the day without selecting it.</p>}
          <a href={agenda.href} target="_blank" rel="noopener">
            {!agenda.exact ? "Open this day in Agenda (new tab)" : row.kind === "scheduled_session" && row.task_id
              ? "Start working on this plan in Agenda (new tab)" : "Open this entry in Agenda (new tab)"}
          </a>
        </>}
      </details>}
    </>}
  </dialog>;
}

function CalendarResults({ range, context, firstDay, slotMinutes, autoScroll, update, dateControl, mobile, optionsBody, listLayout, toggleLayout, readVersion, entryControls, taskPaints, dropTask, selectRange, canGesture, editGesture, canDropToRemove, removeFromRail, railRemovalId, scrollNow, totalsVisible, totalsChanged, keys }: {
  range: ReturnType<typeof calendarRange>; context: CalendarContext; firstDay: number; slotMinutes: number; autoScroll: boolean;
  update: (context: CalendarContext) => void; dateControl: () => HTMLElement | null;
  mobile: boolean; optionsBody: HTMLDivElement | null;
  listLayout: boolean; toggleLayout: () => void; readVersion: number;
  taskPaints: ReadonlyMap<string, TaskPaint>; dropTask?: PlanningDrop;
  selectRange?: (start: Date, end: Date) => void;
  totalsVisible: boolean;
  totalsChanged: (visible: boolean) => void;
  scrollNow: number;
  keys: Pick<Parameters<typeof useCalendarKeys>[0], "enabled" | "cursor" | "setCursor" | "newTask" | "today" | "goTo" | "changeView"> &
    { edit: ReturnType<typeof useCalendarActions>["keyEdit"] };
  canGesture: CalendarEventGestures["allows"];
  editGesture: ReturnType<typeof useCalendarActions>["editGesture"];
  canDropToRemove: CalendarEventGestures["canRemove"];
  removeFromRail: ReturnType<typeof useCalendarActions>["removeFromRail"];
  railRemovalId?: string;
  entryControls: ReturnType<typeof useCalendarActions>["entryControls"];
}) {
  const totalsResize = usePlanningResize("right");
  const readKey = calendarReadKey(range, readVersion);
  const { status, revision } = useGoogle();
  const { read, retry } = useRead(readCalendar, readKey, 0, status?.connected ? revision : 0);
  const imports = useGoogleEvents(range.start, range.end);
  const googleEvents = imports.data?.events ?? [];
  const local = useLocalEvents(range.start, range.end);
  const { dialog, inspectGoogle } = useGoogleEventInspector(googleEvents);
  const { placements, unavailable: liveUnavailable } = useCalendarLive();
  const rangeStart = dayWindow(range.start).start, rangeEnd = dayWindow(range.end).start;
  const overlay = useAIOverlay(rangeStart, rangeEnd);
  const ghosts = overlay.read.status === "ready" ? overlay.read.data : [];
  const live = placements.filter(row => Date.parse(row.start) < Date.parse(rangeEnd) && Date.parse(row.end) > Date.parse(rangeStart));
  const heading = useRef<HTMLHeadingElement>(null);
  const launcher = useRef<HTMLElement | null>(null);
  const entries = read.status === "ready" ? read.data.items : null;
  const rows = useMemo(() => entries?.filter(row => (status?.connected || !isProviderPlan(row)) && matchesCalendarFilter(row, context.filter)) ?? [], [entries, context.filter, status?.connected]);
  const titles = read.status === "ready" ? read.data.task_titles : undefined;
  const selected = rows.find(row => row.id === context.entry);
  const useList = listLayout;
  const selection = (row: CalendarEntry) => ({ row, title: entryTitle(row, titles), taskTitle: row.task_id ? titles?.[row.task_id] ?? "Task unavailable" : "No task" });
  useCalendarKeys({ ...keys, date: context.date, view: context.view, step: slotMinutes, rows, select: selectRange,
    action: (row, mode) => keys.edit(selection(row), mode) });

  if (read.status === "loading") return <p role="status">Loading schedule…</p>;
  if (read.status === "failed") return <div className="read-error">
    <p role="alert">Could not load the Calendar range.</p>
    <button type="button" aria-label="Retry Calendar range" onClick={() => { dateControl()?.focus(); retry(); }}>Retry</button>
  </div>;
  const scheduleProps = { range, context, firstDay, slotMinutes, autoScroll, rows, titles, live, googleEvents, ghosts, inspectGoogle,
    localEvents: local.events, inspectLocal: local.inspect, inspect(entry: string, from: HTMLElement) {
    launcher.current = from;
    keys.setCursor(undefined);
    update({ ...context, entry });
    requestAnimationFrame(() => heading.current?.focus());
  } };
  const changeFilter = (filter: CalendarFilter | null) => update({ ...context, filter, entry: null });
  const hasEntries = rows.length > 0 || live.length > 0 || googleEvents.length > 0 || local.events.length > 0 || ghosts.length > 0;
  const gestures = {
    allows: canGesture,
    canRemove: canDropToRemove,
    remove(row: CalendarEntry, launcher: HTMLElement) { removeFromRail(selection(row), launcher); },
    edit(row: CalendarEntry, launcher: HTMLElement, proposal: ProposedTime, gesture: "move" | "resize") {
      editGesture(selection(row), launcher, proposal, gesture);
    },
  };
  const filters = <CalendarFilters rows={read.data.items} titles={titles} filter={context.filter} change={changeFilter} />;
  const addEvent = <button type="button" onClick={event => local.create(event.currentTarget, context.date)}>Add all-day event</button>;
  const layoutToggle = <button type="button" className="calendar-layout-toggle" onClick={toggleLayout}>
    {listLayout ? "Show calendar grid" : "Show as list"}
  </button>;
  return <div className="calendar-results-layout" ref={totalsResize.workspace}
    style={{ "--calendar-totals-width": `${totalsResize.width}px` } as CSSProperties}>
    <CalendarTotals {...{ readKey, context, titles }} visible={totalsVisible} visibilityChanged={totalsChanged} change={changeFilter} />
    {totalsResize.separator}
    <div className="calendar-results-main">
    <div className="calendar-range-tools">
      {!mobile && filters}
      <p role="status">{rows.length ? `${rows.length} ${rows.length === 1 ? "entry" : "entries"}` : context.filter
        ? "No timed entries match this filter." : googleEvents.length || local.events.length ? "No timed entries in this Calendar range." : "No entries in this Calendar range."}</p>
      {!mobile && addEvent}
      {keys.enabled && keys.cursor && <span role="status" className="calendar-vim-mode">
        {keys.cursor.anchor ? "Visual" : "Normal"} · {detailedTime.format(keys.cursor.at)}
      </span>}
      {!mobile && layoutToggle}
      {optionsBody && createPortal(<>{addEvent}{filters}{layoutToggle}</>, optionsBody)}
    </div>
    {imports.error && <p role="alert">Could not load Google Calendar events.</p>}
    {overlay.read.status === "failed" && <p role="status">Could not load AI draft previews. <button onClick={overlay.retry}>Retry drafts</button></p>}
    {ghosts.length > 0 && <p className="calendar-ai-legend">AI drafts are not saved entries and do not count toward totals.</p>}
    {googleEvents.length > 0 && context.filter && <p className="muted">Read-only Google events are shown independently of TimeTrace filters.</p>}
    {dialog}
    {local.error}
    {local.dialog}
    {liveUnavailable && <p role="status">Live timer placement unavailable. Saved schedule and totals are separate.</p>}
    {context.entry && <EntryDetails row={selected} titles={titles} heading={heading} entryControls={entryControls} close={() => {
      update({ ...context, entry: null });
      requestAnimationFrame(() => (launcher.current?.isConnected ? launcher.current : dateControl())?.focus());
    }} />}
    {live.length > 0 && context.filter && <p className="muted">Live timers are shown independently of the schedule filter.</p>}
    {useList ? (hasEntries && <CalendarList {...scheduleProps} mobile={mobile} />) :
      <CalendarGrid {...scheduleProps} mobile={mobile} taskPaints={taskPaints} dropTask={dropTask} selectRange={selectRange} gestures={gestures}
        railRemovalId={railRemovalId} scrollNow={scrollNow} cursor={keys.enabled ? keys.cursor : undefined} keyboard={keys.enabled} />}
    </div>
  </div>;
}

function CalendarWorkspace() {
  const [settings, setSettings] = useState(getUserSettings);
  const firstDay = settings.firstDayOfWeek;
  const slotMinutes = calendarSlotMinutes(settings);
  const autoScroll = settings.autoScrollNow;
  const [context, setContext] = useState(() => calendarContext(location.search, getUserSettings()));
  const dateField = useRef<HTMLInputElement>(null);
  const dateButton = useRef<HTMLButtonElement>(null);
  const mobile = useSyncExternalStore(subscribePhone, phoneMatches);
  const [options, setOptions] = useState<HTMLElement>();
  const [optionsBody, setOptionsBody] = useState<HTMLDivElement | null>(null);
  const [datePicker, setDatePicker] = useState<HTMLElement>();
  const dateControl = useCallback(() => dateButton.current ?? dateField.current, []);
  const [listLayout, setListLayout] = useState(false);
  const [scrollNow, recenter] = useState(0);
  const [cursor, setCursor] = useState<Cursor>();
  const [newTaskRequest, requestTask] = useState(0);
  const planningDrop = useRef<PlanningDrop | null>(null);
  const planningResize = usePlanningResize();
  const canDrop = !listLayout;
  const [readVersion, setReadVersion] = useState(0);
  const aiVersion = useAIRevision(aiAppliedChanged);
  const [knownTaskColors, setKnownTaskColors] = useState(() => new Map<string, PlanningTask["color"]>());
  const tasksRead = useCallback((status: string, rows: PlanningTask[]) => {
    setKnownTaskColors(previous => {
      const next = status === "all" ? new Map<string, PlanningTask["color"]>() : new Map(previous);
      for (const row of rows) next.set(row.id, row.color);
      return next;
    });
  }, []);
  const taskPaints = useMemo(() => {
    const result = new Map<string, TaskPaint>();
    for (const [id, color] of knownTaskColors) {
      const paint = taskPaint({ id, color }, settings);
      if (paint) result.set(id, paint);
    }
    return result;
  }, [knownTaskColors, settings]);
  const [notice, setNotice] = useState<Pick<CalendarChange, "message" | "saved">>();
  const [openTimers, revealTimers] = useState(0);
  const actions = useCalendarActions(context, slotMinutes, committed, () => dateControl()?.focus({ preventScroll: true }),
    () => revealTimers(value => value + 1), dateButton);

  function committed({ message, saved, source, owner, clear, select }: CalendarChange) {
    // Apply a replacement only to the current context. The write still belongs to
    // the exact entry captured at launch, even if Back/Forward changed the viewport.
    const current = calendarContext(location.search, getUserSettings());
    const sameViewport = !owner || calendarHref(calendarPath, current) === calendarHref(calendarPath, owner);
    const ownsSelection = source === null || current.entry === source;
    if (sameViewport && ownsSelection && (saved || clear || select)) {
      const entry = clear ? null : select ?? saved?.id ?? current.entry;
      const next = { ...current, entry };
      history.replaceState(null, "", calendarHref(calendarPath, next));
      setContext(next);
    }
    if (message) setNotice({ message, saved });
    setReadVersion(version => version + 1);
  }
  useEffect(() => {
    function restore() {
      const prefs = getUserSettings();
      setSettings(prefs);
      setContext(calendarContext(location.search, prefs));
    }
    function storage(event: StorageEvent) {
      if (event.key === "timetrace_user_settings" || event.key === null) setSettings(getUserSettings());
    }
    history.replaceState(null, "", calendarHref(calendarPath, calendarContext(location.search, getUserSettings())));
    window.addEventListener("popstate", restore);
    window.addEventListener("pageshow", restore);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener("popstate", restore);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("storage", storage);
    };
  }, []);
  useEffect(() => {
    const refresh = () => setReadVersion(value => value + 1);
    const events = ["focus", "timetrace:timer-mutated", "timetrace:history-mutated", "timetrace:work-mutated"];
    events.forEach(event => window.addEventListener(event, refresh));
    return () => events.forEach(event => window.removeEventListener(event, refresh));
  }, []);
  function update(next: CalendarContext) {
    const href = calendarHref(calendarPath, next);
    if (`${location.pathname}${location.search}` !== href) history.pushState(null, "", href);
    setContext(next);
  }
  function showDate(date: string, resetCursor = true) {
    if (resetCursor) setCursor(undefined);
    if (date !== context.date) update({ ...context, date, entry: null });
  }
  function showView(view: CalendarView) {
    if (view === context.view) return;
    try { saveUserSettings({ ...getUserSettings(), lastSelectedView: view }); } catch { /* The URL still owns the view. */ }
    update({ ...context, view });
  }
  function today() { showDate(localDay()); recenter(value => value + 1); }
  const range = calendarRange(context.date, context.view, firstDay);
  const lastDay = noon(shiftDay(range.end, -1));
  const monthView = context.view === "dayGridMonth";
  const rangeLabel = monthView ? monthDate.format(noon(context.date)) : rangeDate.formatRange(noon(range.start), lastDay);
  const phoneDateLabel = monthView ? rangeLabel : context.view === "timeGridDay" ? phoneDayDate.format(noon(context.date))
    : phoneRangeDate.formatRange(noon(range.start), lastDay);
  return <main className="calendar-page" style={{ "--preview-slot-height": `${settings.calendarDensity * slotMinutes / 60}px` } as CSSProperties}>
    <PreviewNavigation page="calendar"
      links={previewLinks("calendar", context.date)} />
    <CalendarTimers holdPlanActions={actions.planBlocked} changed={() => committed({})} openRequest={openTimers} />
    <div className="calendar-workspace" ref={planningResize.workspace}
      style={{ "--planning-rail-width": `${planningResize.width}px` } as CSSProperties}>
      <CalendarPlanning canDrop={canDrop} drop={planningDrop} taskVersion={actions.taskVersion + aiVersion} newTaskRequest={newTaskRequest} context={context} colors={settings} settings={settings} tasksRead={tasksRead} updateFilters={planning => {
        const next = { ...context, planning };
        history.replaceState(null, "", calendarHref(calendarPath, next));
        setContext(next);
      }} recordingBlocked={actions.recordingBlocked} record={actions.recordSlot}
        planSaved={(owner, saved, outcome) => committed({ owner, saved, message: `Scheduled session saved. ${outcome}` })}
        tasksChanged={() => committed({})} />
      {planningResize.separator}
      <section className="calendar-range" aria-labelledby="calendar-range">
        {mobile ? <div className="calendar-phone-toolbar" role="group" aria-label="Calendar controls">
          <button type="button" aria-label="Previous" onClick={() => showDate(moveCalendarDate(context.date, context.view, -1, firstDay))}>‹</button>
          <button ref={dateButton} type="button" className="calendar-phone-date" aria-haspopup="dialog"
            aria-label={`Go to date: ${phoneDateLabel}`} onClick={event => setDatePicker(event.currentTarget)}>
            <span>{phoneDateLabel}</span><span aria-hidden="true">▾</span>
          </button>
          <button type="button" aria-label="Next" onClick={() => showDate(moveCalendarDate(context.date, context.view, 1, firstDay))}>›</button>
          <button type="button" aria-label="Calendar options" aria-haspopup="dialog"
            onClick={event => setOptions(event.currentTarget)}>···</button>
        </div> : <div className="calendar-controls" role="group" aria-label="Calendar controls">
          <div className="calendar-view-switch" role="group" aria-label="Calendar view">
            {(Object.entries(viewLabels) as [CalendarView, string][]).map(([view, label]) =>
              <button key={view} type="button" aria-pressed={context.view === view} onClick={() => showView(view)}>{label}</button>)}
          </div>
          <div className="calendar-date-switch" role="group" aria-label="Calendar date">
            <button type="button" onClick={() => showDate(moveCalendarDate(context.date, context.view, -1, firstDay))}>Previous</button>
            <button type="button" onClick={() => showDate(moveCalendarDate(context.date, context.view, 1, firstDay))}>Next</button>
            <input type="date" aria-label="Local date" ref={dateField} value={context.date} onChange={event => {
              const day = parseLocalDay(event.currentTarget.value);
              if (day) showDate(day);
            }} />
          </div>
          <button type="button" onClick={today}>Today</button>
          <h2 id="calendar-range" className={context.view === "timeGridDay" ? "preview-visually-hidden" : undefined}>{rangeLabel}</h2>
          <div className="calendar-primary-actions">
            {!options && actions.createControls}
            <details className="calendar-more">
              <summary>More</summary>
              <div className="calendar-more-actions"><CalendarMarkdownExport /></div>
            </details>
          </div>
        </div>}
        {mobile && <h2 id="calendar-range" className="preview-visually-hidden">{rangeLabel}</h2>}
        {datePicker && <GoToDate date={context.date} launcher={datePicker} close={() => setDatePicker(undefined)}
          go={showDate} jumpToday={today} fallbackFocus={dateControl} />}
        {options && <PlanDialog title="Calendar options" launcher={options} cancel={() => setOptions(undefined)}
          className="calendar-options-sheet" fallbackFocus={dateControl}>
          <button type="button" className="calendar-options-close" aria-label="Close Calendar options" onClick={() => setOptions(undefined)}>×</button>
          <div className="calendar-options-views" role="group" aria-label="Calendar view">
            {(Object.entries(viewLabels) as [CalendarView, string][]).map(([view, label]) =>
              <button key={view} type="button" aria-pressed={context.view === view} onClick={() => { showView(view); setOptions(undefined); }}>{label}</button>)}
          </div>
          {actions.createControls}
          <div className="calendar-options-range" ref={setOptionsBody} />
          <CalendarMarkdownExport />
        </PlanDialog>}
        {actions.recoveries}
        {notice?.message && <p role="status">{notice.message}{notice.saved && <> {" "}
          <a href={calendarHref(calendarPath, { date: localDay(new Date(notice.saved.start_time)), view: context.view,
            entry: notice.saved.id, filter: matchesCalendarFilter(notice.saved, context.filter) ? context.filter : null })}>Open saved entry on its start date</a>
        </>}</p>}
        {/* A→B→A uses a new read owner, even if the first A settled before leaving. */}
        <CalendarResults key={calendarReadKey(range)} {...{ range, context, firstDay, slotMinutes, autoScroll, update, dateControl, mobile, optionsBody, listLayout, readVersion, taskPaints }}
          dropTask={canDrop ? (card, date) => planningDrop.current?.(card, date) : undefined}
          selectRange={(start, end) => { actions.selectRange(start, end); setCursor(undefined); }}
          keys={{ enabled: settings.enableVimMotions, cursor, setCursor, newTask: () => requestTask(value => value + 1),
            today, goTo: date => showDate(date, false), changeView: showView, edit: actions.keyEdit }}
          scrollNow={context.date === localDay() ? scrollNow : 0} totalsVisible={settings.totalsVisible}
          totalsChanged={visible => setSettings(previous => ({ ...previous, totalsVisible: visible }))}
          canGesture={actions.canGesture} editGesture={actions.editGesture}
          canDropToRemove={actions.canDropToRemove} removeFromRail={actions.removeFromRail} railRemovalId={actions.railRemovalId}
          entryControls={actions.entryControls} toggleLayout={() => { setListLayout(previous => !previous); setOptions(undefined); }} />
      </section>
    </div>
    {actions.editor}
  </main>;
}

export default function CalendarPage() {
  return hostedNativePlanning ? <HostedPlanning mode="calendar" /> : <CalendarWorkspace />;
}
