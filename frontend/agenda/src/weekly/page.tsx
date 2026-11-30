import { useEffect, useRef, useState } from "react";
import { ActiveTimers } from "../active-timers";
import { AgendaAssignment } from "../agenda-assignment";
import { AgendaFocus } from "../agenda-focus";
import { localDay, parseLocalDay, shiftDay } from "../local-day";
import { PlanRecovery, usePlanSafetyHold } from "../plan-confirmation";
import { PreviewNavigation } from "../preview-navigation";
import { pageHref, previewLinks, previewRoutes } from "../preview-routes";
import { TaskToTime } from "../task-to-time";
import { TimerWorkspaceProvider } from "../timer-workspace";
import { useRead } from "../use-read";
import { readWeek, type WeeklyEvidence, type WeeklyQuery } from "./data";
import { Evidence } from "./evidence";
import "./weekly.css";

type Selection = { day: string; epoch: number | null; focused: boolean };
const route = previewRoutes.weekly;
const mutations = ["timer", "goals", "tasks", "work", "history"].map(name => `timetrace:${name}-mutated`);

function fromUrl(): Selection {
  const params = new URLSearchParams(location.search);
  const epoch = Number(params.get("context_revision"));
  return {
    day: parseLocalDay(params.get("week_start")) ?? localDay(),
    epoch: Number.isSafeInteger(epoch) && epoch > 0 ? epoch : null,
    focused: params.get("view") === "C",
  };
}

function parameters({ day, epoch, focused }: Selection) {
  return { week_start: day, view: focused ? "C" : "A", ...(epoch && { context_revision: String(epoch) }) };
}

function WeeklyReview() {
  const [selection, select] = useState(fromUrl);
  const [context, setContext] = useState(() => getUserSettings().firstDayOfWeek);
  const [epochs, setEpochs] = useState<NonNullable<WeeklyEvidence["reporting_context"]["epochs"]>>([]);
  const [lastScope, setLastScope] = useState<{ key: string; day: string }>();
  const topToggle = useRef<HTMLButtonElement>(null);
  const idle = useRef(true);
  const planSafety = usePlanSafetyHold();
  const query: WeeklyQuery = {
    week_start: selection.day, context_revision: selection.epoch ?? undefined, first_day_of_week: context,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
  const key = JSON.stringify(query);
  const { read, retry } = useRead(readWeek, key);
  const report = read.status === "ready" ? read.data : undefined;
  const scope = { ...selection, day: report?.week_start ?? (lastScope?.key === key ? lastScope.day : selection.day) };
  const canonical = report ? pageHref(route.preview, parameters(scope)) : null;

  useEffect(() => {
    const restore = () => select(fromUrl());
    const preferences = (event: StorageEvent) => {
      if (event.key === "timetrace_user_settings" || event.key === null) setContext(getUserSettings().firstDayOfWeek);
    };
    window.addEventListener("popstate", restore);
    window.addEventListener("storage", preferences);
    return () => {
      window.removeEventListener("popstate", restore);
      window.removeEventListener("storage", preferences);
    };
  }, []);
  useEffect(() => {
    mutations.forEach(event => window.addEventListener(event, retry));
    return () => mutations.forEach(event => window.removeEventListener(event, retry));
  }, [retry]);
  useEffect(() => {
    // Publish the daemon's canonical start only for this completed read; never swap evidence across weeks.
    if (canonical && canonical !== location.pathname + location.search) history.replaceState(null, "", canonical);
  }, [canonical]);
  useEffect(() => {
    if (!report) return;
    setLastScope({ key, day: report.week_start });
    const available = report.reporting_context.epochs;
    if (available) setEpochs(available);
  }, [key, report]);

  function navigate(next: Selection) {
    history.pushState(null, "", pageHref(route.preview, parameters(next)));
    select(next);
  }
  function toggleView() {
    const next = { ...selection, focused: !selection.focused };
    // Switching reading modes does not trigger another read or submit a review.
    history.pushState(null, "", pageHref(route.preview, parameters({ ...scope, focused: next.focused })));
    select(next);
  }

  return <main className="weekly-preview">
    <PreviewNavigation page="weekly" fallback={pageHref(route.current, parameters(scope))} links={previewLinks("weekly", scope.day)} />
    <div className="weekly-reader" data-view={selection.focused ? "C" : "A"}>
      <section className="weekly-toolbar" aria-labelledby="weekly-title">
        <h2 id="weekly-title">{selection.focused ? "Review your week." : "Your week, in perspective."}</h2>
        <div className="weekly-controls">
          <button type="button" onClick={() => navigate({ ...scope, day: shiftDay(scope.day, -7) })}>Previous week</button>
          <button type="button" onClick={() => navigate({ ...scope, day: shiftDay(scope.day, 7) })}>Next week</button>
          <button type="button" className="weekly-review-action" ref={topToggle} onClick={toggleView}>{selection.focused ? "Back to overview" : "Review this week"}</button>
          <button type="button" onClick={retry}>Refresh weekly evidence</button>
        </div>
        <div className="weekly-scope-controls">
          <select className="weekly-epoch" aria-label="Weekly reporting context epoch" value={selection.epoch ?? ""} onChange={event => navigate({ ...scope, epoch: Number(event.currentTarget.value) || null })}>
            <option value="">Automatic historical/current context</option>
            {epochs.map(epoch => <option key={epoch.revision} value={epoch.revision}>
              {`Epoch ${epoch.revision}: ${epoch.timezone}, week start ${epoch.first_day_of_week}`}
            </option>)}
            {selection.epoch && !epochs.some(epoch => epoch.revision === selection.epoch) &&
              <option value={selection.epoch}>Epoch {selection.epoch}</option>}
          </select>
          <details className="weekly-timer-workspace">
            <summary>Timer workspace</summary>
            <ActiveTimers shortcuts={null} holdPlanActions={Boolean(planSafety.operation || planSafety.error)} onTimerPlanChanged={retry} />
            <PlanRecovery {...planSafety} acknowledge={retry} />
            <TaskToTime shortcuts={null} idleValue={idle} />
          </details>
        </div>
        {read.status === "loading" && <p role="status">Reading selected week…</p>}
        {read.status === "failed" && <p role="alert">Weekly evidence unavailable. Refresh retries the read only; no review or settings were submitted.</p>}
      </section>
      <AgendaFocus />
      <AgendaAssignment />
      {report && <Evidence report={report} focused={selection.focused} returnTo={pageHref(route.preview, parameters(scope))} toOverview={() => {
        toggleView();
        topToggle.current?.focus();
      }} />}
    </div>
  </main>;
}

export default function WeeklyPage() {
  return <TimerWorkspaceProvider><WeeklyReview /></TimerWorkspaceProvider>;
}
