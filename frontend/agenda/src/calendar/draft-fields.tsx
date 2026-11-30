import { useId, type FormEvent, type KeyboardEvent } from "react";
import { planInputTime } from "../plan-times";
import { client } from "../reads";

const defaultTags = ["#progr", "#backend", "#frontend", "#meeting", "#planning", "#review", "#design", "#bugfix"];

export function CalendarTagsField({ value, change, known = [] }: { value: string; change: (value: string) => void; known?: string[] }) {
  const id = useId();
  const prefix = value.replace(/\S*$/, "");
  const tags = [...new Set([...known, ...defaultTags])].filter(tag => !prefix.split(/\s+/).includes(tag));
  return <label>Tags<input value={value} list={id} onChange={event => change(event.currentTarget.value)} />
    <datalist id={id}>{tags.map(tag => <option key={tag} value={prefix + tag} />)}</datalist>
  </label>;
}

export function submitCalendarDraft(event: KeyboardEvent<HTMLFormElement>) {
  if (!event.ctrlKey || event.key !== "Enter" || event.repeat || event.nativeEvent.isComposing) return;
  event.preventDefault();
  const submitter = [...event.currentTarget.elements].find((control): control is HTMLButtonElement =>
    control instanceof HTMLButtonElement && control.type === "submit" && !control.hasAttribute("data-review-publication"));
  if (submitter && !submitter.matches(":disabled")) event.currentTarget.requestSubmit(submitter);
}

export function CalendarTimeControls({ start, end, update }: {
  start: string; end: string; update: (start: string, end: string) => void;
}) {
  const from = +new Date(start), until = +new Date(end), duration = (until - from) / 60_000;
  const valid = duration > 0;
  const display = (instant: number) => planInputTime(new Date(instant).toISOString());
  const adjust = (minutes: number) => update(display(from + minutes * 60_000), display(until + minutes * 60_000));
  const signed = (delta: number) => `${delta < 0 ? "−" : "+"}${Math.abs(delta)}`;
  return <details className="calendar-time-shortcuts">
    <summary>Time adjustments{valid && <span> · {Math.round(duration * 10) / 10} min</span>}</summary>
    <div className="calendar-time-shortcut-groups">
      <button type="button" onClick={() => {
        const now = Math.floor(Date.now() / 60_000) * 60_000;
        update(display(now), display(now + (valid ? duration : 15) * 60_000));
      }}>Start now</button>
      <div role="group" aria-label="Move interval">
        <span aria-hidden="true">Move (min)</span>
        {[-15, 15].map(delta => <button type="button" key={delta} disabled={!valid}
          aria-label={`Move interval ${signed(delta)} minutes`} onClick={() => adjust(delta)}>{signed(delta)}</button>)}
      </div>
      <div role="group" aria-label="Change duration">
        <span aria-hidden="true">Duration (min)</span>
        {[-30, -15, 15, 30].map(delta => <button type="button" key={delta} disabled={!valid || duration + delta <= 0}
          aria-label={`Change duration by ${signed(delta)} minutes`}
          onClick={() => update(start, display(until + delta * 60_000))}>{signed(delta)}</button>)}
      </div>
    </div>
  </details>;
}

export async function readCalendarTaskTags(id: string) {
  const { data, response } = await client.GET("/api/tasks/{task_id}", { cache: "no-store", params: { path: { task_id: id } } });
  if (!response.ok || data?.id !== id) throw Error("Could not load this task’s default tags.");
  return data.tags ?? "";
}
