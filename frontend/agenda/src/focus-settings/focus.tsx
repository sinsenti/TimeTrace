import { hostedWorkspace } from "../hosted-workspace";
import { useEffect, useRef, useState } from "react";
import { useRead } from "../use-read";
import { useTimerWorkspace, type ActiveTimer, type TimerController } from "../timer-workspace";
import { readCapability, readDefaults, type Defaults, type Routine } from "./transport";

export type Target = { scope: "defaults" } | { scope: "timer"; id: string | null };
type FocusTimer = ActiveTimer & { focus?: {
  settings: Routine; phase: string; remaining_seconds: number | null;
  period?: Pick<Routine, "work_minutes" | "break_minutes">;
} | null };
type FocusController = {
  hasDraft(): boolean;
  hasDefaultsDraft(): boolean;
  hasTimerDraft(id: string): boolean;
  timerDraftIds(): string[];
  defaultsDraft(): Defaults | undefined;
  draft(id: string): Routine | undefined;
  editDefaults(values: Partial<Defaults>, baseline: Defaults): void;
  edit(id: string, values: Partial<Routine>): void;
  resetDefaults(): void;
  reset(id: string): void;
  saveDefaults(baseline: Defaults, saved: (result: Defaults) => void): Promise<boolean>;
  saveTimer(): Promise<boolean> | false;
  requestPermission(): Promise<void>;
  snapshot(): { deliveryMessage: string };
};
declare const api: unknown;
declare function createFocusController(options: { control: TimerController; api: unknown }): FocusController;

export function timerLabel(timer: ActiveTimer) {
  return `${timer.task_title || (timer.task_id ? "Unavailable activity" : "Unassigned timer")} · ${timer.id.slice(-8)}`;
}

function LiveFocusPeriod({ timer, fresh }: { timer: FocusTimer; fresh: boolean }) {
  const focus = timer.focus;
  if (!focus) return null;
  const phase = focus.phase;
  const status = phase === "work" ? timer.state === "frozen" ? "Idle review needed" :
    timer.state === "running" ? "Focusing" : "Focus paused" : phase === "break" ? "On break" :
    phase === "work_due" ? "Focus period complete" : phase === "break_due" ? "Break complete" : "Focus off";
  const remaining = fresh && (phase === "work" || phase === "break") ? focus.remaining_seconds : null;
  // The current period has its own snapshot: edits to the saved routine are for later periods.
  const periodMinutes = phase === "work" ? focus.period?.work_minutes : focus.period?.break_minutes;
  const seconds = typeof periodMinutes === "number" && Number.isFinite(periodMinutes) && periodMinutes > 0 ? periodMinutes * 60 : null;
  return <article className="focus-settings-card focus-live-widget" aria-label="Current focus period">
    <header><h3>Current period</h3><span className="focus-routine-state">{status}</span></header>
    <p>{timer.task_title || (timer.task_id ? "Unavailable activity" : "Unassigned timer")}</p>
    {remaining != null && <>
      <p className="focus-widget-value"><strong>{Math.ceil(remaining / 60)} min</strong> <span>left</span></p>
      {seconds != null && remaining <= seconds && <progress max={seconds} value={seconds - remaining} aria-label="Current period progress" />}
      <small>As of the last timer check</small>
    </>}
    {!fresh && <small>Last known state. Current timing unavailable.</small>}
  </article>;
}

