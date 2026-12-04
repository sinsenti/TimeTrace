// The legacy settings script remains the source of defaults, validation and storage.
export const storageKey = "timetrace_user_settings";

export const totalsSelectField = ["hideRightSidebar", "Range Totals sidebar", [
  ["auto", "Use remembered Totals visibility"], ["false", "Always show"], ["true", "Always hide"],
]] as const;
export const totalsCheckField = ["totalsVisible", "Remember Totals as visible"] as const;
export const vimCheckField = ["enableVimMotions", "Enable Vim keyboard shortcuts"] as const;

export const selectFields = [
  ["appearance", "Appearance", [["light", "Light"], ["dark", "Dark"]]],
  ["lightTheme", "Light treatment", [["refined", "Refined Archive"], ["stone", "Soft Stone"], ["porcelain", "Porcelain"]]],
  ["theme", "Dark / automatic task-color palette", [
    ["midnight", "Midnight"], ["nord", "Nord"], ["dracula", "Dracula"], ["cyberpunk", "Cyberpunk"], ["monokai", "Monokai"],
  ]],
  ["taskView", "Preferred Tasks view", [["kanban", "Kanban"], ["grouped", "Grouped list"], ["outline", "Outline + inspector"]]],
  ["defaultView", "Starting Calendar view", [
    ["auto", "Remember last view"], ["timeGridDay", "Day"], ["timeGridThreeDay", "3 day"], ["timeGridWeek", "Week"], ["dayGridMonth", "Month"],
  ]],
  ["firstDayOfWeek", "First day of week", [[1, "Monday"], [0, "Sunday"]]],
  ["slotDuration", "Calendar slot / default session duration", [
    ["auto", "Remember last slot"], [15, "15 minutes"], [30, "30 minutes"], [45, "45 minutes"], [60, "60 minutes"],
  ]],
  ["calendarDensity", "Calendar density", [[56, "Compact — 56 px/hour"], [72, "Comfortable — 72 px/hour"], [88, "Spacious — 88 px/hour"]]],
  ["hideLeftSidebar", "Tasks sidebar", [["auto", "Remember last visibility"], ["false", "Always show"], ["true", "Always hide"]]],
  totalsSelectField,
] as const;

export const hostedSelectFields = selectFields.filter(([key]) =>
  ["appearance", "lightTheme", "theme", "defaultView", "firstDayOfWeek", "slotDuration", "calendarDensity"].includes(key));

export const checkFields = [
  vimCheckField,
  ["enableSessionReview", "Show Session Review in Revision"],
  ["idleDetectorEnabled", "Enable inactivity detection (also updates this daemon)"],
  ["autoScrollNow", "Scroll Calendar to the current hour on load"],
  totalsCheckField,
] as const;

type SelectKey = (typeof selectFields)[number][0];
type CheckKey = (typeof checkFields)[number][0];
type SidebarKey = "hideLeftSidebar" | "hideRightSidebar";
export type Fields = Record<Exclude<SelectKey, SidebarKey>, string | number> & Record<SidebarKey, string> & Record<CheckKey, boolean>;
type Saved = Omit<Fields, SidebarKey> & Record<SidebarKey, string | boolean> & Record<string, unknown>;

declare global {
  function saveUserSettings(settings: Record<string, unknown>): void;
  function reshuffleAutoColors(): void;
}

export function readSettings() {
  // getUserSettings intentionally falls back on unavailable storage for readers,
  // but an editor must distinguish blocked storage from an empty browser.
  localStorage.getItem(storageKey);
  return getUserSettings() as unknown as Saved;
}

export function formValues(saved: Saved): Fields {
  return { ...saved, hideLeftSidebar: String(saved.hideLeftSidebar), hideRightSidebar: String(saved.hideRightSidebar) };
}

export const fieldKeys = [...selectFields.map(([key]) => key), ...checkFields.map(([key]) => key)];

export function editField<K extends keyof Fields>(draft: Fields, key: K, value: Fields[K]): Fields {
  const next = { ...draft, [key]: value };
  if (key === "hideRightSidebar" && value !== "auto") next.totalsVisible = value === "false";
  if (key === "totalsVisible") next.hideRightSidebar = "auto";
  return next;
}

export function collectChanges(saved: Saved, draft: Fields, current: Saved): Partial<Fields> & { lastHideRightSidebar?: boolean } {
  const baseline = formValues(saved);
  const currentValues = formValues(current);
  const changes: Partial<Fields> & { lastHideRightSidebar?: boolean } = {};
  // A change to either Totals control can imply changes to the other and to its remembered value.
  const totalsChanged = baseline.totalsVisible !== draft.totalsVisible;
  const policyChanged = baseline.hideRightSidebar !== draft.hideRightSidebar;
  const totalsValue = policyChanged && draft.hideRightSidebar !== "auto" ? draft.hideRightSidebar === "false" : draft.totalsVisible;
  const expected = { ...draft, totalsVisible: totalsValue };
  for (const key of fieldKeys) {
    if (baseline[key] === expected[key] &&
      !(key === "totalsVisible" && policyChanged && draft.hideRightSidebar !== "auto") &&
      !(key === "hideRightSidebar" && totalsChanged && draft.hideRightSidebar === "auto")) continue;
    const actual = currentValues[key];
    if (actual !== baseline[key] && actual !== expected[key]) {
      throw new Error("This preference changed elsewhere. Cancel changes to reload saved values before editing it again.");
    }
    Object.assign(changes, { [key]: expected[key] });
  }
  if (totalsChanged && draft.hideRightSidebar === "auto") changes.lastHideRightSidebar = !totalsValue;
  return changes;
}
