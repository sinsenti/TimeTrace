const min = 160;
const limit = 640;
const fallback = 256;
export const planningWidthKey = "timetrace_left_sidebar_width";

export const planningMinWidth = min;
export function planningMaxWidth(workspace: number) {
  return Math.max(min, Math.min(limit, Math.floor(workspace * 0.55), Math.floor(workspace - 330)));
}

export function planningWidth(value: number, max = limit) {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? Math.round(value) : fallback));
}
