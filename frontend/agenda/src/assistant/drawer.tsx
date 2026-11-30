import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePlanDepartureGuard } from "../plan-shared";
import { client } from "../reads";
import { useRead } from "../use-read";
import { aiData, type AI } from "./api";
import { AssistantInsights } from "./insights";
import { InstructionCard } from "./instructions";
import { InlineProposal, ProposalWorkspace } from "./proposals";
import { aiReviewRequested, announceAIProposalChange, type ReviewTarget } from "./review-events";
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
  const direct = new URLSearchParams(location.search).get("assistant_chat");
  if (direct && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(direct)) return { open: true, selected: direct };
  try { return JSON.parse(sessionStorage.getItem(sessionKey) ?? "{}") ?? {}; } catch { return {}; }
}

export function AssistantDrawer() {
  const [initial] = useState(sessionState);
  const [open, setOpen] = useState(initial.open === true);
  const [mounted, setMounted] = useState(initial.open === true);
  const [compact, setCompact] = useState(() => matchMedia("(max-width: 640px)").matches);
  const [selected, setSelected] = useState(typeof initial.selected === "string" ? initial.selected : "");
  const [reviewRequest, setReviewRequest] = useState<ReviewTarget>();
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
    function review(event: Event) {
      const target = (event as CustomEvent<ReviewTarget>).detail;
      if (!target?.batch) return;
      if (!open) focusOnOpen.current = true;
      setMounted(true); setOpen(true); setReviewRequest({ ...target });
    }
    window.addEventListener("keydown", keyboard);
    window.addEventListener(aiReviewRequested, review);
    return () => { window.removeEventListener("keydown", keyboard); window.removeEventListener(aiReviewRequested, review); };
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
      <header className="assistant-header">
        <div className="assistant-identity"><span className="assistant-mark" aria-hidden="true"><AssistantIcon /></span>
          <h2 id="assistant-title" ref={heading} tabIndex={-1}>AI Assistant</h2></div>
        <button type="button" className="assistant-icon-button" aria-label="Close Assistant" title="Close Assistant" onClick={toggle}>
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </header>
      <AssistantWorkspace selected={selected} select={setSelected} reviewRequest={reviewRequest} />
    </aside>, document.body)}
  </>;
}

