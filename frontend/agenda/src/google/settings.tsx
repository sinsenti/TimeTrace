import { useEffect, useState } from "react";
import { google, googleId, goToConsent, roleLabel, type PublishedFields, type Role, type Source, type Status } from "./api";
import { useDestinations, useGoogle, useGoogleCommand } from "./state";
import { PublishedEvent } from "./details";

type RolePreview = { preview_token: string; destination: Source; disclosure: string; write_consent_required: boolean;
  plans: (PublishedFields & { id: string })[];
  series: { task_id: string; payload: Omit<PublishedFields, "title"> & { summary: string; recurrence: string[] } }[];
  unsupported_series: { task_id: string; reason: string }[]; existing_links: unknown[] };

function DestinationForm({ role, status }: { role: Role; status: Status }) {
  const { data, error } = useDestinations();
  const command = useGoogleCommand();
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState<RolePreview>();
  const current = data?.destinations.find(item => item.role === role);
  const other = data?.destinations.find(item => item.role !== role);
  const candidates = status.calendars.filter(item => item.access_role === "owner" && !item.stale && item.id !== other?.destination.id);
  return <fieldset disabled={command.busy}>
    <legend>{roleLabel[role]}</legend>
    <p>{role === "plans" ? "Sync upcoming plans and supported recurring changes with this calendar. Elapsed plans never become recorded work."
      : "Publish only with explicit approval. New or changed Google work must be reviewed before it counts."}</p>
    {error && <p role="alert">{error}</p>}
    <p>{current ? `Destination: ${current.destination.name}` : status.roles[role] ? "Destination enabled" : "Off"}</p>
    {current?.last_success && <p>Last synced: {new Date(current.last_success).toLocaleString()}</p>}
    {current?.error_code && <p role="status">Destination sync needs attention. See Notifications for recovery.</p>}
    {current && <button type="button" onClick={() => command.run(async () => {
      if (window.confirm(`Turn off ${roleLabel[role]} sync? Both calendars keep their existing entries.`)) {
        await google(`/roles/${role}`, "DELETE"); setPreview(undefined);
      }
    })}>Turn off {roleLabel[role]}</button>}
    {!status.paused && <>
      <label>Owned calendar for {roleLabel[role]} <select value={source} onChange={event => { setSource(event.currentTarget.value); setPreview(undefined); }}>
        <option value="">Choose calendar</option>{candidates.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
      </select></label>
      <button type="button" disabled={!source || !data || !candidates.some(item => item.id === source)} onClick={() => command.run(async () => {
        setPreview(undefined); setPreview(await google<RolePreview>(`/roles/${role}/preview`, "POST", { source_id: source }));
      }, false)}>Preview {roleLabel[role]} setup</button>
      {preview && <form onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        command.run(async () => {
          if (preview.write_consent_required) {
            goToConsent(await google(`/roles/${role}/consent`, "POST", { source_id: source }));
            return;
          }
          await google(`/roles/${role}`, "PUT", { preview_token: preview.preview_token, consent: true,
            publish_plan_ids: fields.getAll("plan"), publish_series_ids: fields.getAll("series") });
          setPreview(undefined);
        });
      }}>
        <h4>Review {preview.destination.name}</h4><p>{preview.disclosure}</p>
        {current && <p>This replaces the active destination. Existing entries are not moved or deleted.</p>}
        {preview.write_consent_required ? <>
          <p>After granting access, return here and preview the destination again. Granting access alone does not enable writes.</p>
          <button type="submit">Grant write access in Google</button>
        </> : <>
          {role === "plans" && <p>Existing plans and series are not uploaded unless you select them below. New eligible plans can sync after setup.</p>}
          {preview.plans.map(plan => <div key={plan.id}><label><input name="plan" type="checkbox" value={plan.id} /> Publish {plan.title}</label><PublishedEvent fields={plan} /></div>)}
          {preview.series.map(({ task_id, payload }) => <div key={task_id}><label><input name="series" type="checkbox" value={task_id} /> Publish series: {payload.summary}</label>
            <PublishedEvent fields={{ ...payload, title: payload.summary }} /><p>{payload.recurrence.join(", ")}</p></div>)}
          {preview.unsupported_series.length > 0 && <p>{preview.unsupported_series.length} existing series cannot be published.</p>}
          <label><input type="checkbox" required /> I approve syncing with this destination and uploading the entries selected above.</label>
          <button type="submit">Enable {roleLabel[role]} sync</button>
        </>}
        <button type="button" onClick={() => setPreview(undefined)}>Discard preview</button>
      </form>}
    </>}
    {command.error && <p role="alert">{command.error}</p>}
  </fieldset>;
}

