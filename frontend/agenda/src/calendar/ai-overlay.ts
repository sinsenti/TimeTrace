import { aiData, type AI } from "../assistant/api";
import { aiProposalChanged, useAIRevision } from "../assistant/review-events";
import { client } from "../reads";
import { useRead } from "../use-read";

export type AIGhost = { id: string; batch: string; title: string; operation: string; start: Date; end: Date; stale: boolean };
export function ghost(row: AI["AIDraftOverlayItemResponse"]): AIGhost | undefined {
  if (row.status !== "pending" || row.entity_type !== "session") return;
  const start = localDate(row.display?.start_time_local), end = localDate(row.display?.end_time_local);
  if (!start || !end || +end <= +start) return;
  return { id: row.id, batch: row.batch_id, title: row.display_title || "Proposed session", operation: row.op, start, end, stale: row.is_stale };
}
function localDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(value)) return;
  const date = new Date(value); // Display values are daemon wall time, not UTC timestamps.
  return Number.isFinite(+date) ? date : undefined;
}

const readGhosts = async (key: string, signal: AbortSignal) => {
  const [start, end] = key.split("|");
  const data = await aiData(client.GET("/api/ai/drafts/overlay", { params: { query: { start, end } }, signal, cache: "no-store" }));
  return data.map(ghost).filter((entry): entry is AIGhost => Boolean(entry));
};

export function useAIOverlay(start: string, end: string) {
  return useRead(readGhosts, `${start}|${end}`, 0, useAIRevision(aiProposalChanged));
}
export function aiGhostLabel(row: AIGhost) {
  return `${row.operation === "delete" ? "AI draft · Remove" : row.operation === "update" ? "AI draft · Change" : "AI draft · Add"}${row.stale ? " · Saved data changed" : ""}`;
}
