// Google endpoints currently have dynamic response shapes in the daemon OpenAPI.
export type Role = "plans" | "recorded_work";
export const roleLabel = { plans: "Plans", recorded_work: "Recorded Work" };
export type Source = { id: string; calendar_id: string; name: string; selected: boolean; stale: boolean; access_role: string;
  last_success: string | null; error_code: string | null; recovery: "retry" | "reconnect" | null };
export type Status = { connected: boolean; paused: boolean; account: { id: string; email: string } | null;
  calendars: Source[]; roles: Record<Role, boolean>; window: { days_back: number; days_ahead: number } };
export type Destination = { id: string; role: Role; destination: Source; error_code: string | null; last_success: string | null; next_attempt: string | null };
export type Publication = { id: string; role: Role; plan_id?: string; work_id?: string; series_task_id?: string; occurrence_id?: string; state: string;
  destination_enabled: boolean; calendar_name: string; error_code: string | null; review_required?: boolean };
export type Action = { id: string; target_id: string; kind: "source" | "destination" | "publication" | "work_batch";
  state: string; revision: string; dismissed: boolean; item_count: number; summary: string };
export type Inbox = { groups: { state: string; items: Action[] }[]; unresolved_count: number };
export type GoogleEvent = { id: string; kind: "google_all_day_event" | "google_timed_event";
  source_id: string; calendar_name: string; title: string; description: string | null; stale: boolean; recurring_event_id: string | null;
  start_time: string | null; end_time: string | null; start_date: string | null; end_date: string | null };
export type PublishedFields = { title: string; description: string | null; start: { dateTime: string }; end: { dateTime: string } };

export async function google<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/google-calendar${path}`, { method, signal, cache: "no-store",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(typeof error?.detail === "string" ? error.detail : `Google Calendar request failed (${response.status}).`);
  }
  return response.json();
}

export function goToConsent({ authorization_url }: { authorization_url: string }) {
  const url = new URL(authorization_url);
  if (url.origin !== "https://accounts.google.com") throw new Error("Unexpected Google consent address.");
  location.assign(url.href);
}

export const googleId = encodeURIComponent;
