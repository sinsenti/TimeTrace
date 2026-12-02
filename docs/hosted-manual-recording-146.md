# Reviewed manual recording on PostgreSQL (#146)

The local-only `workspace_ui=True` qualification shell reuses Calendar/Agenda's
`ManualRecording`, preview and per-tab operation journal. **Record actual work** permits
unassigned work; **Record work from this plan** chooses the task but leaves whole-interval
attachment off until explicitly selected. Existing matching/linked intervals require explicit
acknowledgment. Inputs or changed server context invalidate approval. Neither matching time nor
same-task selection implies association. Original/current plans and task status remain unchanged;
an explicit attachment advances the plan revision only.

The shell mounts the existing `/recorded-work/preview` and `/recorded-work` DTOs only in local
workspace mode. PostgreSQL manual creation and timer recording stage through the shared
planning/timer row reservation. Preview uses the shared read snapshot. Work, any attachment and
the `recorded-work:<operation_id>` receipt commit together. No new schema or receipt format is
introduced; no migration is edited. Runtime adds INSERT on `session` to the existing native-plan
role's SELECT, plan UPDATE, timer-state UPDATE and mutation-operation INSERT privileges.

A lost response blocks new manual recordings even after reload. **Check recording operation
(read only)** reads the finalized receipt without resending the POST. Missing receipt stays
unresolved; this UI does not blindly retry or claim a missing receipt proves failure. API clients
can replay the exact operation safely; changed payloads are refused. This remains an online,
per-tab recovery workflow, not an offline/cross-device draft store.

Google, corrections and unrelated writers are not enabled by this slice. No Google provider
is installed in the hosted composition. Task selection uses the existing hosted native task
registry read instead of the daemon-only launcher. Saved-work presentation remains the shared
Calendar/Agenda consumer owned by #145, not a second manual-recording-only display.

## Bounded checks

- `tests/test_hosted_manual_recording.py`: public SQLite/PostgreSQL parity verifies exact
  microsecond endpoints, explicit/no inferred attachment, original/current plan preservation,
  receipt readback/replay, overlap consent, invalid future/taskless association refusal, actual
  lost-response fault, parallel fresh operations, concurrent exact retry, and receipt-insert
  failure rolling back work and plan revision. Reads use public endpoints; DDL permission
  revocation is the explicit disposable-database fault boundary.
- `tests/test_hosted_manual_recording_browser.py`: existing loopback/Chromium harness, restricted
  PostgreSQL role and built React. A real overlapping recording requires deliberate approval,
  commits through the real endpoint and loses only its acknowledgment at browser transport.
  A different server process then serves the reloaded page; receipt recovery sends no new POST
  and returns the same saved interval and plan association. No successful domain response is
  fabricated. Fixtures and readbacks use public APIs. The original missing-button RED and the
  passing implementation run are separate results.

Initial API RED: PostgreSQL preview returned 405. Initial API GREEN: 9 focused cases passed
(including inherited SQLite recording coverage). Expanded API checks: 11 passed. Browser
workflow: 1 passed with actual Chromium and disposable loopback PostgreSQL. TypeScript check,
Vite build and scoped Ruff/format/whitespace checks passed after the composition change. An
intermediate test-harness lifespan mistake failed before the dropped-response assertion; the
wrapper was corrected to preserve the existing no-lifespan SQLite fixture.

These are local synthetic checks, not cloud, owner acceptance, authentication or Production
qualification. Full suites are deliberately not run for this ticket handoff. #145 reviewed-Stop
coexistence and later #147 correction qualification remain integration gates; all writers must
retain the joint planning/timer reservation. No sibling branch is merged for convenience.
