# Recorded work in React Agenda preview

[#91](https://github.com/sinsenti/TimeTrace/issues/91) adds manual recording and saved-work
inspection/editing to the opt-in `/agenda-preview`. The current `/agenda-view` and the default route
are unchanged. See [build and isolated daemon setup](react-agenda-preview.md). This slice does not
replace plan editing, timer workflows, Weekly Review task assignment, ratings, or analytics.

- **Record actual work** allows unassigned work or a deliberately chosen task. The independent task
  search is bounded and includes completed tasks. **Record work from this plan** captures the selected
  task and plan context, with whole-interval attachment **off** by default. The preview presents the
  actual interval, explicit association (if any) and existing linked/matching intervals before Save.
  Matching time is not ownership. If there is existing work, explicitly acknowledge it before Save.
  Changes to inputs invalidate approval; changes on the server can refuse a stale approval. The form
  keeps the draft and requires a new preview. Refreshing a stale plan clears attachment consent.
- Reviewed creation uses `/recorded-work/preview` and `/recorded-work`. The fixed approved request
  uses the current Agenda/Calendar per-tab journal and `/operations/recorded-work:<id>` receipt.
  A lost reply blocks new manual recordings, including after reload. Recovery reads status only;
  it does not resend the save. Non-receipted legacy uncertainty is reviewed in the current Agenda.
- **Edit entry note** uses the selected work revision and never edits its task description.
  **Delete entry** reviews the full stored interval, note, and attached-rating scope first. A stale
  revision or unknown outcome can be checked using the saved-row GET, with no automatic write retry.
  Escape on a dirty recording or saved-note draft asks before discarding; **Keep editing** returns
  focus to the same field without changing the draft.
- **Adjust saved actual time** targets an explicit saved work ID and revision. Five-minute start
  steps, a dated start, and exact exclusion use the existing signed previews; dated changes send
  the local input, explicit offset, and timezone. For an exclusion, each retained fragment is
  presented before approval. Corrections use the shared React timer operation writer and its fixed
  receipt/recovery flow. Initialization, preview and Apply are separate actions. The daemon owns
  eligibility, timezones, fragments and any lineage. Plans do not move, and ratings stay on the
  original identity rather than being copied to fragments.

The React view does not derive accounting totals from its visible ledger. Unassigned intervals stay
unassigned; signed corrections change the saved intervals consumed by the existing analytics, not
any elapsed, task, or unassigned measure definition. Post-ACK display refreshes only read.

Regenerate `frontend/agenda/src/api.generated.ts` via `npm run generate` from `frontend/agenda/`
after merging OpenAPI exporter operation lists from parallel slices. Do not hand-combine the
output. Run `npm run generate -- --check`, `npm run check`, `npm test`, and `npm run build`.
EOF