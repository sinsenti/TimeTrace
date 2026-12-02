// Only the opt-in PostgreSQL qualification shell emits this capability marker.
// The daemon keeps its existing full workflow; browser preferences cannot enable hosting.
const marker = typeof document === "undefined" ? null : document.querySelector('meta[name="timetrace-workspace"]');
const capability = marker?.getAttribute("content") ?? null;
export const hostedNativePlanning = capability === "hosted-native-plans";
export const hostedTaskWorkspace = Boolean(marker);
export const hostedTaskManagement = (hostedNativePlanning || capability === "hosted-task-create-read") &&
  document.querySelector('meta[name="timetrace-task-management"]')?.getAttribute("content") === "enabled";
export const taskManagementAvailable = !hostedTaskWorkspace || hostedTaskManagement;
export const hostedTimerWorkspace = hostedTaskWorkspace &&
  document.querySelector('meta[name="timetrace-timer-controls"]')?.getAttribute("content") === "start-pause-resume";
export const hostedHabitsWorkspace = hostedNativePlanning;
// Unknown marked shells also fail closed; storage cannot opt into hosted capabilities.
export const hostedWorkspace = marker !== null;
