import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { CurrentNoteView } from "./timer-entry-note";
import type { components } from "./api.generated";
import { timerTransport } from "./timer-transport";

type Schema = components["schemas"];
type ReadTimer = Schema["ActiveTimerRead"];
type Measurements = Pick<ReadTimer, "elapsed_seconds" | "remaining_seconds">;
type TimerDetails = Pick<ReadTimer, "id" | "revision" | "idle_gaps" | "scheduled_session_id" | "task_id" | "task_title" | "stop_review" | "pause_when_idle"> & {
  notes?: string | null;
  running_start?: string | null;
  running_segment_id?: string | null;
  manual_pause_note_segment_id?: string | null;
  segments?: TimerSegment[];
};
export type TimerSegment = {
  id: string; start_time?: string; end_time?: string; recorded_work_id?: string | null;
  task_id?: string | null; scheduled_session_id?: string | null; notes?: string | null;
};
type ReceiptTimer = TimerDetails & { state: ReadTimer["state"] | "stopped"; discarded?: boolean };
// The controller may adopt a receipt before the authoritative display GET.
export type ActiveTimer = TimerDetails & Partial<Measurements> & { state: ReadTimer["state"] };
export type TimerResult = {
  operation_id: string;
  timer?: ReceiptTimer | null;
  selected_existing?: boolean;
  plan_revision?: number;
  captured_plan_id?: string;
  requested_scheduled_session_id?: string;
  correction?: unknown;
  recorded_work_ids?: string[];
};
type Receipt = {
  outcome: "acknowledged" | "uncertain" | "legacy" | "storage";
  url?: string;
  payload?: { operation_id: string };
};
export type TimerState = {
  timers: ActiveTimer[];
  revision: number | null;
  observed_at: string | null;
  pending: boolean;
  fresh: boolean;
  receipt: Receipt | null;
  message: string;
  lastResult: TimerResult | null;
  selectedTimerId: string | null;
  selectionGeneration: number;
  planContext: { status: "none" } | ({ timer_id: string; scheduled_session_id: string } & (
    { status: "stale" | "loading" | "unavailable" } |
    { status: "ready"; plan: Schema["ScheduledSessionRead"] }
  ));
};
export type Correction = Schema["CorrectionCommitRequest"]["preview"];
export type IdleDecision = {
  timer_id: string; gap_id: string; expected_revision: number; decision: "claim" | "discard";
};
export type LegacyTimerHoldReview = {
  operation: string;
  start: string | null;
  end: string | null;
  release(): boolean;
};
export type TimerController = {
  snapshot(): TimerState;
  refresh(): Promise<Schema["ActiveTimerListRead"] | null>;
  recover(): Promise<void>;
  inspectLegacyHold(): LegacyTimerHoldReview | null;
  retry(): Promise<boolean | Schema["ActiveTimerListRead"] | null> | undefined;
  select(id: string): boolean;
  discardSelected(target: { id: string; revision: number }): Promise<boolean>;
  start(payload: { task_id: string | null } & Partial<Pick<Schema["StartTimer"],
    "tags" | "notes" | "pause_when_idle" | "scheduled_session_id" | "expected_plan_revision" | "expected_projection_revision">>,
    onAcknowledged: ((result: TimerResult) => void) | null,
    options: { preservePage: boolean; selectionGeneration?: number }): Promise<boolean>;
  act(id: string, action: "pause" | "resume" | "stop", payload: { expected_revision: number },
    onAcknowledged?: (result: TimerResult) => void): Promise<boolean>;
  act(id: string, action: "idle_preference", payload: { expected_revision: number; pause_when_idle: boolean }): Promise<boolean>;
  act(id: string, action: "note", payload: { expected_revision: number; expected_note_segment_id: string | null; new_notes: string },
    onAcknowledged?: (result: TimerResult) => void): Promise<boolean>;
  review(decisions: IdleDecision[]): Promise<{ acknowledged: string[]; remaining: string[] }>;
  initializeCorrections(): Promise<boolean>;
  initializeFocus(): Promise<boolean>;
  previewCorrection(resource: `/recorded-work/${string}`, request: Schema["SavedPreviewRequest"]): Promise<Schema["SavedCorrectionEnvelope"]>;
  previewCorrection(resource: string, request: Schema["CorrectionPreviewRequest"]): Promise<Correction>;
  commitAssociation(resource: string, preview: Schema["WorkAssociationPreview"]): Promise<boolean>;
  commitCorrection(resource: string, preview: Correction): Promise<boolean>;
  previewStop(id: string, payload: Schema["StopPreviewRequest"]): Promise<unknown>;
  commitStop(id: string, payload: Omit<Schema["StopCommitRequest"], "operation_id">): Promise<boolean>;
};
type QuickState = { pending: boolean; message: string };
type Workspace = {
  state: TimerState;
  control: TimerController;
  quick: QuickState;
  noteView: RefObject<CurrentNoteView | null>;
  adjust(timer: ActiveTimer, seconds: 300 | -300): Promise<boolean>;
};

