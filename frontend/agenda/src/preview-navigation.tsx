import { useEffect } from "react";
import { previewRoutes, type PreviewLink, type PreviewPage } from "./preview-routes";
import type { CalendarPreferences, CalendarTimePreferences } from "./calendar/context";
import "./agenda-navigation.css";

declare global {
  function getUserSettings(): CalendarPreferences & CalendarTimePreferences & { appearance: "light" | "dark"; lightTheme: string; totalsVisible: boolean };
  function applyAppearance(): void;
  function setAppearancePreference(key: "appearance" | "lightTheme", value: string): void;
}

export function PreviewNavigation({ page, fallback, links }: { page: PreviewPage; fallback: string; links: PreviewLink[] }) {
  const { label } = previewRoutes[page];
  useEffect(() => {
    document.title = `TimeTrace ${label} preview`;
    applyAppearance(); // Sync the shared controls once React has mounted them.
    function onStorage(event: StorageEvent) {
      if (event.key === "timetrace_user_settings" || event.key === null) applyAppearance();
    }
    const onPageShow = () => applyAppearance();
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [label]);
  return <header className="agenda-navigation">
    <div className="masthead">
      <div><p className="eyebrow">TimeTrace · Preview</p><h1>{label}</h1></div>
      <a href={fallback}>Back to current {label}</a>
    </div>
    <nav aria-label="TimeTrace destinations (open in new tabs)">
      {links.map(({ label, href }) => <a key={label} href={href} target="_blank" rel="noopener">{label}</a>)}
    </nav>
    <div className="agenda-appearance" role="group" aria-label="Appearance">
      <select id="appearance_light_theme" aria-label="Light theme" defaultValue={getUserSettings().lightTheme}
        onChange={event => setAppearancePreference("lightTheme", event.currentTarget.value)}>
        <option value="refined">Refined Archive</option><option value="stone">Soft Stone</option><option value="porcelain">Porcelain</option>
      </select>
      <button type="button" id="appearance_toggle" onClick={() => setAppearancePreference("appearance", getUserSettings().appearance === "light" ? "dark" : "light")}>Dark</button>
    </div>
  </header>;
}
