export function formatTimerElapsed(seconds: number | undefined, fresh: boolean) {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "Elapsed unavailable";
  const elapsed = Math.floor(Math.max(0, seconds));
  return `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")} elapsed${fresh ? "" : " · last known"}`;
}
