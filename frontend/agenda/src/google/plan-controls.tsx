import { useState, type FormEvent } from "react";
import type { Plan } from "../plan-api";
import { PlanDialog } from "../plan-shared";
import { planEndpoint, planInputTime } from "../plan-times";
import { google, googleId, type Publication } from "./api";
import { CalendarMaterial, type Material } from "./notifications";
import { isProviderPlan, type ProviderPlan } from "./plan-types";
import { useGoogle, useGoogleCommand, usePublications } from "./state";

type Mode = "edit" | "capture" | "use-google" | "master-review";
type Review = { consent_token: string; disclosure: string; local?: Material; google?: Material; master?: Material; proposed?: Material;
  affected?: unknown[]; preserved?: unknown[]; linked_work?: unknown[]; unfinished_timers?: unknown[] };
type Row = Plan | ProviderPlan;
type Owner = { path: string; recurring: boolean; series?: Publication };

function PlanSyncDialog({ row, owner, mode, launcher, close, changed }: {
  row: Row; owner: Owner; mode: Mode; launcher: HTMLButtonElement; close: () => void; changed: (id?: string) => void;
}) {
  const command = useGoogleCommand();
  const { status } = useGoogle();
  const [scope, setScope] = useState<"only_this" | "following" | "all">(status?.paused && owner.series && mode === "edit" ? "following" : "only_this");
  const [masterTiming, setMasterTiming] = useState(false);
  const [propagation, setPropagation] = useState<"both" | "local_only">(status?.paused ? "local_only" : "both");
  const [pending, setPending] = useState<{ path: string; body: object; review: Review }>();
  const labels = { edit: "Edit Google-linked plan", capture: "Capture this Google occurrence", "use-google": "Use Google version", "master-review": "Review Google series changes" };
  function request(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (paused) return;
    const fields = new FormData(event.currentTarget);
    command.run(async () => {
      setPending(undefined);
      let path = `${owner.path}/${mode}`, body: object = {};
      let query = "";
      if (mode === "use-google") { body = { scope }; query = `?scope=${scope}`; }
      if (mode === "edit") {
        const start_time = fields.has("start") ? planEndpoint(String(fields.get("start")), row.start_time) : row.start_time;
        const end_time = fields.has("end") ? planEndpoint(String(fields.get("end")), row.end_time) : row.end_time;
        if (Date.parse(end_time) <= Date.parse(start_time)) throw new Error("Choose an end after the start.");
        const text = { title: String(fields.get("title")).trim() || null, notes: String(fields.get("notes")) || null };
        const changes = { ...text, start_time, end_time };
        if (owner.series && scope === "all" && propagation === "both") {
          path = `/series/${googleId(owner.series.id)}/edit`;
          body = { changes: masterTiming ? changes : text, scope, propagation };
        } else if (owner.recurring) {
          const revision = isProviderPlan(row) ? { expected_revision: 1 } : row.is_virtual ? { expected_projection_revision: row.projection_revision } : { expected_revision: row.revision };
          body = { edit: { ...changes, ...revision }, scope, propagation };
        } else if (!row.is_virtual) body = { ...changes, expected_revision: row.revision };
      }
      const input = mode === "use-google" || mode === "master-review" ? undefined : body;
      const review = await google<Review>(`${path}-preview${query}`, "POST", input);
      setPending({ path, review, body: mode === "edit" && !owner.recurring ? { edit: body } : body });
    }, false);
  }
  const paused = !status?.connected || (status.paused && !(mode === "edit" && owner.recurring && propagation === "local_only"));
  const wholeText = scope === "all" && propagation === "both";
  return <PlanDialog title={labels[mode]} launcher={launcher} cancel={() => { if (!command.busy) close(); }}>
    <form onSubmit={request} onChange={() => setPending(undefined)}>
      <fieldset disabled={command.busy || !status?.connected}>
        {owner.recurring && (mode === "edit" || mode === "use-google") && <label>Scope <select value={scope} onChange={event => {
          const value = event.currentTarget.value as typeof scope;
          setScope(value);
          if (mode === "edit") {
            if (value === "following") setPropagation("local_only");
            else if (owner.series) setPropagation("both");
          }
        }}><option value="only_this">Only this event</option><option value="following">This and following</option><option value="all">Whole series</option></select></label>}
        {mode === "edit" && <>
          {owner.recurring && <label>Apply to <select value={propagation} onChange={event => setPropagation(event.currentTarget.value as typeof propagation)}>
            {scope !== "following" && <option value="both">TimeTrace and Google</option>}
            {(!owner.series || scope === "following") && <option value="local_only">TimeTrace only</option>}
          </select></label>}
          {scope === "following" && <p>This and following stays in TimeTrace. TimeTrace does not split Google series.</p>}
          {wholeText && <p>Whole-series sync changes the published title and notes. Recurrence rule and timezone changes are not supported here.</p>}
          {wholeText && owner.series && <label><input type="checkbox" checked={masterTiming} onChange={event => setMasterTiming(event.currentTarget.checked)} /> Change the first occurrence of the published series (UTC master only)</label>}
          <label>Plan title <input name="title" defaultValue={row.title ?? ""} maxLength={1000} /></label>
          {(!wholeText || (owner.series && masterTiming)) && <>
            <label>Start <input name="start" type="datetime-local" step="1" required defaultValue={wholeText ? "" : planInputTime(row.start_time)} /></label>
            <label>End <input name="end" type="datetime-local" step="1" required defaultValue={wholeText ? "" : planInputTime(row.end_time)} /></label>
          </>}
          <label>Plan notes <textarea name="notes" defaultValue={row.notes ?? ""} /></label>
        </>}
        <button type="submit" disabled={paused}>Preview {mode === "edit" ? "changes" : labels[mode].toLowerCase()}</button>
      </fieldset>
    </form>
    {paused && <p>Resume Google Calendar before continuing.</p>}
    {pending && <section className="google-review">
      <p>{pending.review.disclosure}</p>
      {pending.review.local !== undefined && <CalendarMaterial label="TimeTrace" value={pending.review.local} />}
      {(pending.review.google !== undefined || pending.review.master) && <CalendarMaterial label="Google Calendar" value={pending.review.google ?? pending.review.master} />}
      {pending.review.proposed && <CalendarMaterial label="Proposed version" value={pending.review.proposed} />}
      {pending.review.affected && <p>{pending.review.affected.length} affected occurrences.</p>}
      {pending.review.preserved && <p>{pending.review.preserved.length} preserved items.</p>}
      {pending.review.linked_work && <p>{pending.review.linked_work.length} linked work entries.</p>}
      {pending.review.unfinished_timers && <p>{pending.review.unfinished_timers.length} unfinished timers.</p>}
      <button type="button" disabled={command.busy || paused} onClick={() => command.run(async () => {
        setPending(undefined);
        const result = await google<{ id?: string } | null>(pending.path, "POST", { ...pending.body, consent: true, consent_token: pending.review.consent_token });
        close(); changed(mode === "capture" ? result?.id : undefined);
      })}>Confirm: {labels[mode]}</button>
    </section>}
    {command.error && <p role="alert">{command.error} Request a fresh preview before confirming again.</p>}
    <button type="button" disabled={command.busy} onClick={close}>Close</button>
  </PlanDialog>;
}

