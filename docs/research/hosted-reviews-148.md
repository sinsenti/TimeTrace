# Task and day reviews on PostgreSQL (#148)

Supporting contract for [#148](https://github.com/sinsenti/TimeTrace/issues/148) under
[#138](https://github.com/sinsenti/TimeTrace/issues/138). This extends the **local-only**
`create_hosted_app(..., workspace_ui=True)` qualification workspace from #139. It is not a
cloud release, authentication layer or permission to upgrade the deployed v1 Preview database.
The Vercel entrypoint and `preview_origin` exclusion remain unchanged.

## Bounded capability

The existing built React Tasks page links to exact Task details. Task details retains summary,
read-only properties/history and the existing post-mortem editor. Revision supplies Day workspace,
history, Task Inspector and Custom Ratings. Both pages use their existing generated client and
request/response contracts, existing review services and independent review/rating acknowledgments.
Save, edit, reload and reopen use PostgreSQL only. No interval, task status, plan or association
mutation is added to a review action. Original/current plans and recorded evidence remain separate.

Only Tasks and Revision navigation is exposed on this workspace. Session editors/ratings,
Calendar/Agenda handoffs, task property edits, completion, subtasks, deletion and scheduling remain
unavailable in this slice. Direct Session-review URLs cannot open a Session editor. Task-details
return links are restricted to the supported Tasks/Revision sources. Google, Assistant, Notifications
and daemon timer/idle providers remain unmounted. Local SQLite pages retain their full behavior.
The existing `hosted-task-create-read` shell marker continues to identify this opt-in workspace;
it is not a public release capability negotiation protocol.

Additional routes (only with `workspace_ui=True`):

- HTML: `/task-detail-preview`, `/revision-preview`, and query-preserving `/revision` redirect.
- `GET /api/task-reviews/{task_id}`, `POST /api/task-reviews`.
- `GET /revision/day-summary`, `GET /revision/day-history`, `POST /revision/day-review`.
- `GET /rating-entries`, `POST /rating-entries`; no bulk rating-entry deletion route.
- `POST /rating-definitions`, `PUT /rating-definitions/{def_id}`, `DELETE /rating-definitions/{def_id}`.

Rating writes require a real task or exact local date and a matching task/day scale context.
Signed and zero bounds/scores and explicit dismissal keep the existing contracts. Unsupported
contexts remain readable but cannot receive writes. Definition edits/deletion return
`409 hosted_rating_context_unsupported` if the definition or any of its historical entries uses
an unsupported context. This prevents a shared task/day scale from rewriting or erasing session
or imported-context history. Supported context/range edits preserve old scores, even outside the
new range; Revision displays them as historical read-only entries. Definition deletion explicitly
removes its supported entries before deleting the definition (PostgreSQL enforces the FK immediately).

Runtime privileges, in addition to #139's SELECT/read and task INSERT privileges:
`INSERT, UPDATE` on `taskreview` and `dayreview`; `INSERT, UPDATE, DELETE` on `ratingdefinition`
and `ratingentry`. No task UPDATE/DELETE, work/plan write, DDL or migration credentials are needed.

## Read-only handoffs on the integrated workspace (#178)

The native-planning workspace restores Revision Day’s **Open in Calendar** link with the
selected date and activity/task filter. In Task details, history links use the saved reporting
timezone and the full session ID for recorded work and uncertain legacy history. A zero-length
import at local midnight links to the Agenda day without selecting an entry. SQLite continues
to use the browser timezone. Links open in a new tab; traversal, Back and reload submit no edits.
The destination pages' existing time-display and write policies are unchanged. Session Review
and legacy session writers are still unavailable on hosted.

With the disposable setup and built bundle below, run
`TIMETRACE_TASK_BROWSER=1 uv run --with playwright python -P -m pytest -q tests/test_hosted_review_handoffs_browser.py`.
This pairs desktop and phone-width Chromium against both SQLite and PostgreSQL. It checks full
IDs and exact reads against synthetic crossing-midnight work and uncertain history, including a
hosted browser whose device zone disagrees with the saved reporting zone. Submillisecond history
that appears in the Agenda day retains its exact link; only a point exactly at midnight gets the
day-only fallback.

## Forward migration and integration order

`0001_hosted_timer_slice` → frozen `0002_hosted_workspace_reads` → `0003_hosted_reviews_148`.
The new revision adds only `dayreview`, with the existing date-owned unique key and fields. Neither
frozen revision is edited. Fresh install and upgrading seeded 0002 (including task reviews,
ratings, linked work, moved/skipped recurrence and original/current plans) are checked; rerunning
the migration is safe. Startup requires the exact new revision. Never stamp past a failed upgrade.

Other #138 slices may add sibling revisions from 0002. Reconcile them on integration using an
explicit forward merge revision and update the required head there; do not rewrite frozen shipped
revisions or assume lexical filename order applies all siblings. This branch alone has one head.
Keep the deployed v1 app/database pair intact, and migrate only an isolated synthetic qualification
target. Cloud switching, synthetic SQLite import/restore and Production remain separate gates.

## Reproduction and bounded evidence

Use the isolated container/storage setup in [the #139 runbook](hosted-workspace-parity.md#reproduce-the-disposable-qualification),
with a **new private directory and independent loopback container/ports**. Build the React bundle
before the probe; never rebuild while it runs. Then, from the repository root with the same
isolated environment and disposable `TIMETRACE_SPIKE_POSTGRES_URL`:

```bash
(cd frontend/agenda && node scripts/generate.mjs --check && npm run check && npm run build)
TIMETRACE_REVIEW_BROWSER=1 TIMETRACE_TASK_BROWSER=1 uv run --with playwright python -P -m pytest -q \
  tests/test_hosted_reviews_148.py tests/test_hosted_task_create.py tests/test_hosted_workspace_reads.py \
  tests/test_postgres_spike.py tests/test_hosted_vercel_preview.py tests/test_react_revision_preview.py \
  tests/test_day_workspace_api.py tests/test_rating_administration.py tests/test_task_details.py \
  tests/test_react_task_detail_preview.py
(cd frontend/agenda && node --test tests/task-detail-context.test.ts tests/task-view.test.ts)
```

Checked locally: **67 focused Python tests passed** (17 existing serialization/field-alias warnings),
including both new review browser profiles and the existing task-create browser; **10 focused
frontend tests**, generated-client check, TypeScript check, build, scoped Ruff/format and whitespace
checks passed. The new file contributes nine cases (seven HTTP/migration cases and two browser
profiles). This is not a full regression run.

The new browser test uses real FastAPI, a restricted SQL login and real disposable PostgreSQL,
with no successful API fakes. At 1280px and 390px it creates task/day scales through Revision,
saves/edits a task review in Task details and Task Inspector, saves/edits a day review and ratings,
and checks visible reload plus actual process replacement. Public reads compare exact linked work,
original/current plan and Agenda items before/after, including subsecond endpoints, and verify
persisted review values. Expected writes are exactly two scales and ten review/rating writes per
profile; all other observed traffic is read-only. Excluded Session links/deep links are checked.
This is Chromium emulation, not physical-device, accessibility, authentication or cloud proof.

TDD recorded missing scale/review routes, missing Revision shell and an unsupported return-link
failure before the corresponding implementation. A PostgreSQL scale-delete FK failure was repaired
in the hosted service only. Early browser attempts also exposed probe locator mistakes (select
option text and textarea contents contribute to labels; initial rating is a slider, not a number
input); those test selectors were corrected, not application semantics. An OpenAPI check invoked
from the wrong directory failed; the documented frontend-directory invocation passed.

Full Python/JS regressions, cloud/Preview/device checks, migration/import/rollback rehearsal and owner
acceptance are **not** established by this slice. Reviews still use separate unversioned writes:
there is no new cross-tab atomicity, exactly-once or lost-response guarantee. Final-candidate checks
remain #156–158 work. No personal data, provider calls, issue writes, push or cloud changes belong
in this qualification.
