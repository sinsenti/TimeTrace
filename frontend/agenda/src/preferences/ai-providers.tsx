import { useRef, useState } from "react";
import { aiData, type AI } from "../assistant/api";
import { usePlanDepartureGuard } from "../plan-shared";
import { client } from "../reads";
import { useRead } from "../use-read";

type Provider = AI["AIProviderConfigResponse"];
type Model = { id: string; label: string };
const providerNames: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic", openrouter: "OpenRouter",
  ollama: "Ollama", google: "Google", groq: "Groq", pi: "Pi" };
const readProviders = async (_: string, signal: AbortSignal) => Promise.all([
  aiData(client.GET("/api/ai/providers", { signal, cache: "no-store" })),
  aiData(client.GET("/api/ai/providers/catalog", { signal })).then(data => data as Record<string, Model[]>),
]);
const exact = (config_id: string) => ({ path: { config_id } });

export function AIProviders() {
  const { read, retry } = useRead(readProviders, "providers");
  return <section className="preferences-browser" aria-labelledby="ai-providers-heading">
    <h2 id="ai-providers-heading">Providers</h2>
    <p>Stored keys are masked. Pi uses the local Pi login rather than a key stored by TimeTrace.</p>
    {read.status === "ready" ? <ProviderWorkspace rows={read.data[0]} catalog={read.data[1]} /> : read.status === "failed" ?
      <p role="alert">Could not load providers. <button onClick={retry}>Retry</button></p> : <p role="status">Loading providers…</p>}
  </section>;
}

function ProviderWorkspace({ rows, catalog }: { rows: Provider[]; catalog: Record<string, Model[]> }) {
  const [providers, setProviders] = useState(rows);
  const [edit, setEdit] = useState<Provider | "new">();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [needsRead, setNeedsRead] = useState(false);
  const lock = useRef(false);
  async function run(action: () => Promise<void>, fallback: string, write = false) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage("");
    try { await action(); }
    catch { if (write) setNeedsRead(true); setMessage(fallback); }
    finally { lock.current = false; setBusy(false); }
  }
  async function refresh() {
    setProviders(await aiData(client.GET("/api/ai/providers", { cache: "no-store" })));
    setNeedsRead(false);
  }
  return <>
    {!providers.length && <p>No providers configured.</p>}
    <ul className="ai-provider-list">{providers.map(row => <li key={row.id}>
      <strong>{row.name}</strong> · {providerNames[row.provider] ?? row.provider} · {row.model}{row.is_active && " · Active"}
      {row.api_key_set && <span> · Key ending in {row.api_key_last4 ?? "••••"}</span>}
      <div className="preferences-actions">
        <button disabled={busy || Boolean(edit) || needsRead} onClick={() => setEdit(row)}>Edit</button>
        <button disabled={busy || Boolean(edit) || row.is_active || needsRead} onClick={() => void run(async () => {
          const saved = await aiData(client.POST("/api/ai/providers/{config_id}/activate", { params: exact(row.id) }));
          setProviders(previous => previous.map(item => item.id === saved.id ? saved : { ...item, is_active: false }));
          setMessage("Provider activated.");
        }, "Activation was not confirmed. Refresh saved providers first.", true)}>Activate</button>
        <button disabled={busy || Boolean(edit) || needsRead} onClick={() => void run(async () => {
          const result = await aiData(client.POST("/api/ai/providers/test", { body: { config_id: row.id } }));
          setMessage(result.success ? "Connection succeeded." : "Connection failed. Check the provider configuration.");
        }, "Connection test could not complete.")}>Test saved connection</button>
        <button disabled={busy || Boolean(edit) || needsRead} onClick={() => void run(async () => {
          const confirmed = await window.appDialogs?.confirm({ title: "Delete provider?", message: "This removes its saved configuration and key.",
            confirmLabel: "Delete provider", cancelLabel: "Cancel", danger: true });
          if (!confirmed) return;
          const { response } = await client.DELETE("/api/ai/providers/{config_id}", { params: exact(row.id) });
          if (!response.ok) throw Error();
          setProviders(previous => previous.filter(item => item.id !== row.id));
          setMessage("Provider deleted.");
        }, "Deletion was not confirmed. Refresh saved providers first.", true)}>Delete</button>
      </div>
    </li>)}</ul>
    <button disabled={busy || Boolean(edit) || needsRead} onClick={() => setEdit("new")}>Add provider</button>
    {needsRead && <button disabled={busy} onClick={() => void run(refresh, "Could not refresh saved providers.")}>Refresh saved providers</button>}
    <p role="status">{message}</p>
    {edit && <ProviderEditor key={edit === "new" ? "new" : edit.id} row={edit === "new" ? undefined : edit} catalog={catalog}
      close={() => setEdit(undefined)} saved={saved => {
        setProviders(previous => [...previous.filter(item => item.id !== saved.id), saved]);
        setEdit(undefined); setMessage("Provider saved.");
      }} uncertain={() => { setEdit(undefined); setNeedsRead(true); setMessage("Save was not confirmed. Refresh saved providers before retrying."); }} />}
  </>;
}

