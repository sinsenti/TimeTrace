import { useEffect, useRef, useState } from "react";
import { CompletionDialog } from "../tasks/completion";
import { client } from "../reads";
import { useRead } from "../use-read";
import { aiData, AIRequestError, type AI } from "./api";
import { aiProposalChanged, announceAIProposalChange, useAIRevision, type ReviewTarget } from "./review-events";

const list = (_: string, signal: AbortSignal) => aiData(client.GET("/api/ai/drafts/batches", {
  signal, cache: "no-store", params: { query: { limit: 50 } },
}));
const exact = (batch_id: string) => ({ path: { batch_id } });
const load = (id: string, signal: AbortSignal) => aiData(client.GET("/api/ai/drafts/batches/{batch_id}", {
  params: exact(id), signal, cache: "no-store",
}));
type Item = AI["AIDraftItemResponse"];
type Batch = AI["AIDraftBatchDetailResponse"];
type Result = AI["AIApplyResult"] | AI["AIDraftBatchActionResult"];
type Decision = "approve" | "reject" | "undo" | "reapply";
const requiredState = { approve: "pending", reject: "pending", undo: "applied", reapply: "undone" };
const acceptedState = { approve: "applied", reject: "rejected", undo: "undone", reapply: "applied" };
const names = { approve: "Approve", reject: "Reject", undo: "Undo", reapply: "Reapply" };
const entity = (row: Item) => row.entity_type === "day_review" ? "day review" : row.entity_type;
const statusLabel = (label: string) => label === "applied" ? "Approved" : label === "partially_applied" ? "Partly approved" : label.replaceAll("_", " ");

function eligible(item: Item, decision: Decision) {
  return item.status === requiredState[decision] && ((decision !== "approve" && decision !== "reapply") || !item.is_stale);
}
function act(batch: string, decision: Decision, ids: string[]): Promise<Result> {
  const args = { params: exact(batch), body: { item_ids: ids } };
  if (decision === "approve") return aiData(client.POST("/api/ai/drafts/batches/{batch_id}/accept", args));
  if (decision === "reject") return aiData(client.POST("/api/ai/drafts/batches/{batch_id}/reject", args));
  if (decision === "undo") return aiData(client.POST("/api/ai/drafts/batches/{batch_id}/undo", args));
  return aiData(client.POST("/api/ai/drafts/batches/{batch_id}/reapply", args));
}

export function ProposalWorkspace({ target, choose, onBusy }: {
  target?: ReviewTarget; choose: (target?: ReviewTarget) => void; onBusy: (busy: boolean) => void;
}) {
  const revision = useAIRevision(aiProposalChanged);
  const { read, retry } = useRead(list, "proposals", 0, revision);
  if (target) return <BatchReview key={target.batch} target={target} onBack={() => choose()} onBusy={onBusy} revision={revision} />;
  return <section className="assistant-review" aria-labelledby="assistant-review-title">
    <div className="assistant-section-heading"><h3 id="assistant-review-title">Proposals</h3>
      <button type="button" onClick={retry}>Refresh proposals</button></div>
    <p className="muted">The Assistant proposes changes. They are not saved to tasks or Calendar until you approve them.</p>
    {read.status === "loading" ? <p role="status">Loading proposals…</p> : read.status === "failed" ?
      <p role="alert">Could not load proposal history.</p> : !read.data.length ? <p>No proposals yet.</p> :
      <ul className="assistant-review-list">{read.data.map(batch => <li key={batch.id}>
        <button type="button" onClick={() => choose({ batch: batch.id })}>
          <strong>{batch.summary || `${batch.item_count} proposed ${batch.item_count === 1 ? "change" : "changes"}`}</strong>
          <small>{statusLabel(batch.status)} · {new Date(batch.created_at).toLocaleString()}</small>
        </button>
      </li>)}</ul>}
  </section>;
}

