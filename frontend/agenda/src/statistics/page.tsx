import { useEffect, useState } from "react";
import { PreviewNavigation } from "../preview-navigation";
import { pageHref, previewLinks, previewRoutes } from "../preview-routes";
import { localDay, parseLocalDay } from "../local-day";
import { useRead } from "../use-read";
import { dashboardPreference, getContext, readDashboard, readDashboards } from "./data";
import { DashboardWidgets } from "./widgets";
import "./statistics.css";

const route = previewRoutes.statistics;

function selection() {
  return new URLSearchParams(location.search).get("dashboard");
}

export default function StatisticsPage() {
  const [requested, setRequested] = useState(selection);
  const [remembered, setRemembered] = useState(() => localStorage.getItem(dashboardPreference));
  const [context, setContext] = useState(getContext);
  const { read, retry } = useRead(readDashboards, "");
  const dayParam = parseLocalDay(new URLSearchParams(location.search).get("date"));
  const day = dayParam ?? localDay();
  const dashboards = read.status === "ready" ? read.data : undefined;
  const active = dashboards?.find(row => row.id === (requested ?? remembered)) ?? (!requested ? dashboards?.[0] : undefined);

  useEffect(() => {
    const onPop = () => setRequested(selection());
    const sync = () => setContext(previous => {
      const next = getContext();
      return previous.first_day_of_week === next.first_day_of_week && previous.timezone === next.timezone ? previous : next;
    });
    window.addEventListener("popstate", onPop);
    window.addEventListener("storage", sync);
    window.addEventListener("pageshow", sync);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("storage", sync);
      window.removeEventListener("pageshow", sync);
    };
  }, []);

  useEffect(() => {
    if (active) localStorage.setItem(dashboardPreference, active.id);
  }, [active]);

  function dashboardHref(id: string) {
    return pageHref(route.preview, { ...(dayParam ? { date: day } : {}), dashboard: id });
  }

  function adopt(id: string) {
    // Preserve the implicit original selection before the first push, so Back doesn't
    // resolve against the newly remembered dashboard instead.
    if (!requested && active) history.replaceState(null, "", dashboardHref(active.id));
    history.pushState(null, "", dashboardHref(id));
    setRemembered(id);
    setRequested(id);
  }

  const fallbackId = active?.id ?? requested;
  const fallback = pageHref(route.current, fallbackId ? { dashboard: fallbackId } : {});
  return <>
    <PreviewNavigation page="statistics" fallback={fallback} links={previewLinks("statistics", day)} />
    <main className="statistics-preview">
      <p>Saved reports, independent ranges and comparisons. <a href={fallback}>Manage reports in current Statistics</a>.</p>
      {read.status === "failed" && <p role="alert">Could not load dashboards. <button onClick={retry}>Retry dashboards</button></p>}
      {read.status === "loading" && <p role="status">Loading dashboards…</p>}
      {dashboards && <nav className="statistics-tabs" aria-label="Saved dashboards">
        {dashboards.map(row => <a key={row.id} href={dashboardHref(row.id)}
          aria-current={row.id === active?.id ? "page" : undefined}
          onClick={event => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
            event.preventDefault();
            if (row.id !== active?.id) adopt(row.id);
          }}>{row.name}</a>)}
      </nav>}
      {dashboards && !active && <p role="status">
        {requested ? "That saved dashboard is no longer available. Choose another dashboard." : "No saved dashboards."}
        {" "}<button onClick={retry}>Refresh dashboard list</button>
      </p>}
      {active && <Dashboard key={active.id} id={active.id} name={active.name} context={context} refreshContext={() => setContext(getContext())} />}
    </main>
  </>;
}

function Dashboard({ id, name, context, refreshContext }: {
  id: string; name: string; context: ReturnType<typeof getContext>; refreshContext: () => void;
}) {
  const { read, retry } = useRead(readDashboard, id);
  return <section aria-labelledby="statistics-dashboard-title">
    <header className="statistics-dashboard-header">
      <h2 id="statistics-dashboard-title">{read.status === "ready" ? read.data.name : name}</h2>
      <button onClick={() => { refreshContext(); retry(); }}>Refresh</button>
    </header>
    <p className="statistics-note">Requested timezone: {context.timezone}. Week starts {context.first_day_of_week === 0 ? "Sunday" : "Monday"}. Session buckets use the local start day.</p>
    {read.status === "loading" && <p role="status">Loading dashboard…</p>}
    {read.status === "failed" && <p role="alert">Could not load this dashboard. <button onClick={retry}>Retry dashboard</button></p>}
    {read.status === "ready" && <DashboardWidgets key={JSON.stringify(context)} widgets={read.data.widgets} context={context} />}
  </section>;
}
