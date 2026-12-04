import { useEffect, useRef, useState } from "react";
import { localDay } from "../local-day";
import { PreviewNavigation } from "../preview-navigation";
import { previewLinks } from "../preview-routes";
import { client } from "../reads";
import { collectChanges, editField, formValues, hostedSelectFields, readSettings, totalsCheckField, totalsSelectField, vimCheckField, type Fields } from "./fields";
import { adoptHostedPreferences, loadHostedPreferences, savedHostedPreferences, type HostedPreferences } from "./hosted-state";
import "./preferences.css";

export function HostedPreferencesPage() {
  const [saved, setSaved] = useState(savedHostedPreferences);
  const [draft, setDraft] = useState<HostedPreferences>(() => saved.preferences);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved.preferences);

  useEffect(() => {
    if (!dirty) return;
    function unload(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ""; }
    function departure(event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      void window.appDialogs?.confirm({ title: "Leave editor?", message: "Discard unsaved workspace Preferences?",
        confirmLabel: "Confirm", cancelLabel: "Cancel", danger: false }).then(approved => {
        if (approved) { window.removeEventListener("beforeunload", unload); location.assign(link!.href); }
      });
    }
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", departure);
    return () => { window.removeEventListener("beforeunload", unload); document.removeEventListener("click", departure); };
  }, [dirty]);

  async function reload() {
    if (pending.current) return;
    pending.current = true; setBusy(true);
    const canceledDraft = draft;
    try {
      await loadHostedPreferences();
      const latest = savedHostedPreferences();
      setSaved(latest);
      setDraft(previous => previous === canceledDraft ? latest.preferences : previous);
      setStatus("Saved workspace Preferences restored.");
    } catch { setStatus("Could not reload Preferences. Your edits are retained; retry explicitly."); }
    finally { pending.current = false; setBusy(false); }
  }

  async function save() {
    if (pending.current) return;
    pending.current = true; setBusy(true);
    const submitted = { revision: saved.revision, preferences: { ...draft } };
    try {
      const { data, response } = await client.PUT("/api/workspace/preferences", { body: submitted });
      if (response.status === 409) {
        setStatus("Preferences changed elsewhere. Cancel changes / reload saved values before saving again."); return;
      }
      if (!response.ok || !data) throw new Error();
      adoptHostedPreferences(data); setSaved(data);
      setStatus("Workspace Preferences saved.");
    } catch {
      setStatus("Save was not confirmed. Your edits are retained. Reload saved values to check before trying again; no automatic retry.");
    } finally { pending.current = false; setBusy(false); }
  }

  return <main className="preview-page-frame preferences-page">
    <PreviewNavigation page="preferences" links={previewLinks("preferences", localDay())} />
    <section className="preferences-workspace preferences-browser preview-centered-content" aria-labelledby="workspace-preferences-heading">
      <div className="preferences-browser-editor">
        <h2 id="workspace-preferences-heading">Workspace Preferences</h2>
        <p>Saved to this hosted workspace, not this browser. Reporting timezone defaults to UTC; Calendar uses the device timezone.</p>
        <p>Google Calendar, Assistant, raw SQL and daemon inactivity settings are unavailable on hosted.</p>
        <form onSubmit={event => { event.preventDefault(); void save(); }} onKeyDown={event => {
          if (event.key === "Escape") { event.preventDefault(); void reload(); }
          if (event.ctrlKey && event.key === "Enter") { event.preventDefault(); void save(); }
        }}>
          <div className="preferences-grid">
            {hostedSelectFields.map(([key, label, options]) => <label key={key}>{label}
              <select aria-label={label} name={key} value={String(draft[key as keyof HostedPreferences])} onChange={event => {
                const value = options.find(([value]) => String(value) === event.currentTarget.value)?.[0];
                if (value !== undefined) setDraft(previous => ({ ...previous, [key]: value }));
              }}>
                {options.map(([value, name]) => <option value={value} key={value}>{name}</option>)}
              </select>
            </label>)}
            <label>Reporting timezone (IANA)
              <input name="reportingTimezone" required value={draft.reportingTimezone} onChange={event => {
                const value = event.currentTarget.value; setDraft(previous => ({ ...previous, reportingTimezone: value }));
              }} />
            </label>
            <label className="preferences-check"><input type="checkbox" checked={draft.autoScrollNow} onChange={event => {
              const value = event.currentTarget.checked; setDraft(previous => ({ ...previous, autoScrollNow: value }));
            }} />Scroll Calendar to the current hour on load</label>
          </div>
          <div className="preferences-actions">
            <button type="button" disabled={busy} onClick={() => void reload()}>Cancel changes / reload saved values</button>
            <button type="submit" disabled={busy}>Save workspace Preferences</button>
          </div>
          {dirty && <p>Unsaved form changes</p>}
        </form>
        <p role="status">{status}</p>
      </div>
      <BrowserCalendarPreferences />
    </section>
  </main>;
}

function BrowserCalendarPreferences() {
  const [values, setValues] = useState(() => {
    try { return formValues(readSettings()); }
    catch {
      const { totalsVisible, enableVimMotions } = getUserSettings();
      return { hideRightSidebar: "auto", totalsVisible, enableVimMotions };
    }
  });
  const [status, setStatus] = useState("");
  const [policyKey, policyLabel, policies] = totalsSelectField;
  const [visibleKey, visibleLabel] = totalsCheckField;
  const [vimKey, vimLabel] = vimCheckField;
  function update<K extends typeof policyKey | typeof visibleKey | typeof vimKey>(key: K, value: Fields[K]) {
    try {
      const current = readSettings();
      const next = editField(formValues(current), key, value);
      saveUserSettings({ ...current, ...collectChanges(current, next, current) });
      setValues(next);
      setStatus(key === vimKey ? "Calendar keyboard preference saved in this browser." : "Calendar Totals preference saved in this browser.");
    } catch { setStatus(`Could not save the Calendar ${key === vimKey ? "keyboard" : "Totals"} preference in this browser.`); }
  }
  return <section aria-labelledby="calendar-browser-preferences-heading">
    <h2 id="calendar-browser-preferences-heading">Calendar browser preferences</h2>
    <div className="preferences-grid">
      <label className="preferences-check"><input type="checkbox" checked={values[vimKey]}
        onChange={event => update(vimKey, event.currentTarget.checked)} />{vimLabel}</label>
    </div>
    <p>Focus the Calendar grid to use Vim shortcuts. Ordinary keyboard controls work even when Vim is off.</p>
    <h3>Calendar Totals</h3>
    <p>These controls save immediately in this browser, like the Calendar Totals disclosure and width.</p>
    <div className="preferences-grid">
      <label>{policyLabel}
        <select aria-label={policyLabel} value={values.hideRightSidebar} onChange={event => update(policyKey, event.currentTarget.value)}>
          {policies.map(([value, name]) => <option value={value} key={value}>{name}</option>)}
        </select>
      </label>
      <label className="preferences-check"><input type="checkbox" checked={values.totalsVisible}
        onChange={event => update(visibleKey, event.currentTarget.checked)} />{visibleLabel}</label>
    </div>
    <p role="status">{status}</p>
  </section>;
}
