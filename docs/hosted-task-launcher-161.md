# Task to time on PostgreSQL (#161)

Under #138. Local synthetic engineering qualification only; no cloud, personal import,
release parity or owner acceptance is established by this slice.

Current product checkpoint: `138ecf97`. The final scoped receipts below supersede historical
pending-run statements; independent review and parent integration remain required.

The existing shared React Task to time now uses `/api/tasks/launcher` on both backends.
The hosted-only full-registry adapter is removed. SQLite's implementation is unchanged.
The endpoint is mounted only in the opt-in `workspace_ui=True` hosted shell, before the
parameterized task-ID route; the default hosted API remains unchanged.

## Ranking and bounds

The existing contract is retained: exact, prefix, literal contains, then labeled fuzzy;
priority, recent recorded task time, casefolded title and full ID break ties. Empty suggested
search promotes current schedule, then the earliest next-hour schedule, then defaults.
Priority view retains hints without promoting a low-priority schedule. Parent titles,
configured completion flags, literal tag filtering, the 1–50 response limit and 200-character
query bound are retained. The browser requests 20, and fuzzy Enter is not an implicit Start.
Timer selection and receipts remain the existing timer contract, not part of ranking.

Schedule evidence comes from the existing snapshot/planning projection path, including
occurrence exceptions. Recent work uses the canonical structured recorded-task-time compiler:
whole completed explicit intervals starting in the last 30 daemon-local calendar days,
unioned per task. Plans, uncertain history and live buffers do not earn recorded credit.
The response reports that effective zone and warns when the browser requested another zone.
No grouped evidence is truncated before final ranking.

Forward migration `0007_task_launcher_161` adds self-contained PostgreSQL 17 helpers and
three **stored generated** task caches: casefolded title, literal character/bi/trigrams and
fuzzy deletion signatures. The frozen Unicode 16.0.0 map/whitespace set matches Python 3.14;
it is not downloaded or derived from the migration machine's Unicode version. No PostgreSQL
extension or SQLite UDF is used. GIN literal candidates contain all required query grams;
fuzzy candidates share a deletion signature with a whole title or whitespace-delimited word.
This is a lossless superset for the existing one-edit (length 3–5) and two-edit (length 6–64)
thresholds. Exact Levenshtein/rank verification removes false positives before limiting.
There is no similarity threshold, arbitrary candidate cap, browser registry paging or
partially ranked success response.

The candidate SQL function locally selects bitmap access (`enable_seqscan=off`,
`enable_indexscan=off`, `jit=off`), avoiding PG17's correlated-array OR selectivity estimate
choosing a registry-wide expensive array scan. These settings are function-local, not global
runtime settings. Final ordering/union aggregation still evaluates the complete qualifying
relation in PostgreSQL; broad/default queries are not claimed to be constant-time. Each SQL
statement is capped at five seconds; database refusal remains an explicit 503, not empty or
truncated success. The existing recurrence projection bounds also remain applicable.

The importer/backup operator checks that **only these three named columns** have the exact
expected stored generated expressions before omitting them. Native-column equality remains
strict. PostgreSQL regenerates caches on ordinary writes and import/restore; no native task
field or history is discarded. Existing frozen migrations are untouched.

## TDD checkpoint history

- Checkpoint `f2238f0c`: paired public API title fixture, SQLite PASS and PostgreSQL RED (404).
- Real built Chromium RED with the old registry adapter, then 1440/390 GREEN with the shared
  endpoint: schedule hint, labeled typo, no fuzzy Enter auto-start, explicit exact-task Start,
  receipt readback, independent paused-timer selection and process replacement.
- Initial paired API checks: 10 PASS, including Unicode expansions/NBSP words, tier/filter/
  completion context, real schedule and overlapping recent-work union, and long task titles.
- Earlier expression-index and unrestricted generated-array plans failed at 10k tasks with a
  five-second 503. Those failures are not relabeled green. The bitmap candidate function fixes
  the representative read case; it is not a production-scale or cloud latency guarantee.

The resumed synthetic PG17 public API run (10,000 tasks, 1,001 explicit work rows, one current
plan; restricted runtime; three requests/query) passed in 72.07s including fixture setup.
Observed end-to-end TestClient milliseconds:

