import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePlanDepartureGuard } from "../plan-shared";
import { client } from "../reads";
import { useRead } from "../use-read";
import { aiData, type AI } from "./api";
import { AssistantInsights } from "./insights";
import { readAIEvents } from "./stream";
import "./drawer.css";

const sessionKey = "timetrace_assistant_drawer";
const params = (conversation_id: string) => ({ path: { conversation_id } });
const catalog = (_: string, signal: AbortSignal) => aiData(client.GET("/api/ai/conversations", {
  signal, cache: "no-store", params: { query: { include_archived: true } },
}));
const statusRead = (_: string, signal: AbortSignal) => aiData(client.GET("/api/ai/status", { signal, cache: "no-store" }));

type Conversation = AI["AIConversationDetailResponse"];
function sessionState(): { open?: boolean; selected?: string } {
  try { return JSON.parse(sessionStorage.getItem(sessionKey) ?? "{}") ?? {}; } catch { return {}; }
}

export function AssistantDrawer() {
  const [initial] = useState(sessionState);
  const [open, setOpen] = useState(initial.open === true);
  const [mounted, setMounted] = useState(initial.open === true);
  const [compact, setCompact] = useState(() => matchMedia("(max-width: 640px)").matches);
  const [selected, setSelected] = useState(typeof initial.selected === "string" ? initial.selected : "");
  const launcher = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const restore = useRef(false);
  const focusOnOpen = useRef(false);

  function toggle() {
    if (open) restore.current = true;
    else { focusOnOpen.current = true; setMounted(true); }
    setOpen(!open);
  }
  useEffect(() => {
    const query = matchMedia("(max-width: 640px)");
    const resize = () => setCompact(query.matches);
    query.addEventListener("change", resize);
    return () => query.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    const root = document.getElementById("root");
    if (!root || !open || !compact) return;
    const previous = root.inert;
    root.inert = true;
    return () => { root.inert = previous; };
  }, [open, compact]);
  useEffect(() => {
    try { sessionStorage.setItem(sessionKey, JSON.stringify({ open, selected })); } catch { /* Still usable without storage. */ }
    if (open && (focusOnOpen.current || (compact && !document.getElementById("assistant-drawer")?.contains(document.activeElement)))) {
      focusOnOpen.current = false; heading.current?.focus();
    }
    if (!open && restore.current) { restore.current = false; launcher.current?.focus(); }
  }, [open, selected, compact]);
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || document.querySelector("dialog[open]")) return;
      if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === "a") {
        event.preventDefault();
        if (open) restore.current = true;
        else { focusOnOpen.current = true; setMounted(true); }
        setOpen(!open);
      }
    };
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [open]);

  return <>
    <button ref={launcher} type="button" className="assistant-launcher" onClick={toggle} aria-expanded={open}
      aria-controls="assistant-drawer" aria-keyshortcuts="Control+Shift+A">Assistant</button>
    {mounted && createPortal(<aside id="assistant-drawer" className="assistant-drawer" hidden={!open}
      role={compact ? "dialog" : undefined} aria-modal={compact || undefined} aria-labelledby="assistant-title" onKeyDown={event => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.stopPropagation(); toggle(); }
        if (event.key === "Tab" && compact) {
          const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, summary, [tabindex='0']")]
            .filter(node => !node.matches(":disabled") && node.getClientRects().length);
          const at = stops.indexOf(document.activeElement as HTMLElement);
          if (stops.length && (event.shiftKey ? at <= 0 : at === stops.length - 1)) {
            event.preventDefault(); stops[event.shiftKey ? stops.length - 1 : 0].focus();
          }
        }
      }}>
      <header><h2 id="assistant-title" ref={heading} tabIndex={-1}>AI Assistant</h2>
        <button type="button" onClick={toggle}>Close Assistant</button></header>
      <AssistantWorkspace selected={selected} select={setSelected} />
    </aside>, document.body)}
  </>;
}

