import { useState } from "react";
import { PlanDialog } from "../plan-shared";
import { interval } from "../ledger";
import { google, googleId, roleLabel, type Action, type Publication } from "./api";
import { useGoogle, useGoogleCommand, useGoogleRead, useInbox, usePublications } from "./state";

export type Material = { title?: string; notes?: string | null; time?: [string, string]; start_time?: string; end_time?: string;
  unsupported?: boolean; recurring?: boolean; summary?: string; description?: string | null;
  start?: { dateTime?: string }; end?: { dateTime?: string }; recurrence?: string[] } | null;
export function CalendarMaterial({ label, value }: { label: string; value?: Material }) {
  const start = value?.time?.[0] ?? value?.start_time ?? value?.start?.dateTime;
  const end = value?.time?.[1] ?? value?.end_time ?? value?.end?.dateTime;
  const title = value?.title ?? value?.summary;
  const notes = value?.notes ?? value?.description;
  return <div><h4>{label}</h4>{!value ? <p>No remaining copy.</p> : value.unsupported ? <p>Unsupported event type.</p> : <>
    {title && <p><strong>{title}</strong>{value.recurring && " · Recurring"}</p>}
    {start && <p>{interval(start, end ?? null)}</p>}{notes && <p className="notes">{notes}</p>}
    {value.recurrence && <p>{value.recurrence.join(", ")}</p>}
  </>}</div>;
}

const blockLabel: Record<string, string> = {
  existing_work_overlap: "Overlaps existing recorded work", proposal_overlap: "Overlaps another Google proposal",
  unfinished_timer_overlap: "Overlaps an unfinished timer", unsupported: "Unsupported event", stale: "Review is stale",
};
export function Blocks({ values }: { values: string[] }) {
  return values.length > 0 && <ul aria-label="Review blockers">{values.map(code => <li key={code}>{blockLabel[code] ?? code.replaceAll("_", " ")}</li>)}</ul>;
}

export type LinkedAction = "use_google" | "keep_local" | "remove_google" | "delete_work" | "edit";
type LinkedPreview = { preview_token: string; local: Material; google: Material; desired?: Material; cached_google?: boolean; blocked: string[];
  conflicts: string[] };
export function LinkedWorkReview({ id, action, changes, origin, disabled, done, close }: { id: string; action: LinkedAction; changes?: object;
  origin?: "native_delete"; disabled?: boolean; done?: () => void; close?: () => void }) {
  const command = useGoogleCommand();
  const [preview, setPreview] = useState<LinkedPreview>();
  const [saved, setSaved] = useState(false);
  const path = `/publications/${googleId(id)}/review`;
  const label = { use_google: "Use Google version", keep_local: "Keep TimeTrace version", remove_google: "Remove Google copy only",
    delete_work: "Delete recorded work and reconcile its Google copy", edit: "Save reviewed changes" }[action];
  return <section className="google-review" aria-label={label}>
    {!saved && <button type="button" disabled={command.busy || disabled} onClick={() => command.run(async () => {
      setPreview(undefined); setPreview(await google<LinkedPreview>(`${path}-preview`, "POST", { action, ...(changes ? { changes } : {}), ...(origin ? { origin } : {}) }));
    }, false)}>Preview: {label}</button>}
    {preview && <>
      <CalendarMaterial label="TimeTrace" value={preview.local} /><CalendarMaterial label="Google Calendar" value={preview.google} />
      {preview.desired && <CalendarMaterial label="Proposed version" value={preview.desired} />}
      {preview.cached_google && <p>Google version is cached, not freshly checked.</p>}
      <Blocks values={preview.blocked} />
      {preview.conflicts.length > 0 && <p>Conflicting fields: {preview.conflicts.join(", ")}</p>}
      <button type="button" disabled={command.busy || disabled || preview.blocked.length > 0} onClick={() => command.run(async () => {
        const token = preview.preview_token; setPreview(undefined);
        await google(path, "POST", { preview_token: token, consent: true }); setSaved(true); done?.();
      })}>Confirm: {label}</button>
      <button type="button" disabled={command.busy} onClick={() => { setPreview(undefined); close?.(); }}>Cancel preview</button>
    </>}
    {saved && <p role="status">Decision saved. Check Google Calendar status for any pending change.</p>}
    {command.error && <p role="alert">{command.error} Refresh the review before making another decision.</p>}
  </section>;
}

type Proposal = NonNullable<Material> & { id: string; state: string };
type Choice = { action: "new" | "distinct_activity" | "reuse"; reuse_work_id?: string; link_choice?: "keep_native_copy" | "use_proposal_copy" };
type WorkPreview = { preview_token: string; proposal: Material; blocked: string[]; duration_seconds: number;
  existing_work: (NonNullable<Material> & { id: string })[]; overlapping_proposals: (NonNullable<Material> & { id: string })[];
  existing_publication: object | null; decision: Choice };

