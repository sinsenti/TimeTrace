export function needsCalendarRecordingReview({ duplicate_warning, existing_work, plan }: {
  duplicate_warning: boolean; existing_work: readonly unknown[]; plan?: unknown;
}, reviewPublication = false) {
  return reviewPublication || duplicate_warning || existing_work.length > 0 || Boolean(plan);
}