| Query | Three samples (ms) | Returned rows |
| --- | --- | --- |
| Empty/default | 240.31, 162.66, 171.93 | 20 |
| Reading | 141.63, 139.19, 147.66 | 20 |
| read | 140.57, 131.10, 146.12 | 20 |
| raeding | 914.05, 883.44, 786.56 | 20 |
| zzqxx-no-match | 113.65, 126.44, 97.41 | 0 |
| x | 92.74, 107.57, 116.07 | 0 |
| ing | 316.02, 317.84, 284.05 | 20 |

Fixture generation includes an explicit post-bulk-load ANALYZE with an operator-only 60s
maintenance budget; application reads keep 5s. Index/signature maintenance increases task-write
and migration storage/time; final migration/import/EXPLAIN/write-overhead checks and a combined
focused rerun are pending at this checkpoint. The private `.scratch/ticket-161/` logs retain
failed and passing iterations; they are not public attachments. Full suites, final #156 candidate
qualification, Neon capabilities and cold/remote/production-scale latency remain separate gates.
The sibling #156 frozen qualification worktree and containers were not changed.

### Resumed checkpoint (before serial final verification)

Paired API coverage is now 14 PASS: projection/skip/move read context and SQLite-compatible
ASCII-only literal tag case rules are included. Generated caches initially made the existing
whole-row Task ETag aggregation exceed 5s at 10k tasks. ETags now project every native Task
model column before JSON aggregation, excluding only the new derived fields, without narrowing
native invalidation or other graph/timer inputs. Representative detail/edit/rename/stale checks
are queued for serial qualification. The earlier mixed run (68 passed, six failures and one
error) overlapped a 73s migration holding the existing database-wide migration advisory lock;
its timeout failures are retained and are not accepted as a passing qualification run.

The 10k search/EXPLAIN iteration passed again (61.23s including setup): default 143–217ms,
Reading 135–140ms, typo 537–564ms, no-match 93–101ms. Actual candidate plans used both GIN
indexes through BitmapOr/Bitmap Heap Scan, reading 2,001 candidates for Reading/raeding and
zero heap candidates for no-match. Candidate execution was 20.23/18.47/27.61ms respectively,
with no per-row re-normalization/signature generation. Task+indexes occupied **173,375,488
bytes (~165.3 MiB)** for this synthetic fixture; bulk tasks/work setup took **53,974ms**.
This is significant storage/write amplification, not free search indexing. Neon storage/quota,
remote/cold latency and production scale require separate qualification before release suitability.
Existing-data migration and cache import/encrypted restore checks remain separately identified;
the new operator tests previously passed 5/5, including rejection of unverified derived/native
columns. The current final serial reruns and independent review remain pending at this checkpoint.

## Final scoped engineering evidence

On product checkpoint `138ecf97`, the final **serial** invocation passed **103 tests, zero skips**
in **290.64s** (67 existing deprecation warnings). This includes both real built Chromium widths,
paired SQLite/PostgreSQL API ranking, live/skipped/moved projection context, fresh and sibling
migration paths, cache import/encrypted second-server restore and tamper refusal, native task
management/stale guards, and exact timer receipt readback. The retained earlier mixed-run lock
failures are superseded by this serial run, not erased. The new operator tests' earlier harness
argument/Preferences mistakes are also retained; their corrected cases pass in this final run.

The representative **existing 10,000-task forward upgrade** separately passed in 83.45s overall:

| Operation | Measured latency |
| --- | --- |
| `0006` → `0007` backfill/index migration | 71,497.14ms |
| Public exact task detail, including native ETag | 755.81ms |
| Native description edit with current ETag | 1,530.60ms |
| Title rename with current ETag, rebuilding caches | 1,493.98ms |

Old ETags return `409 task_workspace_stale`; current ETags permit both edits. Exact Unicode search
and typo search work after backfill; after rename the new exact title is found and the old typo
has no match. Native description/tags/identity survive. The migration uses an explicit **operator
120s per-statement budget**, not an increased web-request budget. Run migration tests serially:
the existing migration advisory lock is database-wide, even when fixtures use distinct schemas.