function WorkProposal({ item }: { item: Proposal }) {
  const command = useGoogleCommand();
  const [preview, setPreview] = useState<WorkPreview>();
  const [choice, setChoice] = useState<Choice>({ action: "new" });
  const [linkChoice, setLinkChoice] = useState<Choice["link_choice"]>();
  const [completed, setCompleted] = useState(false);
  const base = `/work-proposals/${googleId(item.id)}`;
  function inspect(decision: Choice) {
    command.run(async () => { setPreview(await google<WorkPreview>(`${base}/preview`, "POST", decision)); setChoice(decision); }, false);
  }
  function decide(action: "approve" | "decline") {
    if (!preview) return;
    command.run(async () => {
      const payload = { ...preview.decision, preview_token: preview.preview_token }; setPreview(undefined);
      await google(`${base}/${action}`, "POST", payload); setCompleted(true);
    });
  }
  if (completed) return <p role="status">Work decision saved.</p>;
  return <section className="google-review">
    <CalendarMaterial label="Proposal" value={item} />
    {!preview && <button type="button" disabled={command.busy} onClick={() => inspect({ action: "new" })}>Review this proposal</button>}
    {preview && <>
      <Blocks values={preview.blocked} />
      {preview.existing_work.map(row => <CalendarMaterial key={row.id} label={`Existing work · ${row.id.slice(-8)}`} value={row} />)}
      {preview.overlapping_proposals.map(row => <CalendarMaterial key={row.id} label="Overlapping proposal" value={row} />)}
      {preview.existing_publication && <p>This work already has a Google copy. Review which Google copy to keep before linking.</p>}
      {preview.existing_work.length + preview.overlapping_proposals.length > 0 && <fieldset disabled={command.busy}>
        <legend>Review overlap individually</legend>
        <button type="button" onClick={() => inspect({ action: "distinct_activity" })}>Preview as distinct activity</button>
        {preview.existing_work.map(row => <button type="button" key={row.id} onClick={() => inspect({ action: "reuse", reuse_work_id: row.id })}>Preview link to work {row.id.slice(-8)}</button>)}
        {choice.action === "reuse" && <><label>Google copy choice <select value={linkChoice ?? ""} onChange={event => {
          const value = event.currentTarget.value;
          setLinkChoice(value === "keep_native_copy" || value === "use_proposal_copy" ? value : undefined);
        }}><option value="">Choose when needed</option><option value="keep_native_copy">Keep already linked copy</option><option value="use_proposal_copy">Use proposal's copy</option></select></label>
          <button type="button" disabled={!linkChoice} onClick={() => inspect({ ...choice, link_choice: linkChoice })}>Preview copy choice</button></>}
      </fieldset>}
      <p>Decision: {choice.action === "reuse" ? "Link existing work without adding credit" : choice.action === "distinct_activity" ? "Record as a separate activity" : "Record a new interval"}</p>
      <button type="button" disabled={command.busy || preview.blocked.length > 0} onClick={() => decide("approve")}>Approve reviewed work</button>
      <button type="button" disabled={command.busy} onClick={() => decide("decline")}>Decline change</button>
    </>}
    {command.error && <p role="alert">{command.error}</p>}
  </section>;
}

function WorkBatch({ id }: { id: string }) {
  const { data, error } = useGoogleRead<{ batches: { id: string; proposals: Proposal[] }[] }>("/work-proposals");
  const command = useGoogleCommand();
  const candidates = data?.batches.find(item => item.id === id)?.proposals.filter(item => item.state === "pending") ?? [];
  const [preview, setPreview] = useState<{ items: (WorkPreview & { proposal_id: string })[]; eligible_duration_seconds: number }>();
  const [result, setResult] = useState("");
  const eligible = preview?.items.filter(item => !item.blocked.length) ?? [];
  return <>
    {error && <p role="alert">{error}</p>}
    {data && !candidates.length && <p>No work remains in this batch.</p>}
    {!!candidates.length && <form onSubmit={event => {
      event.preventDefault(); const ids = new FormData(event.currentTarget).getAll("proposal");
      command.run(async () => {
        setPreview(undefined); setResult("");
        if (!ids.length || ids.length > 100) throw new Error("Select between 1 and 100 proposals.");
        setPreview(await google("/work-proposals/preview", "POST", { proposal_ids: ids }));
      }, false);
    }}>
      <fieldset disabled={command.busy}><legend>Select work to preview as a batch</legend>
        {candidates.map(item => <label key={item.id}><input name="proposal" type="checkbox" value={item.id}
          onChange={() => setPreview(undefined)} /> {item.title} · {item.start_time && interval(item.start_time, item.end_time ?? null)}</label>)}
        <button type="submit">Preview selected work</button>
      </fieldset>
    </form>}
    {preview && <>
      <p>{eligible.length} eligible · {Math.round(preview.eligible_duration_seconds / 60)} minutes in total. Blocked items require individual review.</p>
      {preview.items.map(item => <section key={item.proposal_id}><CalendarMaterial label="Selected proposal" value={item.proposal} /><Blocks values={item.blocked} /></section>)}
      <button type="button" disabled={command.busy || !eligible.length} onClick={() => command.run(async () => {
        setPreview(undefined);
        const { items } = await google<{ items: { status: string }[] }>("/work-proposals/approve", "POST", {
          items: eligible.map(({ proposal_id, preview_token }) => ({ proposal_id, preview_token })),
        });
        const count = items.filter(item => item.status === "approved").length;
        setResult(`${count} approved. ${items.length - count} not approved; review any remaining proposals again.`);
      })}>Approve {eligible.length} eligible {eligible.length === 1 ? "proposal" : "proposals"}</button>
    </>}
    {result && <p role="status">{result}</p>}
    {command.error && <p role="alert">{command.error}</p>}
    {candidates.map(item => <WorkProposal key={item.id} item={item} />)}
  </>;
}

