import { useEffect, useRef, useState } from "react";
import { client } from "../reads";
import { quickAddFields, type QuickAddFields } from "./quick-add-fields";

export function QuickAdd<T>({ draft, prefill }: {
  draft: T; prefill: (baseline: T, fields: Partial<QuickAddFields>) => boolean;
}) {
  const [text, setText] = useState("");
  const [hint, setHint] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const classification = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const value = text.trim();
    if (!value) return;
    const controller = new AbortController();
    classification.current = controller;
    const timer = window.setTimeout(async () => {
      if (controller.signal.aborted) return;
      try {
        const { data } = await client.POST("/api/ai/quick-add/classify", { body: { text: value }, signal: controller.signal });
        if (controller.signal.aborted || request.current) return;
        setHint(data?.tier === 2 ? "Parsing may send this text to your configured AI provider."
          : data ? "You can use ordinary task title syntax for this text." : "Could not check the text. You can still enter the fields manually.");
      } catch {
        if (!controller.signal.aborted && !request.current) setHint("Could not check the text. You can still enter the fields manually.");
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [text]);

  async function parse() {
    const value = text.trim();
    if (!value || request.current) return;
    const controller = new AbortController();
    classification.current?.abort();
    request.current = controller;
    setBusy(true); setHint("Parsing…");
    try {
      const { data } = await client.POST("/api/ai/quick-add/parse", { body: { text: value }, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!data) { setHint("Could not parse. Check AI provider settings or enter the fields manually."); return; }
      const fields = quickAddFields(data.fields ?? {});
      if (!Object.keys(fields).length) {
        setHint(data.tier === 1 ? "No AI fields returned. Use the regular task title syntax or fill in the fields below."
          : "The assistant did not return usable task fields.");
      } else {
        setHint(prefill(draft, fields) ? "Fields filled in. Review them before saving." : "Task fields changed during parsing. Your edits were kept.");
      }
    } catch {
      if (!controller.signal.aborted) setHint("Could not parse. Check AI provider settings or enter the fields manually.");
    } finally {
      if (!controller.signal.aborted) { request.current = null; setBusy(false); }
    }
  }

  return <details className="task-editor-section">
    <summary>AI Quick Add</summary>
    <div className="tasks-fields">
      <label>Describe the task<input value={text} readOnly={busy} placeholder="Prepare an outline by next Tuesday"
        onChange={event => { setText(event.target.value); setHint(""); }} onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing && !event.ctrlKey && !event.metaKey) {
            event.preventDefault(); event.stopPropagation(); void parse();
          }
        }} /></label>
      <p className="muted">Parse may use your configured AI provider. It does not save a task.</p>
      <button type="button" disabled={busy || !text.trim()} onClick={() => void parse()}>Parse</button>
      {hint && <p role="status">{hint}</p>}
    </div>
  </details>;
}
