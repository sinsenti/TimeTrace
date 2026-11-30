import { useDestinations, useGoogle } from "./state";

export function PlanPublicationNotice() {
  const { status } = useGoogle();
  const { data } = useDestinations();
  if (!status?.connected || !status.roles.plans) return null;
  const destination = data?.destinations.find(row => row.role === "plans")?.destination.name;
  return <p role="note">Eligible new plans share their title, time and plan notes with {destination || "the linked Google Plans calendar"}.
    {status.paused && " Sync is paused; no changes are sent until it resumes."}</p>;
}
