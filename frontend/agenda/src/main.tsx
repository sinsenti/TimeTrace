import { lazy, Suspense, useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { previewRoutes } from "./preview-routes";
import { hostedTaskWorkspace } from "./hosted-workspace";
import "./styles.css";
import { loadHostedPreferences } from "./preferences/hosted-state";
import { GoogleProvider } from "./google/state";
import { TimerWorkspaceProvider } from "./timer-workspace";
import "./google/google.css";

const pages = {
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
  if (path !== previewRoutes.tasks.preview && path !== previewRoutes.preferences.preview) {
    return <main><p>This page is unavailable on hosted.</p><a href="/tasks-preview">Tasks</a></main>;
  }
  return <Page />;
}

createRoot(document.getElementById("root")!).render(<Suspense fallback={<main><p role="status">Loading TimeTrace…</p></main>}>
  {hostedTaskWorkspace ? <HostedWorkspace /> : <GoogleProvider><TimerWorkspaceProvider><Page /></TimerWorkspaceProvider></GoogleProvider>}
</Suspense>);
