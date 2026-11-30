import assert from "node:assert/strict";
import test from "node:test";
import { calendarIntervalFormatter } from "../src/calendar/interval-display.ts";

const display = calendarIntervalFormatter("en-GB", "Europe/Paris");

test("same-day Calendar intervals share the date and offset", () => {
  assert.equal(display("2026-12-01T16:45:00Z", "2026-12-01T17:00:00Z"), "1 Dec 2026 · 17:45–18:00 · GMT+1");
  assert.equal(display("2026-12-01T16:45:00Z", null), "1 Dec 2026 · 17:45 · GMT+1 – End unknown");
});

test("overnight intervals and daylight-saving transitions still show both endpoints", () => {
  assert.equal(display("2026-12-01T22:45:00Z", "2026-12-01T23:15:00Z"),
    "1 Dec 2026 · 23:45 · GMT+1 – 2 Dec 2026 · 00:15 · GMT+1");
  assert.equal(display("2026-10-25T00:45:00Z", "2026-10-25T01:15:00Z"),
    "25 Oct 2026 · 02:45 · GMT+2 – 25 Oct 2026 · 02:15 · GMT+1");
});
