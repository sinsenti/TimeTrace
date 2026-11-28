import { useEffect, useRef } from "react";
import { localDay } from "./local-day";
import { useTimerWorkspace } from "./timer-workspace";
import "./agenda-navigation.css";

declare global {
  function getUserSettings(): { appearance: "light" | "dark"; lightTheme: string };
  function applyAppearance(): void;
  function setAppearancePreference(key: "appearance" | "lightTheme", value: string): void;
}

export function agendaEntry(search: string) {
  const query = new URLSearchParams(search);
  const date = query.get("date");
  const parsed = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T12:00:00`) : null;
  return {
    day: parsed && Number.isFinite(+parsed) && localDay(parsed) === date ? date : localDay(),
    entry: query.get("entry") || null,
    timer: query.get("timer") || null,
  };
}

function url(path: string, query: Record<string, string>) {
  return `${path}?${new URLSearchParams(query)}`;
}

export function AgendaNavigation({ day, entry, requestedTimer }: { day: string; entry: string | null; requestedTimer: string | null }) {
  const { control, state } = useTimerWorkspace();
  const requested = useRef(requestedTimer);
  useEffect(() => {
    if (!state.fresh || !requested.current) return;
    const id = requested.current;
    requested.current = null;
    // A deep link only selects an exact unfinished timer, never starts or resumes one.
    control.select(id);
  }, [state.fresh, control]);
  useEffect(() => {
    applyAppearance(); // Sync the shared controls once React has mounted them.
    function onStorage(event: StorageEvent) {
      if (event.key === "timetrace_user_settings" || event.key === null) applyAppearance();
    }
    window.addEventListener("storage", onStorage);
    const onPageShow = () => applyAppearance();
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);
  const timer = state.selectedTimerId;
  const focusLink = timer ? url("/timer-settings", { tab: "focus", scope: "timer", timer }) : "/timer-settings";
  const links = [
    ["Calendar", url("/dashboard", { date: day, view: "timeGridDay" })],
    ["Tasks", "/tasks"], ["Statistics", "/stats"], ["Habits", "/habits-view"],
    ["Revision", url("/revision", { date: day })],
    ["Weekly review", url("/weekly-review-view", { week_start: day })],
    ["Focus & goals", "/timer-settings"], ["Preferences", "/settings"],
  ];
  return <header className="agenda-navigation">
    <div className="masthead">
      <div><p className="eyebrow">TimeTrace · Preview</p><h1>Agenda</h1></div>
      <a href={url("/agenda-view", { date: day, ...(entry ? { entry } : {}), ...(timer ? { timer } : {}) })}>Back to current Agenda</a>
    </div>
    <nav aria-label="TimeTrace destinations (open in new tabs)">
      {links.map(([label, href]) => <a key={label} href={href} target="_blank" rel="noopener">{label}</a>)}
      {timer && <a href={focusLink} target="_blank" rel="noopener">Selected timer Focus settings</a>}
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
