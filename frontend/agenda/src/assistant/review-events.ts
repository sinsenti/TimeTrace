import { useEffect, useState } from "react";

export const aiProposalChanged = "timetrace:ai-proposal-changed";
export const aiAppliedChanged = "timetrace:ai-applied-changed";
export const aiSettingsChanged = "timetrace:ai-settings-changed";
export const aiReviewRequested = "timetrace:ai-review-requested";
export type ReviewTarget = { batch: string; item?: string };

export function requestAIReview(target: ReviewTarget) {
  window.dispatchEvent(new CustomEvent<ReviewTarget>(aiReviewRequested, { detail: target }));
}

export function announceAIProposalChange(applied = false) {
  window.dispatchEvent(new Event(aiProposalChanged));
  if (applied) {
    for (const event of [aiAppliedChanged, "timetrace:tasks-mutated", "timetrace:history-mutated"]) {
      window.dispatchEvent(new Event(event));
    }
  }
}

export function useAIRevision(event: string) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRevision(previous => previous + 1);
    window.addEventListener(event, refresh);
    return () => window.removeEventListener(event, refresh);
  }, [event]);
  return revision;
}