The **final 10k search/limits run** separately passed in 65.74s overall. It used 10,000 tasks,
1,001 recorded intervals, one current plan, a restricted runtime and three requests per query:

| Query | Three end-to-end TestClient samples (ms) | Returned rows |
| --- | --- | --- |
| Empty/default | 232.00, 157.31, 162.68 | 20 |
| Reading | 142.36, 141.94, 140.92 | 20 |
| read | 133.93, 133.59, 131.46 | 20 |
| raeding | 582.41, 596.72, 639.04 | 20 |
| zzqxx-no-match | 110.16, 106.08, 104.08 | 0 |
| x | 71.64, 72.12, 79.11 | 0 |
| ing | 267.62, 290.85, 287.88 | 20 |

Actual candidate EXPLAIN ANALYZE used BitmapOr over both GIN indexes, then Bitmap Heap Scan:
Reading/raeding each returned 2,001 candidates in **22.36/20.11ms**; no-match returned zero heap
candidates in **31.94ms**. These candidate timings are not the complete ranking/request latency.
Final bulk task/work setup took **57,652.79ms** and Task+TOAST+indexes occupied **173,375,488 bytes**.
The complete server-side default relation/30-day cohort is acceptable for this local slice under
the SQL deadline; it is **not** claimed to have indexed-only/default constant-time complexity.
Larger/different data may hit the explicit 503 deadline. Storage/write amplification and actual
hosted size/latency/provider limits remain **#157 gates**, not an approved production omission or
proof that a Neon quota is sufficient.

Final additional checks passed: generated client freshness, TypeScript, **89 frontend tests**,
Vite build, **24 existing Node launcher/timer tests**, scoped Ruff, formatting and whitespace.
No full suite was rerun for this handoff. No new cloud/provider/personal-data operation or change
to the detached #156 predecessor suite occurred. Independent review, integration and later hosted
qualification remain required; this is not whole-app parity, Preview or Production acceptance.

### Reproduction

Use the [disposable loopback PostgreSQL recipe](research/hosted-workspace-parity.md), with two
**own** PG17 servers and separate private SQLite state. Install the hosted extra, opt-in Playwright
and Chromium (or set `TIMETRACE_TEST_CHROME`); missing browser dependencies skip rather than
qualify the workflow. Set `TIMETRACE_SPIKE_POSTGRES_URL` and
`TIMETRACE_REHEARSAL_RESTORE_URL` to those servers. Build `frontend/agenda` first. Run the heavy
upgrade independently, never concurrently with another migration on the same database:

```sh
uv run python -P -m pytest -q -s tests/test_hosted_task_launcher_161_upgrade_limits.py
TIMETRACE_TASK_BROWSER=1 uv run python -P -m pytest -q \
  tests/test_hosted_task_launcher_161.py tests/test_hosted_task_launcher_161_browser.py \
  tests/test_hosted_task_launcher_161_migration.py tests/test_hosted_workspace_integration.py \
  tests/test_task_launcher.py tests/test_tasks_api.py tests/test_hosted_task_management.py \
  tests/test_hosted_task_create.py::test_ordinary_task_create_reopens_with_restricted_role_and_replacement_app \
  tests/test_hosted_timer_workspace.py::test_task_timer_pause_resume_exact_readback_and_replacement \
  tests/test_postgres_spike.py::test_fresh_database_requires_explicit_migration_before_hosted_start \
  tests/test_hosted_rehearsal_155.py
uv run python -P -m pytest -q -s tests/test_hosted_task_launcher_161_limits.py
```

`tests/test_hosted_task_launcher_161_limits.py` writes latency and candidate-plan JSON in its
pytest temporary directory; the upgrade case writes upgrade/detail/edit/rename metrics there.
Private final receipts are `.scratch/ticket-161/retry-{upgrade,focused,limits,frontend,node}.*`.
They are local review artifacts, not public repository attachments.

After all final exits were zero, both task-owned PostgreSQL containers were verified by recorded
ID/name and zero other DB sessions, then stopped/removed. Logs/build/metrics were retained. No
sibling #156 container was stopped or modified.
