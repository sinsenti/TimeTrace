// Capability markers come only from the opt-in PostgreSQL shell, not browser preferences.
const workspace = typeof document === "undefined" ? null : document.querySelector('meta[name="timetrace-workspace"]');
const capability = workspace?.getAttribute("content");
export const hostedNativePlanning = capability === "hosted-native-plans";
export const hostedTaskWorkspace = Boolean(workspace);
export const hostedTaskManagement = (hostedNativePlanning || capability === "hosted-task-create-read") &&
  document.querySelector('meta[name="timetrace-task-management"]')?.getAttribute("content") === "enabled";
export const taskManagementAvailable = !hostedTaskWorkspace || hostedTaskManagement;
export const hostedTimerWorkspace = hostedTaskWorkspace &&
  document.querySelector('meta[name="timetrace-timer-controls"]')?.getAttribute("content") === "start-pause-resume";
export const hostedHabitsWorkspace = hostedNativePlanning;
export const hostedWorkspace = hostedTaskWorkspace;
