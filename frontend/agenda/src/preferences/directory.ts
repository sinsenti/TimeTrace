export type PreferencesCategory = "browser" | "google" | "ai" | "providers";
export type MobilePreferencesCategory = PreferencesCategory | "directory";

export const preferencesCategories = [
  { id: "browser", label: "Browser preferences", description: "Appearance, Calendar, Tasks and keyboard preferences." },
  { id: "google", label: "Google Calendar", description: "Connection, calendars and optional sync destinations." },
  { id: "ai", label: "AI behavior", description: "Scheduling, privacy, data access and custom instructions." },
  { id: "providers", label: "Providers", description: "Model configurations and masked saved keys." },
] as const;

export function mobilePreferencesCategory(search: string, hash: string): MobilePreferencesCategory {
  const query = new URLSearchParams(search);
  const category = query.get("category");
  if (category === "ai" || category === "providers") return category;
  if (category === "google" || hash === "#google-calendar" || query.has("google")) return "google";
  // Retain the existing Browser fallback for explicit, unrecognized categories.
  return category !== null ? "browser" : "directory";
}

export function preferencesCategoryHref(search: string, category: PreferencesCategory): string {
  const query = new URLSearchParams(search);
  query.delete("google");
  if (category === "google") query.delete("category");
  else query.set("category", category);
  return `/settings-preview${query.size ? `?${query}` : ""}${category === "google" ? "#google-calendar" : ""}`;
}

export function preferencesDirectoryHref(search: string, category: PreferencesCategory): string {
  const query = new URLSearchParams(search);
  query.delete("category");
  query.delete("google");
  return `/settings-preview${query.size ? `?${query}` : ""}#preferences-category-${category}`;
}
