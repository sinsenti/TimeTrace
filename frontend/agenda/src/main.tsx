import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { previewRoutes } from "./preview-routes";
import { hostedTaskWorkspace, hostedTimerWorkspace } from "./hosted-workspace";
import "./styles.css";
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
createRoot(document.getElementById("root")!).render(<Suspense fallback={<main><p role="status">Loading TimeTrace…</p></main>}>
  {hostedTaskWorkspace
    ? hostedTimerWorkspace ? <TimerWorkspaceProvider><Page /></TimerWorkspaceProvider> : <Page />
    : <GoogleProvider><TimerWorkspaceProvider><Page /></TimerWorkspaceProvider></GoogleProvider>}
</Suspense>);
