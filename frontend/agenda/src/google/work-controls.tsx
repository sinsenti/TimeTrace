import { useState } from "react";
import { PlanDialog } from "../plan-shared";
import { planEndpoint, planInputTime } from "../plan-times";
import type { WorkRow } from "../work-api";
import { google, googleId, type PublishedFields, type Source } from "./api";
import { PublishedEvent } from "./details";
import { LinkedWorkReview, type LinkedAction } from "./notifications";
import { useGoogle, useGoogleCommand, usePublications } from "./state";

export function useWorkLink(workId: string) {
  const { data } = usePublications();
  return data?.publications.find(item => item.work_id === workId);
}

function PublishSavedWork({ id, title, done }: { id: string; title: string; done: () => void }) {
  const command = useGoogleCommand();
  const [preview, setPreview] = useState<PublishedFields & { preview_token: string; destination: Source }>();
  const path = `/recorded-work/${googleId(id)}`;
  return <>
    <p>Only the displayed title, times and entry note go to Google. Publishing does not record another interval.</p>
    <button type="button" disabled={command.busy} onClick={() => command.run(async () => {
      setPreview(undefined); setPreview(await google(`${path}/preview`, "POST", { title }));
    }, false)}>Preview Google upload</button>
    {preview && <>
      <p>Destination: {preview.destination.name}</p><PublishedEvent fields={preview} />
      <button type="button" disabled={command.busy} onClick={() => command.run(async () => {
        setPreview(undefined);
        await google(`${path}/publish`, "POST", { preview_token: preview.preview_token, consent: true }); done();
      })}>Queue Google upload</button>
    </>}
    {command.error && <p role="alert">{command.error}</p>}
  </>;
}

function EditLinkedWork({ row, id, done, disabled }: { row: WorkRow; id: string; done: () => void; disabled: boolean }) {
  const [changes, setChanges] = useState<object>();
  const [error, setError] = useState("");
  if (!row.end_time) return <p>Recorded work needs an end time before editing its Google copy.</p>;
  const end = row.end_time;
  return <>
    <form onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      try {
        const title = String(fields.get("title")).trim();
        const start_time = planEndpoint(String(fields.get("start")), row.start_time);
        const end_time = planEndpoint(String(fields.get("end")), end);
        const notes = String(fields.get("notes"));
        setError("");
        setChanges({ ...(title ? { title } : {}), ...(notes !== (row.notes ?? "") ? { notes } : {}),
          ...(start_time !== row.start_time ? { start_time } : {}), ...(end_time !== end ? { end_time } : {}) });
      } catch (failure) { setError((failure as Error).message); }
    }}>
      <fieldset disabled={!!changes || disabled}>
        <legend>Proposed changes</legend>
        <label>Published title <input name="title" maxLength={1000} placeholder="Leave unchanged" /></label>
        <label>Recorded start <input name="start" type="datetime-local" step="1" required defaultValue={planInputTime(row.start_time)} /></label>
        <label>Recorded end <input name="end" type="datetime-local" step="1" required defaultValue={planInputTime(end)} /></label>
        <label>Entry note <textarea name="notes" defaultValue={row.notes ?? ""} /></label>
        <button type="submit">Review these changes</button>
      </fieldset>
    </form>
    {error && <p role="alert">{error}</p>}
    {changes && <><LinkedWorkReview id={id} action="edit" changes={changes} done={done} disabled={disabled} />
      <button type="button" onClick={() => setChanges(undefined)}>Change draft</button></>}
  </>;
}

export function GoogleWorkControls({ row, title, changed }: { row: WorkRow; title: string; changed: (message: string, id: string | null) => void }) {
  const { status } = useGoogle();
  const link = useWorkLink(row.id);
  const [intent, setIntent] = useState<{ mode: "publish" | LinkedAction; launcher: HTMLButtonElement }>();
  if (!status?.connected || (!status.roles.recorded_work && !link)) return null;
  const blocked = status.paused || Boolean(link && !link.destination_enabled);
  const allowed = link && (["saved", "review", "removed"].includes(link.state) || link.error_code === "google_event_changed");
  const open = (mode: NonNullable<typeof intent>["mode"], label: string) => <button type="button" disabled={blocked}
    onClick={event => setIntent({ mode, launcher: event.currentTarget })}>{label}</button>;
  const done = () => {
    const removed = intent?.mode === "delete_work";
    setIntent(undefined);
    changed(removed ? "Recorded work deleted. Any removal from Google is tracked in Notifications." : "Decision saved. See Notifications for pending sync.", removed ? null : row.id);
  };
  return <section className="google-review" aria-label="Recorded Work sync">
    {link && <p>Google Recorded Work · {link.calendar_name} · {link.state.replaceAll("_", " ")}</p>}
    {status.paused && <p>Resume Google Calendar to preview publication changes.</p>}
    {!link && status.roles.recorded_work && open("publish", "Publish saved work to Google")}
    {allowed && <div className="google-controls">
      {open("edit", "Edit Google-linked work")}
      {open("remove_google", "Remove Google copy only")}
      {open("delete_work", "Delete linked recorded work…")}
    </div>}
    {intent && <PlanDialog title="Review Recorded Work sync" launcher={intent.launcher} cancel={() => setIntent(undefined)}>
      {intent.mode === "publish" ? (!blocked && <PublishSavedWork id={row.id} title={title} done={done} />)
        : link && (intent.mode === "edit" ? <EditLinkedWork id={link.id} row={row} done={done} disabled={blocked} />
          : <LinkedWorkReview id={link.id} action={intent.mode} origin={intent.mode === "delete_work" ? "native_delete" : undefined} done={done} disabled={blocked} />)}
      <button type="button" onClick={() => setIntent(undefined)}>Close</button>
    </PlanDialog>}
  </section>;
}
