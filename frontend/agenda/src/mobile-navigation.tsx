import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { PlanDialog } from "./plan-shared";
import { previewRoutes, type PreviewLink, type PreviewPage } from "./preview-routes";

const phoneWidth = "(max-width: 44rem)";
const tabs = ["agenda", "calendar", "tasks"] as const;
type Tab = typeof tabs[number];
const rest = ["statistics", "habits", "revision", "focus", "weekly", "preferences"] as const;
const icons: Record<Tab | "more", string> = {
  agenda: "M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h6",
  calendar: "M4 6h16v14H4z M8 3v5 M16 3v5 M4 11h16 M8 15h1 M12 15h1 M16 15h1",
  tasks: "M4 7l2 2 3-4 M11 7h9 M4 16l2 2 3-4 M11 16h9",
  more: "M5 12h.01 M12 12h.01 M19 12h.01",
};

function TabIcon({ name }: { name: Tab | "more" }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d={icons[name]} fill="none" stroke="currentColor" strokeWidth={name === "more" ? 3 : 1.8}
      strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function MobileNavigation({ page, links, focusDesktop, nativeOnly = false }: {
  page: PreviewPage; links: PreviewLink[]; focusDesktop: () => HTMLElement | null; nativeOnly?: boolean;
}) {
  const [launcher, setLauncher] = useState<HTMLButtonElement>();
  const moreSelected = rest.some(key => page === key);
  useEffect(() => {
    if (!launcher) return;
    const media = matchMedia(phoneWidth);
    const closeOnWide = () => { if (!matchMedia(phoneWidth).matches) setLauncher(undefined); };
    media.addEventListener("change", closeOnWide);
    window.addEventListener("resize", closeOnWide);
    return () => {
      media.removeEventListener("change", closeOnWide);
      window.removeEventListener("resize", closeOnWide);
    };
  }, [launcher]);

  function destination(key: Tab | typeof rest[number]) {
    return links.find(item => item.label === previewRoutes[key].label)?.href;
  }

  return <>
    {createPortal(<nav className="mobile-tab-bar" aria-label="TimeTrace mobile navigation">
      {tabs.map(key => {
        const label = previewRoutes[key].label;
        const contents = <><TabIcon name={key} />{label}</>;
        const href = destination(key);
        if (key === page) return <span key={key} aria-current="page">{contents}</span>;
        return href && <a key={key} href={href} aria-current={page === "taskDetail" && key === "tasks" ? "location" : undefined}>{contents}</a>;
      })}
      {!nativeOnly && <button type="button" aria-haspopup="dialog" aria-expanded={Boolean(launcher)} aria-current={moreSelected ? "true" : undefined}
        onClick={event => setLauncher(event.currentTarget)}><TabIcon name="more" />More</button>}
    </nav>, document.body)}
    {launcher && <PlanDialog title="More pages" launcher={launcher} cancel={() => setLauncher(undefined)} fallbackFocus={focusDesktop}>
      <nav className="mobile-more-links" aria-label="More TimeTrace pages">
        {rest.map(key => {
          const label = previewRoutes[key].label;
          const href = destination(key);
          return key === page ? <span key={key} aria-current="page">{label}</span> :
            href && <a key={key} href={href}>{label}</a>;
        })}
      </nav>
      <div className="mobile-more-actions"><button type="button" onClick={() => setLauncher(undefined)}>Close</button></div>
    </PlanDialog>}
  </>;
}
