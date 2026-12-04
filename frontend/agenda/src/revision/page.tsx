import { useEffect, useRef, useState } from "react";
import { PreviewNavigation } from "../preview-navigation";
import { hostedTaskWorkspace } from "../hosted-workspace";
import { previewLinks } from "../preview-routes";
import { revisionContext, revisionHref, type RevisionContext, type Tab } from "./context";
import { DatePicker, DayEditor, History } from "./day";
import type { Session } from "./data";
import { SessionEditor, Sessions } from "./sessions";
import { Scales } from "./scales";
import { TaskEditor, TaskPicker } from "./tasks";
import "./revision.css";

const tabs: [Tab, string][] = [["day", "Day workspace"], ["sessions", "Sessions Review"], ["tasks", "Task Inspector"], ["ratings", "Custom Ratings"]];
const sessionsEnabled = () => !hostedTaskWorkspace && (getUserSettings() as ReturnType<typeof getUserSettings> & { enableSessionReview: boolean }).enableSessionReview !== false;
const path = (context: RevisionContext, current = false) => revisionHref(context.day, context.tab,
  { ...(context.session ? { session: context.session } : {}), ...(context.task ? { task: context.task } : {}) }, current);

export default function RevisionPage() {
  const [context, setContext] = useState(revisionContext);
  const [enableSessions, setEnableSessions] = useState(sessionsEnabled);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(context.tab === "overview");
  const [historyMounted, setHistoryMounted] = useState(historyOpen);
  const [days, setDays] = useState([context.day]);
  const [tasks, setTasks] = useState(context.task ? [context.task] : []);
  const [versions, setVersions] = useState({ history: 0, sessions: 0 });
  const [sessionMounted, mountSessions] = useState(context.tab === "sessions" && enableSessions);
  const [taskMounted, mountTasks] = useState(context.tab === "tasks");
  const returnFocus = useRef<HTMLElement | null>(null);
  const viewNav = useRef<HTMLElement>(null);
  const tab = context.tab === "overview" || (context.tab === "sessions" && !enableSessions) ? "day" : context.tab;

  function retain(owner: RevisionContext) {
    setDays(current => current.includes(owner.day) ? current : [...current, owner.day]);
    if (owner.task) setTasks(current => current.includes(owner.task!) ? current : [...current, owner.task!]);
    if (owner.tab === "sessions" && sessionsEnabled()) mountSessions(true);
    if (owner.tab === "tasks") mountTasks(true);
    if (owner.tab === "overview") { setHistoryOpen(true); setHistoryMounted(true); }
  }
  function update(next: RevisionContext, replace = false) {
    const href = path(next);
    if (href !== location.pathname + location.search + location.hash) {
      if (replace) history.replaceState(null, "", href); else history.pushState(null, "", href);
    }
    retain(next); setContext(next);
  }
  useEffect(() => {
    const restore = () => {
      const next = revisionContext(); retain(next); setContext(next);
      if (next.tab === "day") setHistoryOpen(false);
    };
    const settings = () => setEnableSessions(sessionsEnabled());
    window.addEventListener("popstate", restore); window.addEventListener("hashchange", restore);
    window.addEventListener("storage", settings); window.addEventListener("pageshow", settings);
    return () => {
      window.removeEventListener("popstate", restore); window.removeEventListener("hashchange", restore);
      window.removeEventListener("storage", settings); window.removeEventListener("pageshow", settings);
    };
  }, []);
  useEffect(() => { if (tab === "sessions") mountSessions(true); }, [tab]);
  useEffect(() => {
    const phone = matchMedia("(max-width: 44rem)");
    const nav = viewNav.current;
    function handoff(target: EventTarget | null) {
      if (!(target instanceof HTMLElement) || !nav?.contains(target) || target.getClientRects().length ||
        document.querySelector("dialog[open]")) return;
      nav.querySelector<HTMLElement>(phone.matches ? "select" : "a[aria-current]")?.focus({ preventScroll: true });
    }
    const resize = () => handoff(document.activeElement);
    const blurred = (event: FocusEvent) => { if (!event.relatedTarget) handoff(event.target); };
    phone.addEventListener("change", resize);
    window.addEventListener("resize", resize);
    nav?.addEventListener("focusout", blurred);
    return () => {
      phone.removeEventListener("change", resize);
      window.removeEventListener("resize", resize);
      nav?.removeEventListener("focusout", blurred);
    };
  }, []);
  function select(day: string) {
    if (day === expanded) setExpanded(null);
    update({ ...context, day, session: null });
  }
  function open(row: Session) {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    update({ ...context, session: row.id });
  }
  function close() {
    update({ ...context, session: null }, true);
    requestAnimationFrame(() => {
      const origin = returnFocus.current;
      if (origin?.isConnected && origin.getClientRects().length) origin.focus(); else viewNav.current?.focus();
    });
  }
  const changedDay = () => setVersions(old => ({ ...old, history: old.history + 1 }));
  const dayActive = tab === "day";
  return <>
    <PreviewNavigation page="revision" links={previewLinks("revision", context.day)} />
    <main className="preview-page-frame preview-centered-content revision-page">
      {hostedTaskWorkspace && <p>Local PostgreSQL qualification: task and day reviews only. Session editing and session ratings are unavailable; recorded evidence is read only.</p>}
      <nav className="revision-tabs" aria-label="Revision views" ref={viewNav} tabIndex={-1}>
        <label className="revision-section-picker">Section
          <select value={tab} onChange={event => update({ ...context, tab: event.currentTarget.value as Tab, session: null })}>
            {tabs.filter(([id]) => id !== "sessions" || enableSessions).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        {tabs.filter(([id]) => id !== "sessions" || enableSessions).map(([id, label]) => <a key={id} aria-current={tab === id ? "page" : undefined}
          href={path({ ...context, tab: id, session: null })} onClick={e => {
            if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault(); update({ ...context, tab: id, session: null });
          }}>{label}</a>)}
      </nav>
      <section className="revision-days" hidden={!dayActive} aria-label="Day workspace">
        <div className="revision-line revision-toolbar">
          <h2>Day workspace</h2>
          <DatePicker day={context.day} select={select} />
        </div>
        {[
          ...days.filter(day => day === context.day).map(day => <DayEditor key={day} day={day} active={dayActive}
            open={open} changed={changedDay} evidenceVersion={versions.sessions} />),
          <div className="revision-history-area" key="history">
          <button type="button" aria-expanded={historyOpen} aria-controls="revision-history" onClick={() => {
            setHistoryOpen(!historyOpen); setHistoryMounted(true);
            update({ ...context, tab: historyOpen ? "day" : "overview" });
          }}>{historyOpen ? "Hide history" : "Show history"}</button>
          <div id="revision-history" hidden={!historyOpen}>{historyMounted && <History day={context.day} expanded={expanded} version={versions.history} select={day => {
            if (day) retain({ ...context, day }); setExpanded(day);
          }} />}</div>
          </div>,
          ...days.filter(day => day !== context.day).map(day => <DayEditor key={day} day={day}
            active={dayActive && historyOpen && day === expanded} open={open} changed={changedDay} evidenceVersion={versions.sessions} promote={() => select(day)} />),
        ]}
      </section>
      {sessionMounted && <div hidden={tab !== "sessions"}><Sessions version={versions.sessions} open={open} /></div>}
      {taskMounted && <section hidden={tab !== "tasks"} aria-label="Task Inspector workspace" className="revision-stack">
        <TaskPicker select={task => update({ ...context, task, session: null })} task={context.task} />
        {tasks.map(id => <TaskEditor key={id} id={id} active={id === context.task} open={open} returnTo={path(context)} />)}
      </section>}
      {tab === "ratings" && <Scales />}
      {context.session && <SessionEditor key={context.session} id={context.session} close={close} returnTo={path(context)}
        jump={session => update({ ...context, session })} changed={deleted => {
          setVersions(old => ({ history: old.history + 1, sessions: old.sessions + 1 }));
          if (deleted) close();
        }} />}
    </main>
  </>;
}