// These classic scripts are loaded by index.html, as in the current Agenda.
// They supply the controller and the signed quick-adjustment flow, not a copy.
type DiscardPrompt = { title: string; message: string; confirmLabel: string; cancelLabel: string; danger: boolean };

declare global {
  interface Window {
    appDialogs?: { confirm(options: DiscardPrompt): Promise<boolean> };
  }
  function createTimerController(options: {
    api: typeof timerTransport; storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
    preserveRecoverySelection: boolean; keepPlanContextDuringRefresh: boolean; onState(state: TimerState): void;
    confirmDiscard(options: DiscardPrompt): Promise<boolean>;
    noteDraftVersion(id: string): number;
  }): TimerController;
  function createQuickTimeAdjustments(options: {
    control: TimerController; storage: Pick<Storage, "getItem" | "setItem">;
    confirm(message: string): Promise<boolean>; onState(state: QuickState): void;
  }): { snapshot(): QuickState; reconcile(): boolean; adjust: Workspace["adjust"] };
  function confirmQuickTimeAdjustments(document: Document, message: string): Promise<boolean>;
}

const TimerWorkspace = createContext<Workspace | null>(null);

export function TimerWorkspaceProvider({ children }: { children: ReactNode }) {
  const [published, publish] = useState<TimerState>();
  const [quickPublished, publishQuick] = useState<QuickState>();
  const noteView = useRef<CurrentNoteView | null>(null);
  const [control] = useState(() => createTimerController({
    api: timerTransport,
    storage: {
      getItem: (key) => window.sessionStorage.getItem(key),
      setItem: (key, value) => window.sessionStorage.setItem(key, value),
      removeItem: (key) => window.sessionStorage.removeItem(key),
    },
    preserveRecoverySelection: true,
    keepPlanContextDuringRefresh: true,
    onState: publish,
    confirmDiscard: options => {
      if (!window.appDialogs?.confirm) throw new Error("Discard confirmation unavailable.");
      return window.appDialogs.confirm(options);
    },
    noteDraftVersion: id => noteView.current?.draftVersion(id) ?? 0,
  }));
  const [quick] = useState(() => createQuickTimeAdjustments({
    control,
    storage: {
      getItem: (key) => window.localStorage.getItem(key),
      setItem: (key, value) => window.localStorage.setItem(key, value),
    },
    confirm: (text) => confirmQuickTimeAdjustments(document, text),
    onState: publishQuick,
  }));
  useEffect(() => {
    const reconcile = () => quick.reconcile();
    const guardQuickAdjustment = (event: BeforeUnloadEvent) => {
      if (quick.snapshot().pending) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("timetrace:timer-mutated", reconcile);
    window.addEventListener("beforeunload", guardQuickAdjustment);
    void control.refresh();
    void control.recover();
    const poll = window.setInterval(() => {
      if (!control.snapshot().pending && !quick.snapshot().pending) void control.refresh();
    }, 3000);
    return () => {
      window.removeEventListener("timetrace:timer-mutated", reconcile);
      window.removeEventListener("beforeunload", guardQuickAdjustment);
      window.clearInterval(poll);
    };
  }, [control, quick]);
  return <TimerWorkspace.Provider value={{
    state: published ?? control.snapshot(), control, quick: quickPublished ?? quick.snapshot(), noteView, adjust: quick.adjust,
  }}>{children}</TimerWorkspace.Provider>;
}

export function useTimerWorkspace() {
  const workspace = useContext(TimerWorkspace);
  if (!workspace) throw new Error("Timer actions require the shared TimerWorkspaceProvider.");
  return workspace;
}
