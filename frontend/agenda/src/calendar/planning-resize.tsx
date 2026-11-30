import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { planningMaxWidth, planningMinWidth, planningWidth, planningWidthKey } from "./planning-width";

export function usePlanningResize() {
  const workspace = useRef<HTMLDivElement>(null);
  const [wanted, setWanted] = useState(() => {
    try { return planningWidth(Number(localStorage.getItem(planningWidthKey) ?? NaN)); }
    catch { return planningWidth(NaN); }
  });
  const [max, setMax] = useState(() => planningMaxWidth(window.innerWidth));
  const width = planningWidth(wanted, max);
  const drag = useRef<{ pointer: number; from: number; width: number; wanted: number } | null>(null);
  useLayoutEffect(() => {
    const node = workspace.current;
    if (!node) return;
    const measure = () => setMax(planningMaxWidth(node.clientWidth));
    const watch = new ResizeObserver(measure);
    measure();
    watch.observe(node);
    return () => watch.disconnect();
  }, []);

  function store(value: number) {
    setWanted(value);
    try { localStorage.setItem(planningWidthKey, String(value)); } catch { /* Apply in memory if storage is blocked. */ }
  }

  function pointerWidth(x: number, start: { from: number; width: number }) {
    return planningWidth(start.width + x - start.from, max);
  }

  function finish(event: PointerEvent<HTMLDivElement>, save: boolean) {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    drag.current = null;
    if (save) store(pointerWidth(event.clientX, start));
    else setWanted(start.wanted);
  }

  const separator = <div className="calendar-planning-resize" role="separator" tabIndex={0}
    aria-orientation="vertical" aria-label="Resize planning tasks" aria-controls="calendar-planning"
    aria-valuemin={planningMinWidth} aria-valuemax={max} aria-valuenow={width} aria-valuetext={`${width} pixels`}
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, from: event.clientX, width, wanted };
    }} onPointerMove={event => {
      const start = drag.current;
      if (start?.pointer === event.pointerId) setWanted(pointerWidth(event.clientX, start));
    }} onPointerUp={event => finish(event, true)} onPointerCancel={event => finish(event, false)}
    onLostPointerCapture={event => finish(event, false)}
    onKeyDown={event => {
      const step = event.shiftKey ? 48 : 16;
      const value = event.key === "ArrowLeft" ? width - step : event.key === "ArrowRight" ? width + step
        : event.key === "Home" ? planningMinWidth : event.key === "End" ? max : undefined;
      if (value === undefined) return;
      event.preventDefault();
      store(planningWidth(value, max));
    }} />;
  return { workspace, width, separator };
}
