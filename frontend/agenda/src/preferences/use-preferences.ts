import { useEffect, useRef, useState } from "react";
import { client } from "../reads";
import { collectChanges, editField, fieldKeys, formValues, readSettings, storageKey, type Fields } from "./fields";

type Editor = { saved: ReturnType<typeof readSettings>; draft: Fields };

function load(): Editor | null {
  try {
    const saved = readSettings();
    return { saved, draft: formValues(saved) };
  } catch {
    return null;
  }
}

export function usePreferences() {
  const [editor, setEditor] = useState(load);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [idlePending, setIdlePending] = useState(false);
  const savingRef = useRef(false);

  const baseline = editor ? formValues(editor.saved) : null;
  const edited = !!editor && !!baseline && fieldKeys.some(key => baseline[key] !== editor.draft[key]);
  const dirty = edited || idlePending;

  useEffect(() => {
    function syncAppearance() {
      const latest = load();
      if (!latest) return;
      setEditor(previous => {
        if (!previous) return previous;
        const { saved, draft } = previous;
        const baseline = formValues(saved);
        const next = { saved: { ...saved }, draft: { ...draft } };
        for (const key of ["appearance", "lightTheme"] as const) {
          if (draft[key] !== baseline[key]) continue;
          next.saved[key] = next.draft[key] = latest.draft[key];
        }
        return next;
      });
    }
    function onStorage(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) syncAppearance();
    }
    document.addEventListener("timetrace:appearance", syncAppearance);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", syncAppearance);
    return () => {
      document.removeEventListener("timetrace:appearance", syncAppearance);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", syncAppearance);
    };
  }, []);

  function change<K extends keyof Fields>(key: K, value: Fields[K]) {
    setEditor(previous => previous && { ...previous, draft: editField(previous.draft, key, value) });
  }

  function cancel() {
    if (savingRef.current) return;
    const latest = load();
    if (!latest) {
      setStatus("Could not read browser storage. No changes canceled; retry when storage is available.");
      return;
    }
    setEditor(latest);
    setStatus(idlePending
      ? "Browser preferences are stored, but inactivity detection still needs an explicit retry with Save."
      : "Changes canceled. Saved browser preferences restored.");
  }

  async function save() {
    if (savingRef.current || !editor) return;
    const latest = load();
    if (!latest) {
      setStatus("Could not read browser storage. No preferences saved; your edits are retained.");
      return;
    }
    let patch;
    try {
      patch = collectChanges(editor.saved, editor.draft, latest.saved);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not compare browser preferences.");
      return;
    }
    const saved = { ...latest.saved, ...patch };
    try {
      saveUserSettings(saved);
    } catch {
      setStatus("Could not save browser preferences. Check browser storage access; your edits are retained.");
      return;
    }
    const needsIdle = idlePending || Object.hasOwn(patch, "idleDetectorEnabled");
    // A local write acknowledges only the captured fields. Never replace the draft on a late daemon response.
    setEditor(previous => previous && { ...previous, saved: { ...previous.saved, ...patch } });
    applyAppearance();

    if (needsIdle) {
      savingRef.current = true;
      setSaving(true);
      setIdlePending(true);
      setStatus("Browser preferences stored. Updating daemon inactivity detection…");
      try {
        const enabled = saved.idleDetectorEnabled;
        const { response, data } = await client.POST("/idle/toggle", { body: { enabled } });
        const confirmed = (data as { idle_detection_enabled?: unknown } | undefined)?.idle_detection_enabled;
        if (!response.ok || confirmed !== enabled) throw new Error("Inactivity detection not confirmed.");
        setIdlePending(false);
      } catch {
        setStatus("Browser preferences stored, but daemon inactivity detection was not confirmed. Save retries it explicitly; no automatic retry.");
        return;
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    }
    setStatus("Browser preferences saved.");
  }

  return { draft: editor?.draft, edited, dirty, saving, status, setStatus, change, cancel, save };
}
