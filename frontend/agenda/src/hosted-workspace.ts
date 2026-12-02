// Only the opt-in PostgreSQL qualification shell emits this capability marker.
// The daemon keeps its existing full workflow; browser preferences cannot enable hosting.
const capability = typeof document === "undefined" ? null :
  document.querySelector('meta[name="timetrace-workspace"]')?.getAttribute("content");
export const hostedNativePlanning = capability === "hosted-native-plans";
export const hostedTaskWorkspace = hostedNativePlanning || capability === "hosted-task-create-read";

export const hostedTimerWorkspace = hostedTaskWorkspace &&
  document.querySelector('meta[name="timetrace-timer-controls"]')?.getAttribute("content") === "start-pause-resume";

export const hostedHabitsWorkspace = hostedNativePlanning;
export const hostedWorkspace = hostedTaskWorkspace;