export function InlineProposal({ batch, initiallyOpen, locked, onBusy }: {
  batch: string; initiallyOpen: boolean; locked: boolean; onBusy: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [visited, setVisited] = useState(initiallyOpen);
  return <details className="assistant-inline-proposal" open={open} onToggle={event => {
    const next = event.currentTarget.open;
    setOpen(next);
    if (next) setVisited(true);
  }}>
    <summary onClick={event => { if (locked) event.preventDefault(); }}>Proposed changes</summary>
    {visited && <InlineBatch batch={batch} locked={locked} onBusy={onBusy} />}
  </details>;
}

function InlineBatch({ batch, locked, onBusy }: { batch: string; locked: boolean; onBusy: (busy: boolean) => void }) {
  const revision = useAIRevision(aiProposalChanged);
  return <BatchReview target={{ batch }} onBusy={onBusy} revision={revision} locked={locked} />;
}

function BatchReview({ target, onBack, onBusy, revision, locked = false }: {
  target: ReviewTarget; onBack?: () => void; onBusy: (busy: boolean) => void; revision: number; locked?: boolean;
}) {
  const { read, retry } = useRead(load, target.batch, 0, revision);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errors, setErrors] = useState<AI["AIDraftItemResult"][]>([]);
  const [policies, setPolicies] = useState<NonNullable<AI["AIApplyResult"]["completion_policies"]>>([]);
  const [held, setHeld] = useState(false);
  const lock = useRef(false);
  const focusItem = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (read.status === "ready" && target.item) focusItem.current?.focus({ preventScroll: false });
  }, [target.item, read.status]);

  async function decide(batch: Batch, command: Decision, selected: Item[]) {
    if (lock.current || locked || held || !selected.length) return;
    lock.current = true; setBusy(true); onBusy(true); setNotice(""); setErrors([]);
    let nextPolicies: typeof policies = [];
    let sent = false;
    try {
      const description = command === "reject" ? "This dismisses the proposal without changing saved data."
        : command === "undo" ? "TimeTrace will reverse these changes only if the saved records still match."
          : "This applies the reviewed changes to your saved data. TimeTrace will check for conflicts before applying them.";
      if (!await window.appDialogs?.confirm({ title: `${names[command]} ${selected.length === 1 ? "this change" : `${selected.length} changes`}?`,
        message: description, confirmLabel: names[command], cancelLabel: "Cancel",
        danger: command === "undo" || (command !== "reject" && selected.some(item => item.op === "delete")) })) return;
      sent = true;
      const result = await act(batch.id, command, selected.map(item => item.id));
      const outcomes = result.items.filter(item => item.error || item.status !== acceptedState[command]);
      const count = result.items.length - outcomes.length;
      setNotice(`${count} of ${selected.length} changes ${acceptedState[command]}.${outcomes.length ? " Review the remaining results below." : ""}`);
      setErrors(outcomes);
      if ("completion_policies" in result) nextPolicies = result.completion_policies ?? [];
      setPolicies(nextPolicies);
      announceAIProposalChange(command !== "reject" && count > 0);
    } catch (error) {
      if (sent && error instanceof AIRequestError && [400, 404, 409, 422].includes(error.status)) {
        setNotice("TimeTrace refused this decision. The proposal or undo window may have changed.");
        retry();
      } else if (sent) {
        setHeld(true);
        setNotice("The decision was not confirmed. Refresh the saved proposal before taking another action; nothing is retried automatically.");
        announceAIProposalChange(command !== "reject");
      }
    } finally { lock.current = false; setBusy(false); if (!nextPolicies.length) onBusy(false); }
  }
  const disabled = locked || busy || held || policies.length > 0;
  return <section className="assistant-review" aria-label="Review changes">
    {onBack && <div className="assistant-section-heading"><h3>Review changes</h3>
      <button type="button" disabled={busy || policies.length > 0} onClick={onBack}>All proposals</button></div>}
    {notice && <p role="status" className="assistant-review-notice">{notice}</p>}
    {held && <button type="button" disabled={locked || busy} onClick={async () => {
      if (lock.current) return;
      lock.current = true; setBusy(true); onBusy(true);
      try {
        await load(target.batch, new AbortController().signal);
        setHeld(false); retry(); setNotice("Saved proposal rechecked. Review its current status before acting.");
      } catch { setNotice("Could not check the saved proposal. No decision was retried."); }
      finally { lock.current = false; setBusy(false); onBusy(false); }
    }}>Recheck saved proposal</button>}
    {read.status === "loading" ? <p role="status">Loading changes…</p> : read.status === "failed" ?
      <p role="alert">Could not refresh the proposal. <button onClick={retry}>Retry read</button></p> : <>
      {read.data.summary && <p>{read.data.summary}</p>}
      {(read.data.items ?? []).map(item => <article key={item.id} tabIndex={item.id === target.item ? -1 : undefined}
        ref={item.id === target.item ? focusItem : undefined} className="assistant-proposal-card" data-ai-proposal-item={item.id}>
        <div className="assistant-proposal-heading"><strong>{item.display_title || `${item.op} ${entity(item)}`}</strong>
          <small className="assistant-proposal-status" data-status={item.status}>{statusLabel(item.status)}{item.is_stale && " · Saved data changed"}</small></div>
        <p>{item.op === "delete" ? "Remove" : item.op === "update" ? "Update" : "Create"} {entity(item)}</p>
        {item.rationale && <p className="muted">{item.rationale}</p>}
        {onBack ? <Changes item={item} /> : <InlineChanges item={item} />}
        {(errors.find(result => result.item_id === item.id)?.error || item.error) &&
          <p role="status">{errors.find(result => result.item_id === item.id)?.error || item.error}</p>}
        <div className="assistant-actions">
          {(Object.keys(names) as Decision[]).filter(command => eligible(item, command)).map(command =>
            <button type="button" key={command} disabled={disabled} onClick={() => void decide(read.data, command, [item])}>{names[command]}</button>)}
        </div>
      </article>)}
      <div className="assistant-actions assistant-batch-actions">
        {(Object.keys(names) as Decision[]).map(command => {
          const items = (read.data.items ?? []).filter(item => eligible(item, command));
          return items.length > 1 && <button type="button" key={command} disabled={disabled}
            onClick={() => void decide(read.data, command, items)}>{names[command]} {items.length} changes</button>;
        })}
      </div>
    </>}
    {policies[0] && <CompletionDialog key={policies[0].task_id} policy={policies[0]} finish={message => {
      announceAIProposalChange(true); setNotice(message); setPolicies(policies.slice(1)); if (policies.length === 1) onBusy(false);
    }} />}
  </section>;
}