export function FocusSettings({ target, changeTarget }: { target: Target; changeTarget(target: Target): void }) {
  const { state, control, quick } = useTimerWorkspace();
  // Own settings drafts only. AgendaFocus owns notices and delivery below the shared workspace.
  const [focus] = useState(() => createFocusController({ control, api }));
  const [defaults, setDefaults] = useState<Defaults>();
  const [defaultsStatus, setDefaultsStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [, redraw] = useState(0);
  const generation = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusNewView = useRef(false);
  const selection = useRef(target);
  const known = useRef(new Map<string, string>());
  const capability = useRead(readCapability, "notification capability");
  const global = target.scope === "defaults";
  const id = target.scope === "timer" ? target.id : null;
  const timer = state.timers.find(t => t.id === id) as FocusTimer | undefined;
  const saved = global ? defaults : timer?.focus?.settings;
  const values = (global ? focus.defaultsDraft() : id ? focus.draft(id) : undefined) ?? saved;
  const dirty = global ? focus.hasDefaultsDraft() : Boolean(id && focus.hasTimerDraft(id));
  const blocked = !state.fresh || state.pending || Boolean(state.receipt) || quick.pending;
  const retainedSound = hostedWorkspace && global && Boolean(defaults?.sound_enabled);
  const canEdit = !retainedSound && !blocked && Boolean(saved) && (!global || defaultsStatus === "ready");

  function adopt(next: Defaults) {
    setDefaults(previous => !previous || next.revision >= previous.revision ? next : previous);
  }
  async function refreshDefaults(): Promise<Defaults | null> {
    const own = ++generation.current;
    setDefaultsStatus("loading");
    try {
      const next = await readDefaults();
      if (generation.current !== own) return null;
      adopt(next);
      setDefaultsStatus("ready");
      return next;
    } catch {
      if (generation.current === own) setDefaultsStatus("failed");
      return null;
    }
  }
  useEffect(() => {
    void refreshDefaults();
    const refresh = () => void refreshDefaults();
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ focus_defaults?: unknown }>).detail?.focus_defaults) refresh();
    };
    const guard = (event: BeforeUnloadEvent) => {
      if (focus.hasDraft()) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("timetrace:timer-mutated", changed);
    window.addEventListener("beforeunload", guard);
    return () => {
      ++generation.current;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("timetrace:timer-mutated", changed);
      window.removeEventListener("beforeunload", guard);
    };
  }, [focus]);
  useEffect(() => {
    selection.current = target;
    state.timers.forEach(t => known.current.set(t.id, timerLabel(t)));
  }, [target, state.timers]);

  useEffect(() => {
    if (!focusNewView.current) return;
    focusNewView.current = false;
    if (open) form.current?.querySelector("input")?.focus();
    else if (editButton.current && !editButton.current.disabled) editButton.current.focus();
    else heading.current?.focus();
  }, [open]);

  function update(patch: Partial<Defaults>) {
    if (global && defaults) focus.editDefaults(patch, defaults);
    if (!global && timer?.focus) focus.edit(timer.id, patch);
    redraw(n => n + 1);
  }
  async function save() {
    const latest = control.snapshot();
    if (!canEdit || !latest.fresh || latest.pending || latest.receipt) return;
    // The form owns an exact ID. A poll/fallback selection must not redirect a save.
    if (!global && (!timer?.focus || !latest.timers.some(t => t.id === timer.id))) return;
    if (!dirty) return;
    if (!global && latest.selectedTimerId !== timer!.id && !control.select(timer!.id)) return;
    const ok = await (global && defaults ? focus.saveDefaults(defaults, adopt) : focus.saveTimer());
    if (ok) {
      setMessage(global ? "Future defaults saved. Existing timers are unchanged." :
        `Focus settings saved for ${timerLabel(timer!)}. Current period timing is unchanged.`);
      if (selection.current === target && !(global ? focus.hasDefaultsDraft() : focus.hasTimerDraft(timer!.id))) {
        focusNewView.current = Boolean(form.current?.contains(document.activeElement));
        setOpen(false);
      }
    } else setMessage(control.snapshot().message || "Settings not confirmed. Check the retained operation and keep your draft.");
    redraw(n => n + 1);
  }
  async function reset() {
    if (global) {
      const submitted = focus.defaultsDraft();
      if (!await refreshDefaults() || selection.current !== target || focus.defaultsDraft() !== submitted) return;
      focus.resetDefaults();
    } else {
      if (!id) return;
      const submitted = focus.draft(id);
      if (!await control.refresh() || selection.current !== target || (focus.hasTimerDraft(id) && focus.draft(id) !== submitted)) return;
      focus.reset(id);
    }
    setMessage("Draft reset to saved settings.");
    redraw(n => n + 1);
  }
  const retained = focus.timerDraftIds().filter(savedId => savedId !== id);
  const retainedDefaults = !global && focus.hasDefaultsDraft();

  return <section className="focus-routine" aria-labelledby="focus-routine-title">
    <h2 id="focus-routine-title" tabIndex={-1} ref={heading}>Focus &amp; breaks</h2>
    {hostedWorkspace && <p>Hosted Focus checks this open, visible page only. In-app notices never pause recording automatically.
      No sound, browser/OS delivery or closed-page guarantees. Retained automatic-break routines are preserved but do not auto-pause here.</p>}
    <label className="focus-scope">Apply to<select value={target.scope} onChange={event => {
      setMessage("");
      changeTarget(event.target.value === "defaults" ? { scope: "defaults" } : { scope: "timer", id: control.snapshot().selectedTimerId });
    }}><option value="defaults">Future timers</option><option value="timer">Selected timer</option></select></label>
    {!global && <label className="focus-scope">Timer<select value={timer?.id ?? ""} onChange={event => {
      if (!event.target.value || !control.select(event.target.value)) return;
      setMessage("");
      changeTarget({ scope: "timer", id: event.target.value });
    }}><option value="">Choose an unfinished timer…</option>{state.timers.map(t => <option key={t.id} value={t.id}>{timerLabel(t)}</option>)}</select></label>}
    {!global && !timer && <p role="status">{!state.fresh ? "Checking for the requested timer…" : id ?
      `Timer ${id.slice(-8)} is no longer available. No other timer was selected for these settings.` : "Choose an unfinished timer to edit its routine."}</p>}
    {global && defaultsStatus !== "ready" && <p role="status">{defaultsStatus === "loading" ? "Reading future defaults…" :
      <>Future defaults unavailable. <button type="button" onClick={() => void refreshDefaults()}>Retry defaults read</button></>}</p>}
    {!global && timer && <LiveFocusPeriod timer={timer} fresh={state.fresh} />}
    <article className="focus-settings-card focus-routine-card" aria-labelledby="focus-routine-card-title" aria-describedby="focus-routine-state">
      <header>
        <h3 id="focus-routine-card-title"><span className="focus-desktop-summary">Focus routine</span><span className="focus-mobile-summary">Saved routine</span></h3>
        <span id="focus-routine-state" className="focus-routine-state" data-enabled={saved?.enabled}>{saved ? saved.enabled ? "On" : "Off" : "Unavailable"}</span>
      </header>
      {saved && <><small className="focus-mobile-summary">{global ? "Applies to future timers" : "This timer only"}</small><div className="focus-periods">
        <div><strong>{saved.work_minutes} min</strong><small>Work</small></div>
        <div><strong>{saved.break_minutes} min</strong><small>Break</small></div>
      </div>
      <p>{saved.behavior === "automatic_break" ? hostedWorkspace ? "Retained automatic-break routine: unavailable on hosted; recording continues." : "When time is up: pause this timer for a break." : "When time is up: notify me and keep recording."}</p></>}
      {timer?.focus && <p className="focus-desktop-summary">Current period: {timer.focus.phase.replaceAll("_", " ")}{state.fresh && timer.focus.remaining_seconds != null &&
        ` · ${Math.ceil(timer.focus.remaining_seconds / 60)} min remaining as of last read`}</p>}
      {retainedSound && <p>Retained sound-enabled defaults are read-only on hosted. Their saved settings have not been changed.</p>}
      {dirty && <p>Unsaved changes kept.</p>}
      <p role="status">{state.pending ? "Timer operation pending…" : message}</p>
      {!open && <button type="button" ref={editButton} disabled={!canEdit} onClick={() => { focusNewView.current = true; setOpen(true); }}>Edit routine</button>}
    </article>
    {open && values && <form className="focus-settings-editor" ref={form} onSubmit={event => { event.preventDefault(); void save(); }}>
      <h3>Edit focus routine</h3>
      <label><input type="checkbox" checked={values.enabled} onChange={event => update({ enabled: event.target.checked })} /> Enable focus routine</label>
      <div className="focus-settings-fields">
        <label>Work period (minutes)<input type="number" min={1} max={1440} step={1} required value={values.work_minutes || ""}
          onChange={event => update({ work_minutes: Number(event.target.value) })} /></label>
        <label>Break (minutes)<input type="number" min={1} max={1440} step={1} required value={values.break_minutes || ""}
          onChange={event => update({ break_minutes: Number(event.target.value) })} /></label>
      </div>
      <label>When time is up<select value={values.behavior} onChange={event => update({ behavior: event.target.value as Routine["behavior"] })}>
        <option value="notify_only">Notify me; keep recording</option>
        {hostedWorkspace && values.behavior === "automatic_break" && <option value="automatic_break" disabled>Retained automatic break (unavailable on hosted)</option>}{!hostedWorkspace && <option value="automatic_break">Pause this timer for a break</option>}
      </select></label>
      {!hostedWorkspace && <label><input type="checkbox" disabled={!global} checked={(global ? focus.defaultsDraft()?.sound_enabled : undefined) ?? defaults?.sound_enabled ?? false}
        onChange={event => update({ sound_enabled: event.target.checked })} /> Play a sound (global preference)</label>}
      <p>Settings affect subsequent periods. Breaks never resume work automatically. Disabling focus does not resume the timer.</p>
      <div className="focus-settings-actions"><button type="submit" disabled={!canEdit || !dirty || (hostedWorkspace && (values.behavior !== "notify_only" || Boolean((values as Defaults).sound_enabled)))}>Save routine</button>
        <button type="button" disabled={blocked} onClick={() => void reset()}>Reset to saved</button>
        <button type="button" onClick={() => { focusNewView.current = true; setOpen(false); }}>Close editor</button></div>
    </form>}
    {(retained.length > 0 || retainedDefaults) && <section aria-label="Other unsaved settings"><h3>Other unsaved settings</h3><ul>
      {retainedDefaults && <li>Future defaults · unsaved <button type="button" onClick={() => { changeTarget({ scope: "defaults" }); setOpen(true); }}>Edit future draft</button></li>}
      {retained.map(savedId => <li key={savedId}>{known.current.get(savedId) ?? `Timer ${savedId.slice(-8)}`} · unsaved {state.timers.some(t => t.id === savedId) ?
        <button type="button" onClick={() => { control.select(savedId); changeTarget({ scope: "timer", id: savedId }); setOpen(true); }}>Edit timer draft</button> :
        <button type="button" disabled={blocked} onClick={() => { focus.reset(savedId); redraw(n => n + 1); }}>Discard unavailable timer draft</button>}</li>)}
    </ul></section>}
    {!global && timer && !timer.focus && <button type="button" disabled={blocked} onClick={() => void control.initializeFocus()}>Initialize retained focus state</button>}
    <details className="focus-settings-disclosure"><summary>Notifications and details</summary><p>Future defaults do not change existing timer overrides. The fixed two-hour warning includes pauses and never stops recording.</p>
      <p>{capability.read.status === "ready" ? capability.read.data.reason : capability.read.status === "loading" ? "Reading notification capability…" : "Notification capability unavailable."}</p>
      {capability.read.status === "failed" && <button type="button" onClick={capability.retry}>Retry capability read</button>}{" "}
      {!hostedWorkspace && <button type="button" onClick={async () => {
        await focus.requestPermission();
        setMessage(focus.snapshot().deliveryMessage || "Browser permission requested. Closed-page delivery still depends on the daemon desktop adapter.");
      }}>Allow browser notifications (open page only)</button>}
    </details>
  </section>;
}