export function useLinkedPlan(row: Row | undefined) {
  const { status } = useGoogle();
  const { data } = usePublications();
  const task = row && !isProviderPlan(row) && row.is_virtual ? row.series_task_id : null;
  const publication = row && data?.publications.find(item => item.plan_id === row.id && !["detached", "removed", "deleted"].includes(item.state));
  const series = data?.publications.find(item => item.series_task_id && item.series_task_id === task && item.state !== "detached");
  return { publication, series, checking: Boolean(status?.roles.plans && !data) };
}

export function GooglePlanControls({ row, disabled, changed }: { row: Row; disabled?: boolean; changed: (id?: string) => void }) {
  const { status } = useGoogle();
  const { publication, series } = useLinkedPlan(row);
  const [intent, setIntent] = useState<{ mode: Mode; launcher: HTMLButtonElement }>();
  const provider = isProviderPlan(row) ? row : undefined;
  const enabled = provider ? provider.destination_enabled && !provider.stale && !provider.read_only_reason : publication?.destination_enabled ?? series?.destination_enabled;
  if (!status?.connected || (!provider && !publication && !series)) return null;
  const source = provider && status.calendars.find(item => item.calendar_id === provider.calendar_id);
  const occurrenceId = provider?.capture_occurrence_id ?? publication?.occurrence_id;
  const recurring = Boolean(occurrenceId || series);
  const owner = { recurring, series, path: occurrenceId ? `/recurring-plans/${googleId(occurrenceId)}`
    : series ? `/native-occurrences/${googleId(row.id)}` : `/plans/${googleId(row.id)}` };
  const blocked = disabled || !enabled;
  const button = (mode: Mode, label: string) => <button type="button" disabled={blocked || (status.paused && !(mode === "edit" && recurring))} onClick={event => setIntent({ mode, launcher: event.currentTarget })}>{label}</button>;
  return <section className="google-review" aria-label="Google Plans sync">
    <p>Google Plans{source ? ` · ${source.name}` : publication ? ` · ${publication.calendar_name}` : series ? ` · ${series.calendar_name}` : ""}
      {status.paused ? " · Paused" : !enabled ? " · Read-only" : ""}</p>
    {provider?.read_only_reason && <p>This recurrence is not supported for sync edits.</p>}
    <div className="google-controls">
      {!provider && button("edit", "Preview Google-linked edit")}
      {provider && button("capture", "Capture occurrence in TimeTrace")}
      {recurring && button("use-google", "Review use of Google version")}
      {occurrenceId && button("master-review", "Review Google series changes")}
    </div>
    {intent && <PlanSyncDialog {...intent} {...{ row, owner, changed }} close={() => setIntent(undefined)} />}
  </section>;
}
