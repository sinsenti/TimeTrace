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
  lost-response fault, parallel fresh operations, concurrent exact retry, plan-edit/attachment
  concurrency, and receipt-insert failure rolling back work and plan revision. Reads use public endpoints; DDL permission
  revocation is the explicit disposable-database fault boundary.
- `tests/test_hosted_manual_recording_browser.py`: existing loopback/Chromium harness, restricted
  PostgreSQL role and built React. A real overlapping recording requires deliberate approval,
  commits through the real endpoint and loses only its acknowledgment at browser transport.
  A different server process then serves the reloaded page; receipt recovery sends no new POST
  and returns the same saved interval and plan association. No successful domain response is
  fabricated. A second workflow saves unassigned work and work for a completed task without
  inferred plan links, then verifies exact saved-row readback after process replacement. Browser
  inputs exercise exact seconds; public API parity separately proves microsecond preservation.
  Fixtures and readbacks use public APIs. The original missing-button RED and the passing
  implementation run are separate results.

Initial API RED: PostgreSQL preview returned 405. Initial API GREEN: 9 focused cases passed
(including inherited SQLite recording coverage). Final API checks: 12 passed. Combined focused
checks: 30 passed with 2 existing serialization warnings (11 recording API cases, 2 new Chromium
workflows, 2 predecessor Calendar/Agenda Chromium workflows, 8 workspace integration cases and
7 inherited SQLite recording cases). The subsequently added plan-edit race brings recording
API coverage to 12 cases; it passed in the final API invocation. Separate shared recording/timer
regressions: 51 passed with 445 existing datetime/serialization warnings. Seven focused
`work-api` Node tests, generated-client freshness, TypeScript, Vite build and scoped
Ruff/format/whitespace checks passed. An intermediate test-harness lifespan mistake failed
before the dropped-response assertion; the wrapper was corrected to preserve the existing
no-lifespan SQLite fixture.

The own branch incorporates completed integration tips `297ae599` and `6ba426b6`, without writes
to integration or a sibling merge. Merge conflict resolution only composed the schema import
union and the shared capability sentence. No #142 source or migration was replaced. The older
native-plan browser absence assertion now expects the qualified manual launcher; unrelated
controls remain absent, and both predecessor browser cases pass unchanged workflows.

These are local synthetic checks, not cloud, owner acceptance, authentication or Production
qualification. Full suites are deliberately not run for this ticket handoff. #145 reviewed-Stop
coexistence and later #147 correction qualification remain integration gates; all writers must
retain the joint planning/timer reservation. No sibling branch is merged for convenience.

## Independent-review repair: hosted consent/receipt gate

The initial registration reused the daemon's compatibility path, allowing an omitted operation
ID to bypass preview/receipt enforcement. Hosted POST now rejects omitted/null/whitespace-only
IDs before dispatching to that same shared handler. The unchanged DTO already rejects an empty
string. A nonblank ID enters the shared locked receipt path, which requires and validates the
preview token and explicit acknowledgment of existing linked/matching work. The daemon's legacy
SQLite endpoint still accepts recording without a receipt; its behavior is deliberately unchanged.
No DTO, generated contract, shared service, lock or token format changed in this repair.

Consent is invalidated by changed context, not a new wall-clock expiry rule. A new operation
cannot consume stale plan/context approval. An identical finalized operation replays its saved
receipt even after its original preview becomes stale; a changed payload/token under that ID
is refused. Missing consent and unaccepted overlapping work leave both work and plan revisions
unchanged and create no receipt.

TDD RED on actual restricted disposable PostgreSQL: three missing/null/whitespace-ID variants
incorrectly returned 201; the empty-ID variant already returned 422. GREEN after the hosted-only
guard: all four variants refuse with or without a valid token. An intermediate test lookup used
raw control characters in a URL; URL-encoding that receipt lookup corrected the test, not the
endpoint. Additional coverage verifies absent/null/blank consent, stale approval versus finalized
replay, overlap refusal with zero writes, and unchanged SQLite compatibility.

Final scoped command (with the disposable loopback `TIMETRACE_SPIKE_POSTGRES_URL` and
`TIMETRACE_TASK_BROWSER=1`):

```bash
uv run python -P -m pytest -q tests/test_hosted_manual_recording.py \
  tests/test_hosted_manual_recording_browser.py tests/test_calendar_recording_67.py \
  tests/test_recorded_work.py tests/test_stop_review_67.py tests/test_postgres_spike.py
```

**82 passed**, including both real Chromium workflows, with 447 existing datetime/serialization
warnings. Generated-client freshness, TypeScript, build, scoped Ruff/format and whitespace checks
passed. No full suite, cloud, issue changes or push. #145 coexistence remains merger-owned.
