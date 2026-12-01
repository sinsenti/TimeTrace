export function formatTimerClock(seconds: number | undefined) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null;
  const elapsed = Math.floor(Math.max(0, seconds));
  return `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
}

export function formatTimerElapsed(seconds: number | undefined, fresh: boolean) {
  const clock = formatTimerClock(seconds);
  return clock ? `${clock} elapsed${fresh ? "" : " · last known"}` : "Elapsed unavailable";
}
