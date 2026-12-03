import { lazy, Suspense, useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { previewRoutes } from "./preview-routes";
import { hostedTaskWorkspace, hostedTimerWorkspace, hostedNativePlanning, hostedWorkspace } from "./hosted-workspace";
import "./styles.css";
import { loadHostedPreferences } from "./preferences/hosted-state";
import { GoogleProvider } from "./google/state";
import { TimerWorkspaceProvider } from "./timer-workspace";
import "./google/google.css";

const pages = {
  "/all-day-events-preview": lazy(() => import("./all-day-events-page")),
  [previewRoutes.agenda.preview]: lazy(() => import("./agenda-page")),
  [previewRoutes.calendar.preview]: lazy(() => import("./calendar/page")),
  [previewRoutes.tasks.preview]: lazy(() => import("./tasks/page")),
  [previewRoutes.taskDetail.preview]: lazy(() => import("./task-detail/page")),
  [previewRoutes.statistics.preview]: lazy(() => import("./statistics/page")),
  [previewRoutes.habits.preview]: lazy(() => import("./habits/page")),
  [previewRoutes.revision.preview]: lazy(() => import("./revision/page")),
  [previewRoutes.focus.preview]: lazy(() => import("./focus-settings/page")),
  [previewRoutes.weekly.preview]: lazy(() => import("./weekly/page")),
  [previewRoutes.preferences.preview]: lazy(() => import("./preferences/page")),
};
const path = location.pathname as keyof typeof pages;
const Page = pages[path] ?? pages[previewRoutes.agenda.preview]; // Vite's local root opens Agenda.
function HostedWorkspace() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    void loadHostedPreferences().then(() => { if (active) setReady(true); }).catch(() => {
      if (active) setError("Workspace unavailable. Preferences and supported capabilities could not be loaded.");
    });
    return () => { active = false; };
  }, [attempt]);
  if (!ready) return <main><p role="status">{error || "Loading workspace Preferences…"}</p>
    {error && <button onClick={() => { setError(""); retry(value => value + 1); }}>Retry workspace</button>}</main>;
  const enabled = [previewRoutes.tasks.preview, previewRoutes.preferences.preview,
    ...(hostedNativePlanning ? [previewRoutes.agenda.preview, previewRoutes.calendar.preview,
      "/all-day-events-preview", previewRoutes.taskDetail.preview, previewRoutes.revision.preview, previewRoutes.habits.preview, previewRoutes.focus.preview, previewRoutes.statistics.preview, previewRoutes.weekly.preview] : [])];
  if (!hostedTaskWorkspace || !enabled.includes(path)) {
    return <main><p>This page is unavailable on hosted.</p><a href="/tasks-preview">Tasks</a></main>;
  }
  return hostedTimerWorkspace ? <TimerWorkspaceProvider><Page /></TimerWorkspaceProvider> : <Page />;
}

createRoot(document.getElementById("root")!).render(<Suspense fallback={<main><p role="status">Loading TimeTrace…</p></main>}>
  {hostedWorkspace ? <HostedWorkspace /> : <GoogleProvider><TimerWorkspaceProvider><Page /></TimerWorkspaceProvider></GoogleProvider>}
</Suspense>);