type PlanConflict = { id: string; fields: string[]; disclosure: string; local: Material; google: Material; consent_token: string;
  linked_work: { id: string }[]; unfinished_timers: { id: string }[] };
function PlanReview({ id }: { id: string }) {
  const { data, error } = useGoogleRead<{ reviews: PlanConflict[] }>("/plan-reviews");
  const command = useGoogleCommand();
  const row = data?.reviews.find(item => item.id === id);
  const [done, setDone] = useState(false);
  return <>
    {error && <p role="alert">{error}</p>}
    {row && !done && <>
      <p>{row.disclosure}</p><p>Conflicting fields: {row.fields.join(", ")}</p>
      <CalendarMaterial label="TimeTrace" value={row.local} /><CalendarMaterial label="Google Calendar" value={row.google} />
      <p>{row.linked_work.length} linked work entries · {row.unfinished_timers.length} unfinished timers.</p>
      {(["local", "google"] as const).map(choice => <button type="button" disabled={command.busy} key={choice} onClick={() => command.run(async () => {
        await google(`/plan-reviews/${googleId(id)}`, "POST", { consent: true, choice, consent_token: row.consent_token }); setDone(true);
      })}>Use {choice === "local" ? "TimeTrace" : "Google"} version</button>)}
    </>}
    {done && <p role="status">Plan decision saved.</p>}
    {command.error && <p role="alert">{command.error}</p>}
  </>;
}

function SeriesReview({ id, provider }: { id: string; provider?: boolean }) {
  const command = useGoogleCommand();
  const path = provider ? `/recurring-plans/${googleId(id)}/master-review` : `/series/${googleId(id)}/review`;
  const [review, setReview] = useState<{ consent_token: string; google?: Material; master?: Material;
    disclosure: string; changes: Record<string, unknown>; affected?: unknown[] }>();
  return <section className="google-review">
    <button type="button" disabled={command.busy} onClick={() => command.run(async () => {
      setReview(undefined); setReview(await google(`${path}-preview`, "POST"));
    }, false)}>Preview Google series review</button>
    {review && <>
      <p>{review.disclosure}</p>
      <CalendarMaterial label="Google series" value={review.google ?? review.master} />
      <p>Changed fields: {Object.keys(review.changes).map(key => key.replaceAll("_", " ")).join(", ") || "None"}.</p>
      {review.affected && <p>{review.affected.length} eligible future occurrences.</p>}
      <button type="button" disabled={command.busy} onClick={() => command.run(async () => {
        setReview(undefined);
        await google(path, "POST", { consent_token: review.consent_token, consent: true });
      })}>Accept reviewed Google series changes</button>
    </>}
    {command.error && <p role="alert">{command.error}</p>}
  </section>;
}