function AssistantWorkspace({ selected, select }: { selected: string; select: (id: string) => void }) {
  const { read, retry } = useRead(catalog, "conversations");
  const status = useRead(statusRead, "status");
  const [insights, setInsights] = useState(false);
  const [archive, setArchive] = useState(false);
  const [conversation, setConversation] = useState<Conversation>();
  const [loadError, setLoadError] = useState(false);
  const [readRevision, setReadRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [streamText, setStreamText] = useState("");
  const [feedback, setFeedback] = useState("");
  const [rename, setRename] = useState<string>();
  const turn = useRef<AbortController | null>(null);
  const action = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);
  const owned = conversation?.id === selected ? conversation : undefined;
  usePlanDepartureGuard(pending || Object.values(drafts).some(text => Boolean(text.trim())) || rename !== undefined);
  useEffect(() => () => turn.current?.abort(), []);
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setLoadError(false);
    void getConversation(selected, controller.signal).then(result => {
      if (!controller.signal.aborted) { setConversation(result); setStreamText(""); }
    }, () => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [selected, readRevision]);
  useEffect(() => {
    const el = bottom.current;
    if (el && el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [streamText, owned?.messages?.length]);

  function choose(id: string) {
    setFeedback(""); setRename(undefined); setStreamText(""); setConversation(undefined);
    setInsights(false); select(id);
  }
  async function manage(operation: () => Promise<void>) {
    if (action.current) return;
    action.current = true; setPending(true); setFeedback("");
    try { await operation(); }
    catch { setFeedback("The change could not be confirmed. Refresh conversations before retrying."); }
    finally { action.current = false; setPending(false); retry(); }
  }
  async function send() {
    const text = drafts[selected]?.trim();
    if (!owned || !text || action.current || owned.is_archived) return;
    action.current = true; setPending(true); setFeedback("Waiting for the Assistant…"); setStreamText("");
    setDrafts(previous => ({ ...previous, [owned.id]: "" }));
    const controller = new AbortController(); turn.current = controller;
    let completed = false;
    let notice = "The response was interrupted. Check saved messages before sending again.";
    try {
      const { response, data } = await client.POST("/api/ai/conversations/{conversation_id}/messages", {
        params: params(owned.id), body: { text, stream: true }, signal: controller.signal, parseAs: "stream",
        headers: { Accept: "text/event-stream" },
      });
      if (!response.ok || !data || !response.headers.get("content-type")?.includes("text/event-stream")) throw Error();
      let proposed = false;
      for await (const event of readAIEvents(data)) {
        if (controller.signal.aborted) break;
        if (event.kind === "token" && typeof event.data.text === "string") {
          const token = event.data.text;
          setStreamText(previous => previous + token);
        }
        if (event.kind === "draft" || event.kind === "instruction_proposal") proposed = true;
        if (event.kind === "message_end") { completed = true; break; }
        if (event.kind === "error") { notice = "The Assistant could not finish. Check saved messages and your provider settings."; break; }
      }
      if (completed) notice = proposed ? "Proposal saved for review. Approval controls are not yet in this preview." : "";
      else if (controller.signal.aborted) notice = "Stopped waiting. Check saved messages before sending again.";
    } catch { if (controller.signal.aborted) notice = "Stopped waiting. Check saved messages before sending again."; }
    // Reconcile by reading only. A lost response must never submit the same prompt again.
    try { setConversation(await getConversation(owned.id)); setStreamText(""); setLoadError(false); }
    catch { setLoadError(true); notice = "Could not refresh saved messages. Refresh the conversation before sending again."; }
    setFeedback(notice); turn.current = null; action.current = false; setPending(false); retry(); status.retry();
  }

  return <div className="assistant-workspace">
    <div className="assistant-actions">
      <button type="button" disabled={pending} onClick={() => setInsights(false)} aria-pressed={!insights}>Conversations</button>
      <button type="button" disabled={pending} onClick={() => setInsights(true)} aria-pressed={insights}>Insights</button>
      <a href="/settings-preview?category=providers">Providers</a>
    </div>
    {insights ? <AssistantInsights /> : <>
      <div className="assistant-actions">
        <button type="button" disabled={pending || read.status !== "ready"} onClick={() => void manage(async () => {
          const created = await aiData(client.POST("/api/ai/conversations", { body: {} })); choose(created.id);
        })}>New conversation</button>
        <label><input type="checkbox" checked={archive} disabled={pending} onChange={event => setArchive(event.currentTarget.checked)} /> Show archived</label>
        <button type="button" disabled={pending} onClick={() => { retry(); status.retry(); setReadRevision(n => n + 1); }}>Refresh conversations</button>
      </div>
      {read.status === "ready" ? <label className="assistant-field">Conversation<select value={selected} disabled={pending}
        onChange={event => choose(event.currentTarget.value)}>
        <option value="">Choose a conversation</option>
        {read.data.filter(row => archive || !row.is_archived || row.id === selected).map(row =>
          <option value={row.id} key={row.id}>{row.title}{row.is_archived ? " (archived)" : ""}</option>)}
      </select></label> : <p role="status">{read.status === "failed" ? "Could not load conversations." : "Loading conversations…"}</p>}
      {status.read.status === "ready" && !status.read.data.configured && <p>No active AI provider. <a href="/settings-preview?category=providers">Configure a provider</a> to send messages.</p>}
      {owned && <>
        <div className="assistant-actions">
          {rename === undefined ? <button type="button" disabled={pending} onClick={() => setRename(owned.title)}>Rename</button> :
            <form className="assistant-actions" onSubmit={event => { event.preventDefault(); void manage(async () => {
              const row = await aiData(client.PATCH("/api/ai/conversations/{conversation_id}", { params: params(owned.id), body: { title: rename.trim() } }));
              setConversation({ ...owned, ...row }); setRename(undefined);
            }); }}><label>New title <input value={rename} disabled={pending} maxLength={200} required onChange={event => setRename(event.currentTarget.value)} /></label>
              <button disabled={pending || !rename.trim()}>Save title</button><button type="button" disabled={pending} onClick={() => setRename(undefined)}>Cancel rename</button></form>}
          <button type="button" disabled={pending} onClick={() => void manage(async () => {
            const row = await aiData(client.PATCH("/api/ai/conversations/{conversation_id}", { params: params(owned.id), body: { is_archived: !owned.is_archived } }));
            setConversation({ ...owned, ...row });
          })}>{owned.is_archived ? "Restore" : "Archive"}</button>
          <button type="button" disabled={pending} onClick={() => void manage(async () => {
            if (!await window.appDialogs?.confirm({ title: "Delete conversation?", message: "This removes the saved chat history.",
              confirmLabel: "Delete conversation", cancelLabel: "Cancel", danger: true })) return;
            const { response } = await client.DELETE("/api/ai/conversations/{conversation_id}", { params: params(owned.id) });
            if (!response.ok) throw Error();
            setDrafts(previous => ({ ...previous, [owned.id]: "" })); choose("");
          })}>Delete</button>
        </div>
        <div className="assistant-messages" ref={bottom} tabIndex={0} aria-label="Saved messages">
          {(owned.messages ?? []).filter(message => message.role === "user" || message.role === "assistant").map(message =>
            <section key={message.id}><strong>{message.role === "user" ? "You" : "Assistant"}</strong>
              <p>{message.content}</p>{message.draft_batch_id && <p className="muted">This message has a saved proposal.</p>}
            </section>)}
          {streamText && <section><strong>Assistant</strong><p>{streamText}</p></section>}
          {!owned.messages?.length && !streamText && <p>No messages in this conversation yet.</p>}
        </div>
        {!owned.is_archived && <form onSubmit={event => { event.preventDefault(); void send(); }}>
          <label className="assistant-field">Message<textarea rows={3} value={drafts[selected] ?? ""}
            onChange={event => { const text = event.currentTarget.value; setDrafts(previous => ({ ...previous, [selected]: text })); }} /></label>
          <div className="assistant-actions">
            <button disabled={pending || loadError || !drafts[selected]?.trim() || (status.read.status !== "ready" || !status.read.data.configured)}>Send</button>
            {turn.current && <button type="button" onClick={() => turn.current?.abort()}>Stop response</button>}
          </div>
        </form>}
      </>}
      {loadError && <p role="alert">Could not load saved messages. Refresh conversations to retry.</p>}
      <p role="status">{feedback}</p>
    </>}
  </div>;
}

const getConversation = (id: string, signal?: AbortSignal) => aiData(client.GET("/api/ai/conversations/{conversation_id}", {
  params: params(id), signal, cache: "no-store",
}));
