import { useCallback, useEffect, useRef } from "react";
import { previewRoutes, type PreviewLink, type PreviewPage } from "./preview-routes";
import type { CalendarPreferences, CalendarTimePreferences } from "./calendar/context";
import type { CalendarColorPreferences } from "./calendar/colors";
import "./agenda-navigation.css";
import { AssistantDrawer } from "./assistant/drawer";
import { Notifications } from "./notifications";
import { MobileNavigation } from "./mobile-navigation";

declare global {
  function getUserSettings(): CalendarPreferences & CalendarTimePreferences & CalendarColorPreferences & {
    appearance: "light" | "dark"; lightTheme: string; totalsVisible: boolean; calendarDensity: number;
    hideLeftSidebar: boolean | string; lastHideLeftSidebar: boolean; enableVimMotions: boolean;
  };
  function applyAppearance(): void;
  function setAppearancePreference(key: "appearance" | "lightTheme", value: string): void;
}

export function PreviewNavigation({ page, links }: { page: PreviewPage; links: PreviewLink[] }) {
  const { label } = previewRoutes[page];
  const desktopNav = useRef<HTMLElement>(null);
  const focusDesktop = useCallback(() => desktopNav.current?.querySelector<HTMLElement>("a[href]") ?? null, []);
  useEffect(() => {
    document.title = `TimeTrace ${label}`;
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
    <div className="preview-app-bar">
      <span className="preview-brand">TimeTrace</span>
      <nav ref={desktopNav} className="preview-desktop-nav" aria-label="TimeTrace destinations">
        {Object.entries(previewRoutes).map(([key, route]) => {
          const link = links.find(item => item.label === route.label);
          return key === "taskDetail" ? null : key === page
            ? <span key={key} aria-current="page">{route.label}</span>
            : link && <a key={key} href={link.href}>{link.label}</a>;
        })}
      </nav>
      <div className="preview-utilities">
        <AssistantDrawer />
        <Notifications />
        <div className="agenda-appearance" role="group" aria-label="Appearance">
          <select id="appearance_light_theme" aria-label="Light theme" defaultValue={getUserSettings().lightTheme}
            onChange={event => setAppearancePreference("lightTheme", event.currentTarget.value)}>
            <option value="refined">Refined Archive</option><option value="stone">Soft Stone</option><option value="porcelain">Porcelain</option>
          </select>
          <button type="button" id="appearance_toggle" onClick={() => setAppearancePreference("appearance", getUserSettings().appearance === "light" ? "dark" : "light")}>Dark</button>
        </div>
      </div>
    </div>
    <h1 className={page === "agenda" || page === "calendar" ? "preview-visually-hidden" : "preview-page-title"}>{label}</h1>
    <MobileNavigation page={page} links={links} focusDesktop={focusDesktop} />
  </header>;
}
