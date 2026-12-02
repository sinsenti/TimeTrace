// Only the opt-in PostgreSQL qualification shell emits this capability marker.
// The daemon keeps its existing full workflow; no hostname or browser preference enables hosting.
export const hostedTaskWorkspace = typeof document !== "undefined" &&
  document.querySelector('meta[name="timetrace-workspace"]')?.getAttribute("content") === "hosted-task-create-read";

export const hostedHabitsWorkspace = typeof document !== "undefined" &&
  document.querySelector('meta[name="timetrace-workspace"]')?.getAttribute("content") === "hosted-habits";
export const hostedWorkspace = hostedTaskWorkspace || hostedHabitsWorkspace;