function AssistantWorkspace({ selected, select, reviewRequest }: { selected: string; select: (id: string) => void; reviewRequest?: ReviewTarget }) {
  const { read, retry } = useRead(catalog, "conversations");
  const status = useRead(statusRead, "status");
  const [view, setView] = useState<"chat" | "history" | "insights" | "review">(reviewRequest ? "review" : "chat");
  const [reviewTarget, setReviewTarget] = useState(reviewRequest);
  const [reviewBusy, setReviewBusy] = useState(false);
  const seenRequest = useRef(reviewRequest);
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
  const locked = pending || reviewBusy;
  usePlanDepartureGuard(locked || Object.values(drafts).some(text => Boolean(text.trim())) || rename !== undefined);
  useEffect(() => {
    if (locked || !reviewRequest || seenRequest.current === reviewRequest) return;
    seenRequest.current = reviewRequest;
    setReviewTarget(reviewRequest); setView("review");
  }, [reviewRequest, locked]);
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
    setView("chat");
    if (id === selected) return;
    setFeedback(""); setRename(undefined); setStreamText(""); setConversation(undefined);
    select(id);
  }
  async function manage(operation: () => Promise<void>) {
    if (action.current || reviewBusy) return;
    action.current = true; setPending(true); setFeedback("");
    try { await operation(); }
    catch { setFeedback("The change could not be confirmed. Refresh conversations before retrying."); }
    finally { action.current = false; setPending(false); retry(); }
  }
  async function send() {
    const text = drafts[selected]?.trim();
    if (!owned || !text || action.current || reviewBusy || owned.is_archived) return;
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
      if (completed) notice = proposed ? "Proposal saved for your review. No changes were applied." : "";
      else if (controller.signal.aborted) notice = "Stopped waiting. Check saved messages before sending again.";
    } catch { if (controller.signal.aborted) notice = "Stopped waiting. Check saved messages before sending again."; }
    // Reconcile by reading only. A lost response must never submit the same prompt again.
    try { setConversation(await getConversation(owned.id)); setStreamText(""); setLoadError(false); }
    catch { setLoadError(true); notice = "Could not refresh saved messages. Refresh the conversation before sending again."; }
    announceAIProposalChange(); // A partial turn may have persisted drafts without sending an event.
    setFeedback(notice); turn.current = null; action.current = false; setPending(false); retry(); status.retry();
  }

  const refresh = () => { retry(); status.retry(); setReadRevision(n => n + 1); };
  const start = () => void manage(async () => {
    const created = await aiData(client.POST("/api/ai/conversations", { body: {} })); choose(created.id);
  });
  const messages = (owned?.messages ?? []).filter(message => message.role === "user" || message.role === "assistant");
  const latestProposalMessage = messages.filter(message => message.draft_batch_id).at(-1)?.id;
  const activeProvider = status.read.status === "ready" && status.read.data.configured;
  const recent = read.status === "ready" ? read.data.filter(row => archive || !row.is_archived || row.id === selected) : [];
  return <div className="assistant-workspace">
    <nav className="assistant-toolbar" aria-label="Assistant views">
      <button className="assistant-new" type="button" disabled={locked || read.status !== "ready"} onClick={start}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
        New chat
      </button>
      <button type="button" disabled={locked} onClick={() => setView(view === "history" ? "chat" : "history")} aria-pressed={view === "history"}>History</button>
      <button type="button" disabled={locked} onClick={() => setView(view === "insights" ? "chat" : "insights")} aria-pressed={view === "insights"}>Insights</button>
      <button type="button" disabled={locked} onClick={() => setView(view === "review" ? "chat" : "review")} aria-pressed={view === "review"}>Review</button>
    </nav>
    {view === "review" ? <div className="assistant-content"><ProposalWorkspace target={reviewTarget} choose={setReviewTarget} onBusy={setReviewBusy} /></div>
      : view === "insights" ? <div className="assistant-content"><AssistantInsights /></div> : view === "history" ?
      <section className="assistant-content assistant-history" aria-labelledby="assistant-history-title">
        <div className="assistant-section-heading"><h3 id="assistant-history-title">Conversations</h3>
          <button type="button" onClick={() => setView("chat")}>Back to chat</button></div>
        {read.status !== "ready" ? <p role="status">{read.status === "failed" ? "Could not load conversations." : "Loading conversations…"}</p> :
          recent.length ? <ul>{recent.map(row => <li key={row.id}>
            <button type="button" disabled={pending} aria-current={row.id === selected ? "true" : undefined} onClick={() => choose(row.id)}>
              <span>{row.title}</span>{row.is_archived && <small>Archived</small>}
            </button></li>)}</ul> : <p>No conversations yet.</p>}
        <div className="assistant-actions assistant-history-options">
          <label><input type="checkbox" checked={archive} onChange={event => setArchive(event.currentTarget.checked)} /> Show archived</label>
          <button type="button" disabled={pending} onClick={refresh}>Refresh conversations</button>
          <a href="/settings-preview?category=providers">Providers</a>
        </div>
      </section> : <>
      {owned && <div className="assistant-thread" data-conversation={owned.id}>
        <div className="assistant-thread-heading">
          <h3 title={owned.title}>{owned.title}{owned.is_archived && <small>Archived</small>}</h3>
          {rename === undefined && <details className="assistant-thread-menu"><summary aria-label="Conversation actions" title="Conversation actions">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true"><circle cx="4" cy="9" r="1.2"/><circle cx="9" cy="9" r="1.2"/><circle cx="14" cy="9" r="1.2"/></svg>
          </summary><div className="assistant-thread-menu-items" onClick={event => {
            if (event.target instanceof Element && event.target.closest("button")) event.currentTarget.closest("details")!.open = false;
          }}>
          <button type="button" disabled={pending} onClick={() => setRename(owned.title)}>Rename</button>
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
          </div></details>}
        </div>
        {rename !== undefined && (
            <form className="assistant-actions" onSubmit={event => { event.preventDefault(); void manage(async () => {
              const row = await aiData(client.PATCH("/api/ai/conversations/{conversation_id}", { params: params(owned.id), body: { title: rename.trim() } }));
              setConversation({ ...owned, ...row }); setRename(undefined);
            }); }}><label>New title <input value={rename} disabled={pending} maxLength={200} required onChange={event => setRename(event.currentTarget.value)} /></label>
              <button disabled={pending || !rename.trim()}>Save title</button><button type="button" disabled={pending} onClick={() => setRename(undefined)}>Cancel rename</button></form>)}
      </div>}
      <div className="assistant-content assistant-messages" ref={bottom} tabIndex={0} aria-label="Saved messages">
        {messages.map(message => <section key={message.id} className={`assistant-message assistant-message-${message.role}`}>
          <strong>{message.role === "user" ? "You" : "Assistant"}</strong>
          <p>{message.content}</p>{message.draft_batch_id && <InlineProposal batch={message.draft_batch_id}
            initiallyOpen={message.id === latestProposalMessage} locked={locked} onBusy={setReviewBusy} />}
        </section>)}
        {streamText && <section className="assistant-message assistant-message-assistant"><strong>Assistant</strong><p>{streamText}</p></section>}
        {(owned?.instruction_proposals ?? []).map(proposal => <InstructionCard key={proposal.id} proposal={proposal} disabled={locked}
          busy={setReviewBusy} changed={next => setConversation(previous => previous?.id !== owned?.id || !previous ? previous : ({
            ...previous, instruction_proposals: previous.instruction_proposals?.map(row => row.id === next.id ? next : row),
          }))} />)}
        {!messages.length && !streamText && <div className="assistant-empty">
          <span className="assistant-mark" aria-hidden="true"><AssistantIcon /></span>
          {selected && !owned ? <p role="status">{loadError ? "Could not load this conversation." : "Loading conversation…"}</p> : <>
            <h3>{owned?.is_archived ? "No saved messages" : "What are you working on?"}</h3>
            {!owned?.is_archived && <p>Ask about your schedule or get help planning your next steps.</p>}
          </>}
          {!selected && read.status === "ready" && recent.length > 0 && <button type="button" onClick={() => setView("history")}>Browse conversations</button>}
        </div>}
      </div>
      <div className="assistant-footer">
        {loadError && <p role="alert">Could not load saved messages. <button type="button" disabled={pending} onClick={refresh}>Refresh conversation</button></p>}
        <p className="assistant-feedback" role="status">{feedback}</p>
        {status.read.status === "ready" && !activeProvider && <p className="assistant-provider-note">
          <a href="/settings-preview?category=providers">Configure a provider</a> to send messages.</p>}
        {status.read.status === "failed" && <p className="assistant-provider-note">Could not check the provider. <button type="button" onClick={status.retry}>Retry</button></p>}
        {owned && !owned.is_archived && <form className="assistant-composer" onSubmit={event => { event.preventDefault(); void send(); }}>
          <label className="assistant-field"><span className="preview-visually-hidden">Message</span><textarea rows={2} placeholder="Message the Assistant…" value={drafts[selected] ?? ""}
            onChange={event => { const text = event.currentTarget.value; setDrafts(previous => ({ ...previous, [selected]: text })); }} /></label>
          {turn.current ? <button type="button" className="assistant-send" aria-label="Stop response" title="Stop response" onClick={() => turn.current?.abort()}>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
          </button> : <button type="submit" className="assistant-send" aria-label="Send" title="Send message"
            disabled={locked || loadError || !drafts[selected]?.trim() || !activeProvider}>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>
          </button>}
        </form>}
      </div>
    </>}
  </div>;
}

function AssistantIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-5l1-2a7.5 7.5 0 1 1 16-2.5Z"/><path d="M8 11.5h8M8 15h5"/>
  </svg>;
}

const getConversation = (id: string, signal?: AbortSignal) => aiData(client.GET("/api/ai/conversations/{conversation_id}", {
  params: params(id), signal, cache: "no-store",
}));
