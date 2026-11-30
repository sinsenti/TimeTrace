import { useEffect, useRef } from "react";
import { localDay } from "../local-day";
import { PreviewNavigation } from "../preview-navigation";
import { legacyUiEnabled, previewLinks, previewRoutes } from "../preview-routes";
import { checkFields, readSettings, selectFields } from "./fields";
import { usePreferences } from "./use-preferences";
import "./preferences.css";
import { GoogleSettings } from "../google/settings";
import { AIBehavior } from "./ai-behavior";
import { AIProviders } from "./ai-providers";

export default function PreferencesPage() {
  const { draft, edited, dirty, saving, status, setStatus, change, cancel, save } = usePreferences();
  const leaving = useRef(false);
  const fallback = previewRoutes.preferences.current + window.location.search;
  const category = new URLSearchParams(location.search).get("category");
  const browser = category !== "ai" && category !== "providers";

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

  return <main className="preferences-page">
    <PreviewNavigation page="preferences" fallback={fallback} links={previewLinks("preferences", localDay())} />
    <div className="preferences-workspace">
      <nav className="preferences-categories" aria-label="Settings categories">
        {browser ? <span aria-current="page">Browser preferences</span> : <a href="/settings-preview">Browser preferences</a>}
        <a href={browser ? "#google-calendar" : "/settings-preview#google-calendar"}>Google Calendar</a>
        {category === "ai" ? <span aria-current="page">AI behavior</span> : <a href="/settings-preview?category=ai">AI behavior</a>}
        {category === "providers" ? <span aria-current="page">Providers</span> : <a href="/settings-preview?category=providers">Providers</a>}
      </nav>

      {category === "ai" ? <AIBehavior /> : category === "providers" ? <AIProviders /> :
      <section className="preferences-browser" aria-labelledby="browser-preferences-heading">
        <h2 id="browser-preferences-heading">Browser preferences</h2>
        <p>Preferences are saved in this browser. Inactivity detection also updates this daemon.{legacyUiEnabled() && " AI behavior and providers save separately."}</p>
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
        <GoogleSettings />
      </section>}
    </div>
  </main>;
}
