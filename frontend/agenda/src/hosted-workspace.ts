// Only the opt-in PostgreSQL qualification shell emits this marker.
// Any marked shell fails closed; only a successful capability + Preferences read opens it.
export const hostedTaskWorkspace = typeof document !== "undefined" &&
  document.querySelector('meta[name="timetrace-workspace"]') !== null;
