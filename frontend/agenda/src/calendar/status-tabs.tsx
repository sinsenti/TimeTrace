import { useState } from "react";
import { PlanDialog } from "../plan-shared";

const storageKey = "timetrace_dashboard_visible_sidebar_tabs";

export function useCalendarStatusTabs() {
  const [chosen, setChosen] = useState<string[] | undefined>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(storageKey) || "null");
      if (Array.isArray(saved)) return [...new Set(saved.filter((item): item is string => typeof item === "string"))];
    } catch { /* Use the configured status list. */ }
  });
  const [warning, setWarning] = useState(false);
  function save(next: string[]) {
    setChosen(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); setWarning(false); }
    catch { setWarning(true); }
  }
  return { chosen, save, warning };
}

export function StatusTabEditor({ launcher, close, choices, selected, save, warning }: {
  launcher: HTMLButtonElement; close: () => void; choices: ReadonlyMap<string, string>; selected: string[];
  save: (next: string[]) => void; warning: boolean;
}) {
  const ids = [...new Set([...selected, ...choices.keys()])];
  function move(id: string, offset: number) {
    const from = selected.indexOf(id), to = from + offset;
    if (from < 0 || to < 0 || to >= selected.length) return;
    const next = selected.slice();
    [next[from], next[to]] = [next[to], next[from]];
    save(next);
  }
  return <PlanDialog title="Planning status tabs" launcher={launcher} cancel={close}>
    <p>Choose the tabs to show and their order. Changes save on this device.</p>
    <ul className="calendar-status-config">{ids.map(id => {
      const index = selected.indexOf(id), label = choices.get(id) ?? `${id} (unavailable)`;
      return <li key={id}>
        <label><input type="checkbox" checked={index !== -1} onChange={() => save(index === -1
          ? [...selected, id] : selected.filter(value => value !== id))} /> {label}</label>
        <button type="button" aria-disabled={index < 1} aria-label={`Move ${label} earlier`} onClick={() => move(id, -1)}>Earlier</button>
        <button type="button" aria-disabled={index === -1 || index >= selected.length - 1} aria-label={`Move ${label} later`} onClick={() => move(id, 1)}>Later</button>
      </li>;
    })}</ul>
    {warning && <p role="alert">The tab order applies here but could not be saved.</p>}
    <button type="button" onClick={close}>Done</button>
  </PlanDialog>;
}
