import { useEffect, useRef, useState } from "react";
import { ActiveTimers } from "../active-timers";
import { AgendaFocus } from "../agenda-focus";
import { bindAgendaShortcuts, type LauncherShortcuts, type TimerShortcuts } from "../agenda-keyboard";
import { localDay, parseLocalDay } from "../local-day";
import { PlanRecovery, usePlanSafetyHold } from "../plan-confirmation";
import { PreviewNavigation } from "../preview-navigation";
import { pageHref, previewLinks, previewRoutes } from "../preview-routes";
import { TaskToTime } from "../task-to-time";
import { TimerWorkspaceProvider, useTimerWorkspace } from "../timer-workspace";
import { FocusSettings, type Target } from "./focus";
import { GoalSettingsPanels } from "./goals";
import "./page.css";

type Tab = "focus" | "goals";

function FocusPage() {
  const { control, state } = useTimerWorkspace();
  const planHold = usePlanSafetyHold();
  const [query] = useState(() => new URLSearchParams(location.search));
  const [tab, setTab] = useState<Tab>(() => query.get("tab") === "focus" ? "focus" : "goals");
  const [target, setTarget] = useState<Target>(() => query.get("scope") === "timer" && query.get("timer") ?
    { scope: "timer", id: query.get("timer") } : { scope: "defaults" });
  const requested = useRef(query.get("timer"));
  const timerShortcuts = useRef<TimerShortcuts>(null);
  const launcherShortcuts = useRef<LauncherShortcuts>(null);
  const idle = useRef(true);
  const launcherPanel = useRef<HTMLDetailsElement>(null);
  const day = parseLocalDay(query.get("date")) ?? localDay();
  const entry = query.get("entry");

  useEffect(() => {
    if (!state.fresh || !requested.current) return;
    control.select(requested.current); // Exact selection only; a link never mutates the timer.
    requested.current = null;
  }, [control, state.fresh]);
  useEffect(() => bindAgendaShortcuts(document, {
    select: index => timerShortcuts.current?.select(index), toggle: () => timerShortcuts.current?.toggle(),
    stop: () => timerShortcuts.current?.stop(), search: () => {
      if (launcherPanel.current) launcherPanel.current.open = true;
      launcherShortcuts.current?.search();
    }, start: () => { if (launcherPanel.current?.open) launcherShortcuts.current?.start(); },
  }), []);

  function navigation(section: Tab, next: Target) {
    const params = new URLSearchParams(location.search);
    params.set("tab", section);
    if (next.scope === "timer") {
      params.set("scope", "timer");
      if (next.id) params.set("timer", next.id); else params.delete("timer");
    } else params.delete("scope"); // Keep the timer deep link for the workspace even in the default settings scope.
    return Object.fromEntries(params);
  }
  function change(section: Tab, next: Target) {
    setTab(section);
    setTarget(next);
    history.replaceState(null, "", pageHref(previewRoutes.focus.preview, navigation(section, next)));
  }
  const timer = target.scope === "timer" ? target.id : state.selectedTimerId;
  const links = previewLinks("focus", day, {
    agenda: pageHref(previewRoutes.agenda.preview, { date: day, ...(entry ? { entry } : {}), ...(timer ? { timer } : {}) }),
  });
  const weekly = links.find(link => link.label === previewRoutes.weekly.label)!.href;
  return <main className="focus-settings-page">
    <PreviewNavigation page="focus" fallback={pageHref(previewRoutes.focus.current, navigation(tab, target))} links={links} />
    <div className="focus-settings-content">
      <p className="focus-intro">Choose your targets and how you want to focus. <a href="#timers-title">{state.receipt ? "Go to timer operation recovery" : "Go to active timers"}</a></p>
      <AgendaFocus />
      <nav className="focus-settings-tabs" aria-label="Timer settings sections">
        <button type="button" aria-pressed={tab === "goals"} onClick={() => change("goals", target)}>Goals</button>
        <button type="button" aria-pressed={tab === "focus"} onClick={() => change("focus", target)}>Focus &amp; breaks</button>
      </nav>
      <div hidden={tab !== "focus"}><FocusSettings target={target} changeTarget={next => change("focus", next)} /></div>
      <GoalSettingsPanels focusOpen={tab === "focus"} weekly={weekly} />
      <PlanRecovery {...planHold} acknowledge={() => void control.refresh()} />
      <ActiveTimers shortcuts={timerShortcuts} holdPlanActions={Boolean(planHold.operation || planHold.error)} onTimerPlanChanged={() => {}}
        onSelectTimer={id => { if (target.scope === "timer" && target.id !== id) change(tab, { scope: "timer", id }); }} />
      <details className="panel" ref={launcherPanel}><summary>Start another timer</summary><TaskToTime shortcuts={launcherShortcuts} idleValue={idle} /></details>
    </div>
  </main>;
}

export default function FocusSettingsPage() {
  return <TimerWorkspaceProvider><FocusPage /></TimerWorkspaceProvider>;
}
