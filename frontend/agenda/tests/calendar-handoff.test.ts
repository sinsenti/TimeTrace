import assert from "node:assert/strict";
import { test } from "node:test";
import { agendaHandoff, calendarPlanHandoff } from "../src/calendar/handoff.ts";

test("Calendar sends a midnight point import to the Agenda day without claiming exact availability", () => {
  const row = { id: "imported", start_time: "2001-01-04T00:00:00", end_time: "2001-01-04T00:00:00" };
  assert.deepEqual(agendaHandoff(row), { href: "/agenda-preview?date=2001-01-04", exact: false });
  assert.deepEqual(agendaHandoff({ ...row, start_time: "2001-01-04T00:05:00", end_time: "2001-01-04T00:05:00" }),
    { href: "/agenda-preview?date=2001-01-04&entry=imported", exact: true });
  assert.deepEqual(agendaHandoff({ ...row, end_time: null }),
    { href: "/agenda-preview?date=2001-01-04&entry=imported", exact: true });
});

test("Agenda plan handoff keeps the occurrence ID, local day, and explicit task context", () => {
  const plan = { id: "virt:series:occurrence", start_time: "2030-12-07T08:15:00", task_id: "exact-task" };
  assert.deepEqual(calendarPlanHandoff(plan), {
    preview: "/calendar-preview?date=2030-12-07&view=timeGridDay&task=exact-task&entry=virt%3Aseries%3Aoccurrence",
    current: "/dashboard?date=2030-12-07&view=timeGridDay&task=exact-task",
  });
  assert.deepEqual(calendarPlanHandoff({ ...plan, task_id: null }), {
    preview: "/calendar-preview?date=2030-12-07&view=timeGridDay&entry=virt%3Aseries%3Aoccurrence",
    current: "/dashboard?date=2030-12-07&view=timeGridDay",
  });
});