function ProviderEditor({ row, catalog, close, saved, uncertain }: {
  row?: Provider; catalog: Record<string, Model[]>; close: () => void; saved: (value: Provider) => void; uncertain: () => void;
}) {
  const [initial] = useState(() => ({ name: row?.name ?? "", provider: row?.provider ?? "openai", model: row?.model ?? "",
    base_url: row?.base_url ?? "", temperature: row?.temperature ?? 0, max_output_tokens: row?.max_output_tokens ?? 4096,
    request_timeout_seconds: row?.request_timeout_seconds ?? 120, sanitization_level: row?.sanitization_level ?? "standard",
    use_native_openrouter: row?.use_native_openrouter ?? false }));
  const [draft, setDraft] = useState(initial);
  const [key, setKey] = useState("");
  const [clear, setClear] = useState(false);
  const [models, setModels] = useState<Model[] | undefined>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const changedFields = (Object.keys(draft) as (keyof typeof draft)[]).filter(field => draft[field] !== initial[field]);
  const dirty = changedFields.length > 0 || Boolean(key || clear);
  usePlanDepartureGuard(dirty || busy);
  function change<K extends keyof typeof draft>(field: K, value: (typeof draft)[K]) {
    setDraft(previous => ({ ...previous, [field]: value }));
  }
  const modelOptions = models ?? catalog[draft.provider] ?? [];
  const config = { ...draft, base_url: draft.base_url.trim() || null,
    ...(draft.provider !== "pi" && (key ? { api_key: key } : clear ? { api_key: "" } : {})) };
  async function run(action: () => Promise<void>, failure: () => void) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage("");
    try { await action(); } catch { failure(); }
    finally { lock.current = false; setBusy(false); }
  }
  async function save() {
    const update: AI["AIProviderUpdateRequest"] = Object.fromEntries([...changedFields, ...(key || clear ? ["api_key" as const] : [])]
      .map(field => [field, config[field]]));
    const request = row ? client.PUT("/api/ai/providers/{config_id}", { params: exact(row.id), body: update })
      : client.POST("/api/ai/providers", { body: config });
    const { response, data } = await request;
    if (response.ok && data) saved(data);
    else if ([400, 422].includes(response.status)) setMessage("Provider settings were rejected. Check the fields and try again.");
    else uncertain();
  }
  async function testConnection() {
    // Saved keys never enter the browser. Test changed fields inline only with an explicit replacement/clear.
    if (row?.api_key_set && dirty && !clear && !key && draft.provider !== "pi") {
      setMessage("To test with the saved key, save changes first or test the saved connection from the provider list."); return;
    }
    const body = row && !dirty ? { config_id: row.id } : { inline_config: { ...config, extra_params: row?.extra_params } };
    const result = await aiData(client.POST("/api/ai/providers/test", { body }));
    setMessage(result.success ? "Connection succeeded." : "Connection failed. Check the model, endpoint, and authentication.");
  }

  return <form className="ai-provider-form" onSubmit={event => { event.preventDefault(); void run(save, uncertain); }}>
    <fieldset disabled={busy}>
      <legend>{row ? `Edit ${row.name}` : "Add provider"}</legend>
      <div className="preferences-grid">
        <label>Name<input required value={draft.name} onChange={event => change("name", event.currentTarget.value)} /></label>
        <label>Provider<select value={draft.provider} disabled={Boolean(row)} onChange={event => {
          const provider = event.currentTarget.value;
          setDraft(previous => ({ ...previous, provider, model: "", use_native_openrouter: false })); setKey(""); setClear(false);
        }}>{Object.entries(providerNames).map(([id, name]) => <option value={id} key={id}>{name}</option>)}</select></label>
        <label>Model ID<input required value={draft.model} onChange={event => change("model", event.currentTarget.value)} /></label>
        <label>Suggested models<select value="" onChange={event => change("model", event.currentTarget.value)}>
          <option value="">Choose a model</option>{modelOptions.map(model => <option value={model.id} key={model.id}>{model.label}</option>)}</select></label>
        {draft.provider !== "pi" && <>
          <label>Base URL (optional)<input type="url" value={draft.base_url} onChange={event => change("base_url", event.currentTarget.value)} /></label>
          <label>API key<input type="password" autoComplete="new-password" value={key} placeholder={row?.api_key_set ? "Blank keeps saved key" : "Optional for local providers"}
            onChange={event => { setKey(event.currentTarget.value); setClear(false); }} /></label>
          {row?.api_key_set && <label className="preferences-check"><input type="checkbox" checked={clear} onChange={event => { setClear(event.currentTarget.checked); setKey(""); }} />Clear saved key on Save</label>}
        </>}
        <label>Temperature<input required type="number" min="0" max="2" step="any" value={Number.isFinite(draft.temperature) ? draft.temperature : ""}
          onChange={event => change("temperature", event.currentTarget.valueAsNumber)} /></label>
        <label>Maximum output tokens<input required type="number" min="1" value={Number.isFinite(draft.max_output_tokens) ? draft.max_output_tokens : ""}
          onChange={event => change("max_output_tokens", event.currentTarget.valueAsNumber)} /></label>
        <label>Request timeout (seconds)<input required type="number" min="1" value={Number.isFinite(draft.request_timeout_seconds) ? draft.request_timeout_seconds : ""}
          onChange={event => change("request_timeout_seconds", event.currentTarget.valueAsNumber)} /></label>
        <label>Redaction level<select value={draft.sanitization_level} onChange={event => change("sanitization_level", event.currentTarget.value)}>
          {['standard', 'strict', 'off'].map(level => <option key={level}>{level}</option>)}</select></label>
        {draft.provider === "openrouter" && <label className="preferences-check"><input type="checkbox" checked={draft.use_native_openrouter}
          onChange={event => change("use_native_openrouter", event.currentTarget.checked)} />Use native OpenRouter client</label>}
      </div>
      {draft.provider === "pi" && <p>Use an exact provider/model ID and authenticate in Pi using /login.</p>}
      <div className="preferences-actions">
        {row && <button type="button" onClick={() => void run(async () => {
          setModels(await aiData(client.GET("/api/ai/providers/{config_id}/models", { params: exact(row.id) })) as Model[]);
          setMessage("Model choices refreshed.");
        }, () => setMessage("Could not load model choices."))}>Refresh saved provider models</button>}
        <button type="button" onClick={event => { if (event.currentTarget.form?.reportValidity()) void run(testConnection, () => setMessage("Connection test failed.")); }}>Test connection</button>
        <button type="button" onClick={close}>Cancel</button>
        <button type="submit" disabled={!dirty}>Save provider</button>
      </div>
    </fieldset>
    <p role="status">{busy ? "Working…" : message}</p>
  </form>;
}
