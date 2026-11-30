import assert from "node:assert/strict";
import { test } from "node:test";
import { googleBoundary, googleEventLabel, googleEventOnDay, googleEventPath } from "../src/google/events.ts";
import type { GoogleEvent } from "../src/google/api.ts";

const allDay: GoogleEvent = { id: "event", source_id: "source", calendar_name: "Team", kind: "google_all_day_event",
  title: "Sample", description: null, recurring_event_id: "series", stale: true, start_date: "2026-03-08",
  end_date: "2026-03-10", start_time: null, end_time: null };

test("date-only imports retain their exclusive date boundary and source in a non-UTC zone", () => {
  process.env.TZ = "Asia/Kolkata";
  assert.equal(googleBoundary("2026-03-08"), "2026-03-08T00:00:00+05:30");
  assert.equal(googleEventOnDay(allDay, "2026-03-07", "2026-03-08"), false);
  assert.equal(googleEventOnDay(allDay, "2026-03-08", "2026-03-09"), true);
  assert.equal(googleEventOnDay(allDay, "2026-03-09", "2026-03-10"), true);
  assert.equal(googleEventOnDay(allDay, "2026-03-10", "2026-03-11"), false);
  assert.equal(googleEventLabel(allDay), "Team · Google Calendar · Read-only · Recurring · Stale");
});

test("timed imports query the real local range across spring-forward", () => {
  process.env.TZ = "America/New_York";
  const url = new URL(googleEventPath("2026-03-08", "2026-03-09"), "http://localhost");
  assert.equal(url.searchParams.get("start"), "2026-03-08T00:00:00-05:00");
  assert.equal(url.searchParams.get("end"), "2026-03-09T00:00:00-04:00");
  const item: GoogleEvent = { ...allDay, kind: "google_timed_event", start_date: null, end_date: null,
    start_time: "2026-03-08T04:30:00Z", end_time: "2026-03-08T05:30:00Z" };
  assert.equal(googleEventOnDay(item, "2026-03-08", "2026-03-09"), true);
  assert.equal(googleEventOnDay(item, "2026-03-09", "2026-03-10"), false);
});