function PublicationReview({ publication, disabled }: { publication: Publication; disabled: boolean }) {
  const command = useGoogleCommand();
  const [action, setAction] = useState<LinkedAction>();
  return <>
    <p>{roleLabel[publication.role]} · {publication.calendar_name} · {publication.state.replaceAll("_", " ")}</p>
    {publication.error_code && <p>Sync issue: {publication.error_code.replaceAll("_", " ")}</p>}
    {!disabled && publication.series_task_id && publication.state === "review" && <SeriesReview id={publication.id} />}
    {!disabled && publication.occurrence_id && publication.review_required && <SeriesReview id={publication.occurrence_id} provider />}
    {!disabled && publication.role === "plans" && publication.plan_id && publication.review_required && <PlanReview id={publication.id} />}
    {publication.work_id && publication.state === "pending" && <button type="button" disabled={command.busy}
      onClick={() => { if (window.confirm("Cancel this upload? Recorded work will stay in TimeTrace.")) command.run(() => google(`/publications/${googleId(publication.id)}/cancel`, "POST")); }}>Cancel upload</button>}
    {!disabled && publication.work_id && (["review", "saved", "removed"].includes(publication.state) || publication.error_code === "google_event_changed") && <>
      <label>Review a decision <select value={action ?? ""} onChange={event => {
        const picked = event.currentTarget.value;
        setAction(picked === "use_google" || picked === "keep_local" || picked === "remove_google" ? picked : undefined);
      }}><option value="">Choose decision</option><option value="use_google">Use Google version</option><option value="keep_local">Keep TimeTrace version</option><option value="remove_google">Remove Google copy only</option></select></label>
      {action && <LinkedWorkReview key={action} id={publication.id} action={action} />}
    </>}
    {command.error && <p role="alert">{command.error}</p>}
  </>;
}

function ActionDetails({ item }: { item: Action }) {
  const { status, refresh } = useGoogle();
  const { data, error: publicationsError } = usePublications();
  const publication = data?.publications.find(row => row.id === item.target_id);
  const source = status?.calendars.find(row => row.id === item.target_id);
  const command = useGoogleCommand();
  return <>
    {status?.paused && <p>Sync is paused. Resume before reviewing changes or contacting Google.</p>}
    {item.kind === "work_batch" && !status?.paused && item.state === "review" && <WorkBatch id={item.target_id} />}
    {item.kind === "publication" && publicationsError && <p role="alert">{publicationsError}</p>}
    {item.kind === "publication" && publication && <PublicationReview publication={publication}
      disabled={Boolean(status?.paused) || !publication.destination_enabled} />}
    {item.kind === "source" && source && <p>{source.name} · {source.stale ? "Calendar access is stale." : "Calendar sync failed."}</p>}
    {source?.recovery === "retry" && source.selected && !status?.paused && <button type="button" disabled={command.busy}
      onClick={() => command.run(() => google(`/sources/${googleId(source.id)}/retry`, "POST"))}>Retry calendar sync</button>}
    <div className="google-controls"><a href="/settings-preview#google-calendar">Google Calendar settings</a>
      {item.state !== "resolved" && !item.dismissed && <button type="button" disabled={command.busy} onClick={() => command.run(async () => {
        await google(`/actions/${googleId(item.id)}/dismiss`, "POST", { expected_revision: item.revision }); refresh();
      }, false)}>Dismiss notice</button>}</div>
    {command.error && <p role="alert">{command.error}</p>}
  </>;
}

export function GoogleNotifications() {
  const { status, refresh } = useGoogle();
  const { data, error } = useInbox();
  const [launcher, setLauncher] = useState<HTMLButtonElement>();
  const [selection, setSelection] = useState<string>();
  const [showHistory, setShowHistory] = useState(false);
  if (!status?.connected) return null;
  const items = data?.groups.flatMap(group => group.items) ?? [];
  const selected = items.find(item => item.id === selection);
  const active = items.filter(item => item.state !== "resolved" && !item.dismissed);
  const actionable = active.filter(item => ["review", "failure", "stale"].includes(item.state)).length;
  return <>
    <button type="button" onClick={event => { setLauncher(event.currentTarget); setSelection(undefined); refresh(); }}>
      Notifications{actionable > 0 && <span aria-label={`${actionable} actionable groups`}> ({actionable})</span>}
    </button>
    {launcher && <PlanDialog title="Notifications" launcher={launcher} cancel={() => setLauncher(undefined)}>
      <h3>Google Calendar</h3>
      {status.paused && <p>Google Calendar sync is paused.</p>}
      {error && <p role="alert">{error} <button type="button" onClick={refresh}>Retry</button></p>}
      {!data && !error && <p role="status">Loading Google Calendar notices…</p>}
      {selected ? <>
        <p>{selected.summary}</p><ActionDetails key={selected.id} item={selected} />
        <button type="button" onClick={() => setSelection(undefined)}>Back to notices</button>
      </> : <>
        {data && !active.length && <p>No active Google Calendar notices.</p>}
        <ul>{(showHistory ? items : active).map(item => <li key={item.id}>
          <button type="button" onClick={() => setSelection(item.id)}>{item.summary}{item.item_count > 1 ? ` (${item.item_count} items)` : ""}{item.dismissed && " · Dismissed"}</button>
        </li>)}</ul>
        <label><input type="checkbox" checked={showHistory} onChange={event => setShowHistory(event.currentTarget.checked)} /> Include dismissed notices and recent resolutions</label>
      </>}
      <button type="button" onClick={() => setLauncher(undefined)}>Close Notifications</button>
    </PlanDialog>}
  </>;
}
