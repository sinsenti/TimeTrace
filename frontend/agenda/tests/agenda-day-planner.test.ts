import assert from "node:assert/strict";
import test from "node:test";
import { agendaWeekDays, chronologicalAgendaItems } from "../src/agenda-day-planner.ts";
import { dayWindow, localDay, shiftDay } from "../src/local-day.ts";
import type { AgendaItem } from "../src/ledger.tsx";

process.env.TZ = "America/New_York";

test("Agenda week strip honors Sunday/Monday preferences across month and year boundaries", () => {
  assert.deepEqual(agendaWeekDays("2026-12-01", 1), [
    "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06",
  ]);
  assert.equal(agendaWeekDays("2027-01-01", 0)[0], "2026-12-27");
  assert.equal(agendaWeekDays("2027-01-01", 0)[6], "2027-01-02");
  assert.deepEqual(agendaWeekDays("2026-12-01", NaN), agendaWeekDays("2026-12-01", 1));
});

test("Agenda adjacent weeks preserve the selected weekday and local day across DST", () => {
  const day = "2026-11-01";
  assert.equal(shiftDay(day, -7), "2026-10-25");
  assert.equal(shiftDay(day, 7), "2026-11-08");
  assert.equal(agendaWeekDays(day, 1)[6], day);
  assert.equal(localDay(new Date("2026-11-02T03:30:00Z")), day);
  const { start, end } = dayWindow(day);
  assert.equal((Date.parse(end) - Date.parse(start)) / 3600000, 25);
});

test("Agenda timeline orders full typed rows by instant without grouping or mutating source rows", () => {
  const row = (id: string, start_time: string, kind: AgendaItem["kind"]) => ({ id, start_time, kind }) as AgendaItem;
  const items = [
    row("virt:plan", "2026-11-01T06:15:00Z", "scheduled_session"),
    row("work", "2026-11-01T05:45:00Z", "recorded_work"),
    row("carry", "2026-11-01T03:00:00Z", "recorded_work"),
    row("legacy", "2026-11-01T07:00:00Z", "legacy_uncertain"),
  ];
  const ordered = chronologicalAgendaItems(items);
  assert.deepEqual(ordered.map(row => row.id), ["carry", "work", "virt:plan", "legacy"]);
  assert.deepEqual(items.map(row => row.id), ["virt:plan", "work", "carry", "legacy"]);
  assert.equal(ordered[2], items[0], "Plan/record identities and full interval evidence are not reconstructed");
});
