import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useTimerWorkspace, type TimerController, type TimerState } from "./timer-workspace";

export type CurrentNoteView = {
  render(state: TimerState): void;
  hasDraft(id?: string): boolean;
  draftVersion(id: string): number;
};
declare function createCurrentNoteView(root: HTMLElement, control: TimerController): CurrentNoteView;

export function TimerEntryNote({ details, view, blocked }: {
  details: RefObject<HTMLDetailsElement | null>;
  view: RefObject<CurrentNoteView | null>;
  blocked: boolean;
}) {
  const { state, control } = useTimerWorkspace();
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!view.current && root.current) view.current = createCurrentNoteView(root.current, control);
    view.current?.render(state);
  }, [control, state, view]);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (view.current?.hasDraft()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [view]);
  return <details ref={details} className="timer-entry-note" hidden={!state.selectedTimerId}>
    <summary>Entry note</summary>
    <div ref={root} inert={blocked} />
  </details>;
}
