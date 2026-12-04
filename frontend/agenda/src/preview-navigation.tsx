import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { PageTimers } from "./calendar/timers";
import { previewRoutes, type PreviewLink, type PreviewPage } from "./preview-routes";
import type { CalendarPreferences, CalendarTimePreferences } from "./calendar/context";
import type { CalendarColorPreferences } from "./calendar/colors";
import "./agenda-navigation.css";
import { AssistantDrawer } from "./assistant/drawer";
import { Notifications } from "./notifications";
import { MobileNavigation } from "./mobile-navigation";
import { hostedNativePlanning, hostedTaskWorkspace, hostedTimerWorkspace, hostedWorkspace } from "./hosted-workspace";

declare global {
  function getUserSettings(): CalendarPreferences & CalendarTimePreferences & CalendarColorPreferences & {
    reportingTimezone?: string; appearance: "light" | "dark"; lightTheme: string; totalsVisible: boolean; calendarDensity: number;
    hideLeftSidebar: boolean | string; lastHideLeftSidebar: boolean; enableVimMotions: boolean;
  };
  function applyAppearance(): void;
  function setAppearancePreference(key: "appearance" | "lightTheme", value: string): void;
}

export function PreviewNavigation({ page, links, timers }: { page: PreviewPage; links: PreviewLink[]; timers?: ReactNode }) {
  const { label } = previewRoutes[page];
  const availableLinks = hostedNativePlanning ? links
    .filter(link => ["Tasks", "Agenda", "Calendar", "Revision", "Habits", "Focus & goals", "Statistics", "Weekly review", "Preferences"].includes(link.label))
    .map(link => {
      if (link.label !== "Calendar") return link;
      // Top-level navigation uses saved defaults; explicit plan/day handoffs keep their own view.
      const destination = new URL(link.href, location.origin);
      destination.searchParams.delete("view");
      return { ...link, href: `${destination.pathname}${destination.search}${destination.hash}` };
    }) : links;
  const desktopNav = useRef<HTMLElement>(null);
  const utilities = useRef<HTMLDivElement>(null);
  const appearance = useRef<HTMLDivElement>(null);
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
  useEffect(() => {
    const group = appearance.current;
    if (!group) return;
    const phone = matchMedia("(max-width: 44rem)");
    function handoff(target: EventTarget | null) {
      if (!phone.matches || !(target instanceof HTMLElement) || !group?.contains(target) ||
        target.getClientRects().length || document.querySelector("dialog[open]")) return;
      utilities.current?.querySelector<HTMLElement>(".assistant-launcher")?.focus({ preventScroll: true });
    }
    const resize = () => handoff(document.activeElement);
    const blurred = (event: FocusEvent) => { if (!event.relatedTarget) handoff(event.target); };
    phone.addEventListener("change", resize);
    window.addEventListener("resize", resize);
    group.addEventListener("focusout", blurred);
    return () => {
      phone.removeEventListener("change", resize);
      window.removeEventListener("resize", resize);
      group.removeEventListener("focusout", blurred);
    };
  }, []);
  return <><header className="agenda-navigation">
    <div className="preview-app-bar">
      <span className="preview-brand">TimeTrace</span>
      <nav ref={desktopNav} className="preview-desktop-nav" aria-label="TimeTrace destinations">
        {hostedTaskWorkspace && !hostedNativePlanning && <>
          {page === "tasks" ? <span aria-current="page">Tasks</span> : <a href="/tasks-preview">Tasks</a>}
          {page === "preferences" ? <span aria-current="page">Preferences</span> : <a href="/settings-preview">Preferences</a>}
        </>}
        {(!hostedTaskWorkspace || hostedNativePlanning) && Object.entries(previewRoutes).map(([key, route]) => {
          const link = availableLinks.find(item => item.label === route.label);
          return key === "taskDetail" ? null : key === page
            ? <span key={key} aria-current="page">{route.label}</span>
            : link && <a key={key} href={link.href}>{link.label}</a>;
        })}
      </nav>
      <div className="preview-utilities" ref={utilities}>
        {!hostedWorkspace && <><AssistantDrawer /><Notifications /></>}
        {!hostedWorkspace && <div className="agenda-appearance" ref={appearance} role="group" aria-label="Appearance">
          <select id="appearance_light_theme" aria-label="Light theme" defaultValue={getUserSettings().lightTheme}
            onChange={event => setAppearancePreference("lightTheme", event.currentTarget.value)}>
            <option value="refined">Refined Archive</option><option value="stone">Soft Stone</option><option value="porcelain">Porcelain</option>
          </select>
          <button type="button" id="appearance_toggle" onClick={() => setAppearancePreference("appearance", getUserSettings().appearance === "light" ? "dark" : "light")}>Dark</button>
        </div>}
      </div>
    </div>
    <h1 className={page === "agenda" || page === "calendar" ? "preview-visually-hidden" : "preview-page-title"}>{label}</h1>
    {(!hostedTaskWorkspace || hostedNativePlanning) && <MobileNavigation page={page} links={availableLinks} focusDesktop={focusDesktop} nativeOnly={false} />}
  </header>
    {page !== "agenda" && (!hostedWorkspace || hostedTimerWorkspace) && (timers ?? <PageTimers focusNotices={false} />)}
  </>;
}
