import { useEffect, useRef, useState } from "react";
import { localDay } from "../local-day";
import { PreviewNavigation } from "../preview-navigation";
import { previewLinks } from "../preview-routes";
import { checkFields, readSettings, selectFields } from "./fields";
import { usePreferences } from "./use-preferences";
import "./preferences.css";
import { GoogleSettings } from "../google/settings";
import { AIBehavior } from "./ai-behavior";
import { AIProviders } from "./ai-providers";
import { mobilePreferencesCategory, preferencesCategories, preferencesCategoryHref, preferencesDirectoryHref } from "./directory";

import { hostedTaskWorkspace } from "../hosted-workspace";
import { HostedPreferencesPage } from "./hosted-page";

export default function PreferencesPage() {
  return hostedTaskWorkspace ? <HostedPreferencesPage /> : <BrowserPreferencesPage />;
}

function BrowserPreferencesPage() {
  const { draft, edited, dirty, saving, status, setStatus, change, cancel, save } = usePreferences();
  const leaving = useRef(false);
  const workspace = useRef<HTMLDivElement>(null);
  const category = new URLSearchParams(location.search).get("category");
  const browser = category !== "ai" && category !== "providers";
  // GoogleSettings consumes its callback query without navigation. Keep that resolved scope until navigation.
  const [mobileLocation, setMobileLocation] = useState(() => ({
    hash: location.hash, category: mobilePreferencesCategory(location.search, location.hash),
  }));
  const { hash, category: mobileCategory } = mobileLocation;

  useEffect(() => {
    const changed = () => setMobileLocation({
      hash: location.hash, category: mobilePreferencesCategory(location.search, location.hash),
    });
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  useEffect(() => {
    if (mobileCategory !== "directory" || !matchMedia("(max-width: 640px)").matches) return;
    if (document.activeElement !== document.body) return;
    const row = document.getElementById(hash.slice(1));
    if (row?.matches(".preferences-directory a")) row.focus();
  }, [mobileCategory, hash]);

  useEffect(() => {
    const root = workspace.current;
    if (!root) return;
    const phone = matchMedia("(max-width: 640px)");
    let previousPhone = phone.matches;
    const handoff = (active: EventTarget | null) => {
      if (!(active instanceof HTMLElement) || !root.contains(active) || active.getClientRects().length ||
        document.querySelector("dialog[open]")) return;
      const owner = active.closest<HTMLElement>("[data-preferences-category]")?.dataset.preferencesCategory ??
        (active.closest(".google-settings") ? "google" : mobileCategory === "directory" ? "browser" : mobileCategory);
      const selector = phone.matches ? mobileCategory === "directory" ? `#preferences-category-${owner}` : ".preferences-back"
        : `.preferences-categories [data-preferences-category="${owner}"]`;
      const target = root.querySelector<HTMLElement>(selector);
      if (target?.getClientRects().length && !target.closest("[inert]")) target.focus();
    };
    function changed() {
      previousPhone = phone.matches;
      handoff(document.activeElement);
    }
    function blurred(event: FocusEvent) {
      if (previousPhone === phone.matches) return;
      // Some browsers blur the newly hidden control before delivering the media-query change.
      previousPhone = phone.matches;
      handoff(event.target);
    }
    root.addEventListener("focusout", blurred);
    phone.addEventListener("change", changed);
    return () => {
      root.removeEventListener("focusout", blurred);
      phone.removeEventListener("change", changed);
    };
  }, [mobileCategory]);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (leaving.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) {
        // A dirty page that was actually left may be restored from the back-forward cache.
        // Restore saved preferences just as on a normal history load after discard.
        leaving.current = true;
        window.location.reload();
      }
    };
    function guardDeparture(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.target === "_blank" || link.getAttribute("href")?.startsWith("#")) return;
      const target = new URL(link.href);
      // Directory/Google fragment links stay on this document and retain its independent drafts.
      if (target.origin === location.origin && target.pathname === location.pathname && target.search === location.search && target.hash) return;
      event.preventDefault();
      const source = window.location.href;
      const destination = link.href;
      if (!window.appDialogs) {
        setStatus("Could not open the leave confirmation. Cancel changes or save before leaving.");
        return;
      }
      void window.appDialogs.confirm({
        title: "Leave editor?", message: "Leave this page and discard unsaved changes?",
        confirmLabel: "Confirm", cancelLabel: "Cancel", danger: false,
      }).then(approved => {
        if (approved && window.location.href === source) {
          leaving.current = true;
          window.location.assign(destination);
        }
      });
    }
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("pageshow", restored);
    document.addEventListener("click", guardDeparture);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("pageshow", restored);
      document.removeEventListener("click", guardDeparture);
    };
  }, [dirty, setStatus]);

  function reshuffle() {
    try {
      readSettings();
      reshuffleAutoColors();
      setStatus("Reshuffled automatic task colors. Form changes were not saved.");
    } catch {
      setStatus("Could not save the color seed in browser storage. No reshuffle was saved.");
    }
  }

  return <main className="preview-page-frame preferences-page">
    <PreviewNavigation page="preferences" links={previewLinks("preferences", localDay())} />
    <div ref={workspace} className="preferences-workspace preview-centered-content" data-mobile-category={mobileCategory}>
      <nav className="preferences-directory" aria-label="Preferences categories">
        <p>Choose a category. Each editor saves its own changes.</p>
        {preferencesCategories.map(item => <a key={item.id} id={`preferences-category-${item.id}`} data-preferences-category={item.id}
          href={preferencesCategoryHref(location.search, item.id)}>
          <span><strong>{item.label}</strong><span>{item.description}</span></span>
          <span aria-hidden="true">›</span>
        </a>)}
      </nav>
      {mobileCategory !== "directory" && <a className="preferences-back"
        href={preferencesDirectoryHref(location.search, mobileCategory)}>Back to Preferences</a>}
      <nav className="preferences-categories" aria-label="Settings categories">
        {browser ? <span data-preferences-category="browser" tabIndex={-1} aria-current="page">Browser preferences</span>
          : <a data-preferences-category="browser" href="/settings-preview">Browser preferences</a>}
        <a data-preferences-category="google" href={browser ? "#google-calendar" : "/settings-preview#google-calendar"}>Google Calendar</a>
        {category === "ai" ? <span data-preferences-category="ai" tabIndex={-1} aria-current="page">AI behavior</span>
          : <a data-preferences-category="ai" href="/settings-preview?category=ai">AI behavior</a>}
        {category === "providers" ? <span data-preferences-category="providers" tabIndex={-1} aria-current="page">Providers</span>
          : <a data-preferences-category="providers" href="/settings-preview?category=providers">Providers</a>}
      </nav>

      {category === "ai" ? <AIBehavior /> : category === "providers" ? <AIProviders /> :
      <section className="preferences-browser" aria-labelledby={mobileCategory === "google" ? "google-settings-heading" : "browser-preferences-heading"}>
        <div className="preferences-browser-editor">
        <h2 id="browser-preferences-heading">Browser preferences</h2>
        <p>Preferences are saved in this browser. Inactivity detection also updates this daemon. AI behavior and providers save separately.</p>
        <p>Appearance is manual, never automatic. Explicit task, status and habit colors are preserved.</p>
        {draft ? <form onSubmit={event => { event.preventDefault(); void save(); }}
          onKeyDown={event => {
            if (event.key === "Escape") {
              event.preventDefault();
              cancel();
            } else if (event.ctrlKey && event.key === "Enter") {
              event.preventDefault();
              void save();
            }
          }}>
          <div className="preferences-grid">
            {selectFields.map(([key, label, options]) => <label key={key}>{label}
              <select name={key} value={String(draft[key])} onChange={event => {
                const value = options.find(([value]) => String(value) === event.currentTarget.value)?.[0];
                if (value !== undefined) change(key, value);
              }}>
                {options.map(([value, name]) => <option value={value} key={value}>{name}</option>)}
              </select>
            </label>)}
          </div>
          <div className="preferences-grid preferences-checks">
            {checkFields.map(([key, label]) => <label key={key} className="preferences-check">
              <input type="checkbox" name={key} checked={draft[key]} onChange={event => change(key, event.currentTarget.checked)} />
              <span>{label}</span>
            </label>)}
          </div>
          <p className="muted">Slot interval also sets the default session duration. Remembered view, slot and sidebar sizes stay intact.</p>
          <div className="preferences-color-action">
            <button type="button" onClick={reshuffle}>Reshuffle automatic task colors now</button>
            <p className="muted">Reshuffle changes only the color seed immediately; it does not save this form.</p>
          </div>
          <div className="preferences-actions">
            <button type="button" disabled={saving} onClick={cancel}>Cancel changes</button>
            <button type="submit" disabled={saving}>Save browser preferences</button>
          </div>
          {edited && <p className="muted">Unsaved form changes</p>}
        </form> : <>
          <p>Could not read browser storage. Preferences were not loaded.</p>
          <button type="button" onClick={cancel}>Retry browser storage</button>
        </>}
        <p role="status">{status}</p>
        </div>
        <GoogleSettings />
      </section>}
    </div>
  </main>;
}