function Connected({ status }: { status: Status }) {
  const { failed } = useGoogle();
  const command = useGoogleCommand();
  const [message, setMessage] = useState("");
  function perform(task: () => Promise<unknown>, success: string) {
    command.run(async () => { setMessage(""); await task(); setMessage(success); });
  }
  const selectionKey = status.calendars.map(item => [item.id, item.selected]).join(";");
  return <>
    <p>Connected as <strong>{status.account?.email}</strong>{status.paused ? " · Paused" : ""}</p>
    <div className="google-controls">
      <button type="button" disabled={command.busy || status.paused} onClick={() => perform(() => google("/sync", "POST"), "Sync finished. Check each calendar below for freshness and errors.")}>Sync now</button>
      <button type="button" disabled={command.busy} onClick={() => perform(() => google(status.paused ? "/resume" : "/pause", "POST"), status.paused ? "Sync resumed." : "Sync paused. Cached events are still visible.")}>{status.paused ? "Resume sync" : "Pause sync"}</button>
      <button type="button" disabled={command.busy} onClick={() => {
        if (window.confirm("Disconnect Google Calendar? Existing entries on both sides are kept. Pending writes will not be replayed automatically.")) perform(() => google("/disconnect", "POST"), "Disconnected.");
      }}>Disconnect</button>
    </div>
    <form key={selectionKey} onSubmit={event => {
      event.preventDefault(); const ids = new FormData(event.currentTarget).getAll("source");
      perform(() => google("/selection", "PUT", { source_ids: ids }), "Calendar selection saved. Use Sync now to fetch new selections immediately.");
    }}>
      <fieldset disabled={command.busy}>
        <legend>Read-only calendars</legend>
        <p>Selected calendars show informational events. They do not add recorded time or block availability.</p>
        <button type="button" disabled={status.paused} onClick={() => perform(() => google("/calendars"), "Calendar list refreshed.")}>Refresh calendar list</button>
        {status.calendars.length === 0 && <p>No calendars listed yet.</p>}
        <ul>{status.calendars.map(source => <li key={source.id}>
          <label><input name="source" type="checkbox" value={source.id} defaultChecked={source.selected} /> {source.name}</label>
          {source.stale && <span> · Stale</span>}
          <span> · Last synced: {source.last_success ? new Date(source.last_success).toLocaleString() : "Never"}</span>
          {source.error_code && <> <span>· {source.recovery === "reconnect" ? "Restore Google access or disconnect and connect again." : "Sync failed."}</span>
            {source.recovery === "retry" && source.selected && <button type="button" disabled={status.paused} onClick={() => perform(() => google(`/sources/${googleId(source.id)}/retry`, "POST"), "Retry requested. Check freshness above.")}>Retry {source.name}</button>}</>}
        </li>)}</ul>
        {status.calendars.length > 0 && <button type="submit">Save calendar selection</button>}
      </fieldset>
    </form>
    <form key={`${status.window.days_back}:${status.window.days_ahead}`} onSubmit={event => {
      event.preventDefault(); const fields = new FormData(event.currentTarget);
      perform(() => google("/window", "PUT", { days_back: Number(fields.get("back")), days_ahead: Number(fields.get("ahead")) }), "Import window saved.");
    }}>
      <fieldset disabled={command.busy}>
        <legend>Import window</legend>
        <label>Days back <input type="number" name="back" min={0} max={399} required defaultValue={status.window.days_back} /></label>
        <label>Days ahead <input type="number" name="ahead" min={1} max={400} required defaultValue={status.window.days_ahead} /></label>
        <button type="submit">Save import window</button>
      </fieldset>
    </form>
    {message && <p role="status">{message}</p>}
    {(failed || command.error) && <p role="alert">{command.error || "Could not refresh sync status."}</p>}
    <h3>Optional two-way sync</h3>
    <p>Only these explicitly chosen owned calendars can receive TimeTrace writes. Use a different calendar for each role.</p>
    <DestinationForm role="plans" status={status} />
    <DestinationForm role="recorded_work" status={status} />
    {status.roles.recorded_work && <form onSubmit={event => {
      event.preventDefault(); const start = new FormData(event.currentTarget).get("start");
      if (!window.confirm("Scan for earlier Google work? It will not count unless approved in Notifications.")) return;
      perform(() => google("/work-review/start", "PUT", { start_time: new Date(String(start)).toISOString() }), "Earlier review start saved. Review proposals in Notifications after syncing.");
    }}><fieldset disabled={command.busy || status.paused}><legend>Review earlier Google work</legend>
      <label>Review from <input name="start" type="datetime-local" required /></label><button type="submit">Set earlier review start</button>
    </fieldset></form>}
  </>;
}

export function GoogleSettings() {
  const { status, failed, refresh } = useGoogle();
  const command = useGoogleCommand();
  const [callback, setCallback] = useState(() => new URLSearchParams(location.search).get("google"));
  useEffect(() => {
    if (!callback) return;
    const url = new URL(location.href);
    url.searchParams.delete("google");
    history.replaceState(null, "", url);
    if (status && !status.connected && callback === "complete") setCallback(null);
  }, [callback, status?.connected]);
  return <section id="google-calendar" className="preferences-browser google-settings" aria-labelledby="google-settings-heading">
    <h2 id="google-settings-heading">Google Calendar</h2>
    {callback === "failed" && <p role="alert">Google consent did not complete. Start again from this page.</p>}
    {callback === "complete" && <p role="status">Google consent completed. Refresh the calendar list or preview your destination again.</p>}
    {!status ? failed ? <><p role="alert">Could not load Google Calendar settings.</p><button onClick={refresh}>Retry</button></> : <p role="status">Loading Google Calendar settings…</p>
      : status.connected ? <Connected key={status.account?.id} status={status} /> : <>
        <p>Off by default. Connect to view selected Google calendars in Calendar and Agenda. Connecting does not enable writes.</p>
        <button type="button" disabled={command.busy} onClick={() => command.run(async () => goToConsent(await google("/connection", "POST")), false)}>Connect Google Calendar</button>
        {command.error && <p role="alert">{command.error}</p>}
      </>}
  </section>;
}
