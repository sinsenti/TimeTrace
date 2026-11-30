import { useId, useRef, useState } from "react";
import { completeTaskTag } from "./tag-completion";

export function TaskTagInput({ label, value, change, tags, inTitle = false }: {
  label: string; value: string; change: (value: string) => void; tags: readonly string[]; inTitle?: boolean;
}) {
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const firstOption = useRef<HTMLButtonElement>(null);
  const hint = useId();
  const completion = focused ? completeTaskTag(value, caret, tags, inTitle) : undefined;
  const options = completion?.options ?? [];
  return <div onFocus={() => setFocused(true)} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
  }}>
    <label>{label}<input ref={input} value={value} required={inTitle} data-task-initial={inTitle ? "" : undefined}
      aria-describedby={options.length ? hint : undefined}
      onSelect={event => setCaret(event.currentTarget.selectionStart ?? 0)} onChange={event => {
        if (document.activeElement === event.currentTarget) setFocused(true);
        setCaret(event.currentTarget.selectionStart ?? 0);
        change(event.currentTarget.value);
      }} onKeyDown={event => {
        if (event.key === "ArrowDown" && firstOption.current) {
          event.preventDefault();
          firstOption.current.focus();
        }
      }} /></label>
    {completion && options.length > 0 && <div className="task-editor-tag-options">
      <span className="tasks-sr" id={hint}>Suggested tags available. Press Down Arrow or Tab to choose one.</span>
      <ul aria-label={`${label} tag suggestions`}>{options.map((tag, index) => <li key={tag}>
        <button ref={index === 0 ? firstOption : undefined} type="button" onMouseDown={event => event.preventDefault()} onClick={() => {
          const next = completion.apply(tag);
          change(next.value);
          setCaret(next.caret);
          requestAnimationFrame(() => {
            input.current?.focus({ preventScroll: true });
            input.current?.setSelectionRange(next.caret, next.caret);
          });
        }}>{tag}</button>
      </li>)}</ul>
    </div>}
  </div>;
}

export function TaskDateInput({ label, value, change }: {
  label: string; value: string; change: (value: string) => void;
}) {
  const day = value.match(/^\d{4}-\d{2}-\d{2}(?=$|[ T])/)?.[0] ?? "";
  return <div className="task-editor-date">
    <label>{label}<input value={value} placeholder="YYYY-MM-DD" onChange={event => change(event.currentTarget.value)} /></label>
    <label className="task-editor-date-picker" title={`Pick ${label.toLowerCase()} from calendar`}>
      <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18" />
      </svg>
      <input type="date" aria-label={`Pick ${label.toLowerCase()} from calendar`} value={day} onClick={event => {
        try {
          if (event.currentTarget.showPicker) {
            event.currentTarget.showPicker();
            event.preventDefault();
          }
        } catch { /* Let the browser use its native default action. */ }
      }} onChange={event => {
        const next = event.currentTarget.value;
        change(next ? next + (day ? value.slice(day.length) : "") : "");
      }} />
    </label>
  </div>;
}