const fields: Record<string, string> = { title: "Title", task_id: "Assigned task ID", notes: "Notes", tags: "Tags", description: "Description",
  start_time: "Start", end_time: "End", estimated_minutes: "Estimate (minutes)", priority: "Priority", category: "Category", status: "Status",
  assigned_date: "Target day", due_date: "Due day", date_str: "Day", overall_rating: "Rating", highlights: "Highlights", friction: "Friction" };
const proposalTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function InlineChanges({ item }: { item: Item }) {
  const proposed = item.proposed ?? {};
  const baseline = item.baseline ?? {};
  const value = (key: string) => item.op === "delete" ? baseline[key] : proposed[key] ?? baseline[key];
  const format = (raw: unknown) => {
    if (typeof raw !== "string") return;
    const date = new Date(/(?:Z|[+-]\d{2}:\d{2})$/i.test(raw) ? raw : `${raw}Z`);
    return Number.isFinite(+date) ? proposalTime.format(date) : undefined;
  };
  const start = format(value("start_time")), end = format(value("end_time"));
  return <>
    {start && end && <p className="assistant-proposal-interval">{start} – {end}</p>}
    <details className="assistant-proposal-details"><summary>Change details</summary><Changes item={item} /></details>
  </>;
}

function Changes({ item }: { item: Item }) {
  const proposed = item.proposed ?? {};
  const previous = item.baseline ?? {};
  const source = item.op === "delete" ? previous : proposed;
  const keys = Object.keys(source).filter(key => !["ui_kind", "group_key"].includes(key));
  if (!keys.length) return null;
  return <dl className="assistant-proposal-fields">{keys.map(key => <div key={key}>
    <dt>{fields[key] ?? key.replaceAll("_", " ")}</dt>
    <dd>{item.op === "update" && Object.hasOwn(previous, key) && previous[key] !== source[key] && <><del>{display(previous[key])}</del><span> → </span></>}
      {display(source[key])}</dd>
  </div>)}</dl>;
}

function display(value: unknown): string {
  if (value == null || value === "") return "None";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" || typeof value === "number") return String(value);
  return JSON.stringify(value);
}
