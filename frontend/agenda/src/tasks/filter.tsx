import { useRef, useState } from "react";
import { named, Options, SaveShortcut, TaskDialog } from "./dialog";
import { categories, emptyFilter, priorities, type Filter, type Status } from "./model";

export function FilterDialog({ value, statuses, apply, close }: {
  value: Filter; statuses: Status[]; apply: (value: Filter) => void; close: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const form = useRef<HTMLFormElement>(null);
  const select = (key: "status" | "category" | "estOp" | "priority", label: string, values: [string, string][]) =>
    <label>{label}<select value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })}>
      <Options values={values} current={draft[key]} />
    </select></label>;
  return <TaskDialog title="Advanced task filters" onClose={close}>
    <SaveShortcut submit={() => form.current?.requestSubmit()}>
      <form ref={form} className="tasks-fields" onSubmit={event => {
        event.preventDefault(); apply({ ...draft, query: draft.query.trim().toLowerCase() });
      }}>
        <label>Title, description or tags<input data-task-initial value={draft.query} onChange={event => setDraft({ ...draft, query: event.target.value })} /></label>
        {select("status", "Status column", [["all", "All statuses"], ["hide_completed", "Active (hide completed)"],
          ...named([...new Set(statuses.map(status => status.name))].filter(name => name !== "all" && name !== "hide_completed"))])}
        {select("category", "Category", [["all", "All categories"], ...named(categories)])}
        {select("priority", "Priority", [["all", "Any priority"], ...named(priorities)])}
        {select("estOp", "Estimated duration", [["", "Any duration"], ["lt", "Less than"], ["lte", "Less than or equal"], ["eq", "Equal"], ["gte", "Greater than or equal"]])}
        <label>Estimated minutes<select value={draft.estMins} onChange={event => setDraft({ ...draft, estMins: Number(event.target.value) })}>
          <Options values={named([15, 30, 45, 60, 90, 120].map(String))} current={String(draft.estMins)} />
        </select></label>
        <div className="tasks-actions">
          <button type="button" onClick={() => apply(emptyFilter)}>Clear filter</button>
          <button type="button" onClick={close}>Cancel</button>
          <button>Apply filter</button>
        </div>
      </form>
    </SaveShortcut>
  </TaskDialog>;
}
