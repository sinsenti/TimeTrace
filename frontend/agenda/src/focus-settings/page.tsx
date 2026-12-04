import { useEffect, useRef, useState } from "react";
import { PageTimers } from "../calendar/timers";
import { localDay, parseLocalDay } from "../local-day";
import { PreviewNavigation } from "../preview-navigation";
import { pageHref, previewLinks, previewRoutes } from "../preview-routes";
import { useTimerWorkspace } from "../timer-workspace";
import { FocusSettings, type Target } from "./focus";
import { GoalSettingsPanels } from "./goals";
import "./page.css";

type Tab = "focus" | "goals";

function FocusPage() {
  const { control, state } = useTimerWorkspace();
  const [openTimers, revealTimers] = useState(0);
  const [query] = useState(() => new URLSearchParams(location.search));
  const [tab, setTab] = useState<Tab>(() => query.get("tab") === "focus" ? "focus" : "goals");
  const [target, setTarget] = useState<Target>(() => query.get("scope") === "timer" && query.get("timer") ?
    { scope: "timer", id: query.get("timer") } : { scope: "defaults" });
  const requested = useRef(query.get("timer"));
  const day = parseLocalDay(query.get("date")) ?? localDay();
  const entry = query.get("entry");

  useEffect(() => {
    if (!state.fresh || !requested.current) return;
    control.select(requested.current); // Exact selection only; a link never mutates the timer.
    requested.current = null;
  }, [control, state.fresh]);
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
  return <main className="preview-page-frame focus-settings-page">
    <PreviewNavigation page="focus" links={links} timers={<PageTimers keyboard focusNotices openRequest={openTimers}
      onSelectTimer={id => { if (target.scope === "timer" && target.id !== id) change(tab, { scope: "timer", id }); }} />} />
    <div className="focus-settings-content preview-centered-content">
      <p className="focus-intro">Choose your targets and how you want to focus. <a href="#timers-title"
        onClick={() => revealTimers(value => value + 1)}>{state.receipt ? "Go to timer operation recovery" : "Go to active timers"}</a></p>
      <nav className="focus-settings-tabs" aria-label="Timer settings sections">
        <button type="button" aria-pressed={tab === "goals"} onClick={() => change("goals", target)}>Goals</button>
        <button type="button" aria-pressed={tab === "focus"} onClick={() => change("focus", target)}>Focus &amp; breaks</button>
      </nav>
      <div hidden={tab !== "focus"}><FocusSettings target={target} changeTarget={next => change("focus", next)} /></div>
      <GoalSettingsPanels focusOpen={tab === "focus"} weekly={weekly} />
    </div>
  </main>;
}

export default FocusPage;
