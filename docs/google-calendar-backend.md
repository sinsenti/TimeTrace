# Google Calendar backend (#97–106)

Owner contract: [#96](https://github.com/sinsenti/TimeTrace/issues/96), first slice
[#97](https://github.com/sinsenti/TimeTrace/issues/97), expanded event shapes
[#98](https://github.com/sinsenti/TimeTrace/issues/98), recovery
[#99](https://github.com/sinsenti/TimeTrace/issues/99). The ordinary importer is optional;
Plans and Recorded Work roles default to disabled. See the additive #100 section below for
explicit opt-in destination setup and plan insertion; #103 below adds explicit native-work publication.
Ordinary import creates no native task, scheduled session,
recorded interval, association, or work credit. Native scheduling/recording needs no Google setup.
Existing original-plan, recurrence history and [reviewed Stop/recording](stop-calendar-backend-67.md)
contracts are unchanged.

The [current #102 v1 contract](#102-owner-approved-v1-exception-and-inbound-split-review) follows amended
[#96](https://github.com/sinsenti/TimeTrace/issues/96) and [#102](https://github.com/sinsenti/TimeTrace/issues/102):
This and following from TimeTrace is local-only; direct Google splits are deferred to
[#108](https://github.com/sinsenti/TimeTrace/issues/108), not a v1 blocker. Earlier #102 phase/checkpoint
incomplete/blocked wording and the original split execution plan below are historical. Their exact
source evidence, failures and unrun cells remain retained; they do not override the approved exception.
Independent review of the completed scoped implementation remains required.

For the browser workflow, see [Google Calendar in the React app](google-calendar-react.md).

## Daemon API

All routes are on the production `create_daemon_app`, prefixed `/google-calendar`:

| Operation | Contract |
| --- | --- |
| `GET /status` | `connected`, account `{id,email}`, actual `granted_scopes`, disabled `roles`, `paused`, display `window`, and cached per-calendar outcomes. No transport or token fields. |
| `POST /connection` | Begin installed-app consent; returns `authorization_url`. Requires locally configured OAuth client. |
| `GET /oauth/callback` | Loopback consent callback; checks state/expiry, exchanges the code once, returns public status. |
| `POST /connection/complete` | Equivalent explicit API completion with `{state,code}` from the loopback flow, not deprecated OOB/manual-copy consent. |
| `GET /calendars` | Discover provider-visible calendars, including shared/read-only sources; returns account and `calendars`. Newly discovered calendars are unselected. |
| `PUT /selection` | `{source_ids:[...]}` replaces selection using discovered source UUIDs belonging to the connected account. Deselect hides, not deletes. |
| `POST /sync` | Refresh selected sources, default 30 days back / 90 ahead. Returns source outcomes and a `run_id`; a concurrent call reuses that ID with `in_flight: true`, without another Google run. Read `/status` for outcomes. Error backoff applies to Sync now too. |
| `POST /pause` | Durably stop Google calls, including discovery/manual refresh, retaining cached data. Waits for any current run to finish before acknowledging. |
| `POST /resume` | Unpause and catch up now (retaining error backoff). |
| `POST /sources/{source_id}/retry` | Explicitly retry one selected source owned by the connected account, clearing its error deadline; no calls while paused. |
| `POST /disconnect` | Clear credentials and pending consent; preserve source selection, cached Google context and every native record. Connect again explicitly using the consent flow. A different account cannot see/select old-account sources. |
| `PUT /window` | `{days_back:30,days_ahead:90}`; back ≥0, ahead ≥1, sum ≤400. Invalidates coverage, not the incremental query identity; next refresh fills the new range. |
| `GET /events?start=…&end=…` | Cached timed/date-only imports overlapping offset-aware bounds (default same 30/90 window, maximum 400 days). No provider calls. |

Source identity is account subject + calendar ID; each imported event keeps a stable UUID and
provider event ID under that source. Two copies of one meeting on different calendars remain
separate. Responses include calendar names and UTC instants or exclusive date-only ranges,
never task assignment. `kind` distinguishes `google_timed_event` from `google_all_day_event`.
Timed rows have `start_time`/`end_time` and null `start_date`/`end_date`; date-only rows have
ISO dates and null timestamps. No midnight instants, durations, availability blocks or work
are manufactured. For date-only overlap, the API uses the dates as written in the request's
bounds, before UTC conversion: a midnight end excludes that date; a non-midnight end includes
that date. Request local midnight bounds to read a viewer's calendar days. The same date-only
row retains its dates in every viewer zone. Timed overlap still compares UTC instants.

The provider expands recurring events in the bounded request (`singleEvents=true`,
`showDeleted=true`), including exceptions. Each occurrence retains `recurring_event_id` and
its immutable `original_start_time` (UTC) or `original_start_date`, separately from its current
endpoints. Google event IDs are stable across moves; updating an occurrence retains its local
UUID. Source copies remain distinct, and cancellation tombstones need no current endpoints.
No Google rule is interpreted as native task recurrence. Native projections, overrides,
linked work, Stop reviews and operation receipts remain untouched. Provider text
is plain data (not HTML/instructions). Missing titles become `Busy`; unanswered invitations stay
visible, self-declined/canceled events do not. Event reads are separate from `/agenda`, native
session APIs, statistics and goals. Widening a read does **not** expand sync coverage: configure `/window`, then refresh.
The last completely fetched `coverage_start`/`coverage_end` are exposed per source.

Each calendar commits only a complete, validated page set, including a final `nextSyncToken`.
The cursor is bound to the source account/calendar and persisted initial `query_start`/`query_end`;
incremental requests keep `singleEvents`/`showDeleted` fixed and omit Google's forbidden time bounds.
Only explicit cancellation/decline removes an incremental row. A 410 resets through a complete bounded
snapshot; an incomplete/failed reset preserves events, cursor, coverage and last success.

Coverage advances independently from that initial cursor: when the rolling/configured window extends
beyond the last fetched bounds, fetch a complete bounded snapshot, then the incremental delta (newer
changes win), and commit both together. Missing events are removed only after a complete bounded/full
snapshot. All-day ranges, occurrence anchors and existing imported UUIDs retain their original semantics.

The daemon checks on startup, then every 15 seconds for sources due at the five-minute deadline. A
restart catches up immediately unless paused or backing off. Resume likewise catches up. Manual and
background runs share one process-local coordinator. This is a single local daemon, not a distributed
sync lease. Normal shutdown drains its current provider run before returning. Pause/disconnect serialize
with discovery/refresh, so no new call is issued after their acknowledgment; they do not cancel an
already-dispatched Google request. Per-source errors retain stale last-known data and last success,
with safe error/recovery codes and a persisted next-attempt deadline. Backoff starts at 60 seconds,
doubles to a one-hour cap, and is independent for each source. Explicit Retry overrides that deadline;
Reconnect means disconnect then fresh consent. Calendar discovery does not clear a stale import until
an event refresh succeeds. Cached reads never initiate Google traffic. Selection, progress, pause,
window and imports survive restart. Neither writable role is enabled and no write grant is needed.

## Authorization and privacy

The implementation requests only `calendar.readonly`, `openid`, and `email`, with PKCE S256,
a random state, a ten-minute local consent lifetime, offline access and explicit consent.
The client is the Google **Desktop app** installed-app type. The redirect is
`http://127.0.0.1:<configured daemon port>/google-calendar/oauth/callback`; the daemon must be
reachable there. Opening the returned Google URL is an explicit caller action, not server-side
browser automation. No real account or credential setup was performed for this ticket.

Local settings are `TIMETRACE_GOOGLE_CALENDAR_CLIENT_ID` and
`TIMETRACE_GOOGLE_CALENDAR_CLIENT_SECRET`. Do not commit them or place them in request URLs.
An initial exchange must actually grant calendar read access and return a refresh token;
partial consent is refused. Renewal retains the previously verified grant when Google omits
`scope`, checks a returned grant when supplied, and preserves/rotates the refresh token.
Status discloses actual grants, including broader pre-existing provider grants if returned;
this does **not** authorize any write. Read-only connection alone never authorizes a calendar write. The #100 section describes the
separately gated insertion path.

Credentials and pending PKCE material are encrypted at rest with the existing local Fernet
helper and DB-sibling `secret.key` (0600). Keep that key private alongside database backups;
this protects a DB-only copy, not an attacker who can read both the DB and its key. Never
return tokens, raw provider errors or validation input. The OAuth callback removes its query
from the ASGI scope before daemon access logging; Google responses are `no-store` and
`no-referrer`. External reverse proxies/client-side HTTP loggers must independently redact
callback URLs; they are outside the local daemon's protection.

## Ordinary import slice limits (#97–99)

No writable destination, publication, proposals, review UI, Calendar/Agenda UI or hosted service is
introduced. A connected account cannot be replaced through another connection attempt: disconnect
first. Native scheduling, association, Stop reviews, recorded history and accounting are unchanged.
No real-account authorization/renewal or OS sleep/resume integration is claimed; Resume is the explicit
API operation, and a daemon returning from suspension catches up on its next due poll.

## Verification and provider references

`tests/test_google_calendar_api.py` tests the production daemon lifecycle on migrated isolated
on-disk SQLite, deterministic time, and a fake Google HTTP transport behind the real read-only
adapter. `tests/test_google_calendar_migration.py` checks fresh/full-chain and copied synthetic
0020 upgrades, every existing table's data, foreign keys, ORM HTTP reads, encrypted storage,
key permissions and a second interpreter's restart reads. The #98 additions cover single/multi-day
exclusive date ranges in UTC−12/UTC+14, spring/fall DST, moved and canceled timed/date-only
occurrences, source copies, invalid-shape last-known preservation, and unchanged native recurrence,
linked work, original/current plans and a paused Stop review. The socket test exercises actual
local HTTP consent/read/refresh/move/cancellation with fake Google; restart reads retain all shapes.
Migration verification also upgrades a SQLite backup of synthetic 0021 data. Existing migration receipts now
expect head `0023_google_sync_progress`. Migration 0022 preserves every existing imported
UUID and timed interval while adding nullable date-only and occurrence fields. The legacy
`google_timed_event` table name remains for storage compatibility; the model is
`GoogleImportedEvent`. Downgrade refuses rather than discarding date-only or recurring context.

#99 adds paginated deltas, missing final cursor rejection, expired-cursor/incomplete-reset recovery,
independent coverage advancement, coalescing, configured bounds, per-source Retry/backoff, revoked
authorization, pause/resume/disconnect and cross-account isolation at the public HTTP seam. A
multi-interpreter lifecycle test proves persisted pause/cursor, startup catch-up and five-minute due
polling with controlled clock and accelerated scheduler. Migration 0023 is additive; a SQLite backup
of synthetic 0022 data checks every prior column, UUIDs, date/recurrence fields, defaults and FK integrity.
The existing socket receipt still exercises actual local HTTP with fake Google; no live Google calls
or native notification delivery are part of these checks.

Official Google references used for the protocol (not live-account validation):

- [Installed apps, loopback redirect, PKCE and token renewal](https://developers.google.com/identity/protocols/oauth2/native-app)
- [OpenID Connect and UserInfo account identity](https://developers.google.com/identity/openid-connect/openid-connect)
- [CalendarList.list](https://developers.google.com/workspace/calendar/api/v3/reference/calendarList/list)
- [Events.list bounds, pagination and recurrence parameters](https://developers.google.com/workspace/calendar/api/v3/reference/events/list)
- [Event resource dates, visibility, recurrence identity and cancellation fields](https://developers.google.com/workspace/calendar/api/v3/reference/events)

## Optional destinations and first safe publication (#100)

[#100](https://github.com/sinsenti/TimeTrace/issues/100) adds optional, independently enabled
`plans` and `recorded_work` destination roles. Ordinary import still works read-only with both
roles off. Recorded Work can be designated now, but work publication/proposals are **not enabled**
in this slice. Only insertion of eligible non-recurring native plans is supported. No frontend,
Google-origin native planning, update/delete transport, recurrence sync or hosted infrastructure
is introduced.

Setup uses the following additional production-daemon routes (same `/google-calendar` prefix):

| Operation | Contract |
| --- | --- |
| `GET /roles` | Connected account and enabled destination generations, including role, calendar name/ID and ownership/access status. Cached only. |
| `POST /roles/{role}/preview` | `{source_id}` must identify a discovered, non-stale owned calendar of the connected account, distinct from the other enabled role. Returns account/destination, sharing/broader-grant disclosure, actual scopes, `write_consent_required`, ten-minute single-use `preview_token`, eligible upcoming `plans` and `existing_links`. Maximum 500 eligible plans; past, recurring and already-linked plans are not selectable. |
| `POST /roles/{role}/consent` | `{source_id}` begins separate installed-app write consent for role setup. Adds `calendar.events.owned` to read/identity scopes. Completion uses the existing callback or `/connection/complete`; it verifies actual scopes, offline token and the **same account**, without enabling a role or sending an event. No Google calls while paused. |
| `PUT /roles/{role}` | `{preview_token,publish_plan_ids:[],consent:true}` explicitly confirms the destination and only the selected existing upcoming plans. A changed plan cohort, expired/used preview, wrong role/account, missing write grant or role collision refuses. Preview again after consent if necessary. Confirmation queues selected inserts atomically; it does not call Google. New eligible plans subsequently queue under this opt-in. |
| `DELETE /roles/{role}` | Disable only that role, leaving native records, Google events, other role and old write destinations untouched. Invalidates its unused previews. |
| `GET /publications` | Durable native-plan/event identities and destination/account/role, `pending`, `uncertain`, `saved` or `failure`, safe error code and saved ETag. No title/note/token payloads. Native plans are already saved locally in every state. |

`calendar.events.owned` permits Google event writes on **all owned calendars**, not just the
app-selected destinations. Setup discloses this and calendar-sharing exposure of titles, times
and notes. Every insertion checks the current verified grant, account, immutable authorization
generation, role and original calendar, then checks live owned-calendar access. Reader/writer-only,
ordinary, stale, other-account or other-role destinations cannot receive a write. Replacing or
disabling a role never redirects or reactivates its old intents. Disconnect disables both role
generations and consumes unused previews; reconnect requires fresh setup and does not replay old
writes. Existing linked plans cannot be republished to a replacement calendar in this slice;
the preview exposes their original links but rejects their IDs as a new publication selection.

Native plan creation (including task quick-add scheduling) stages a fixed publication intent in
its own transaction, with no Google dependency or extra commit. Past and native recurring plans
are excluded. `Sync now`, startup, due polling and Resume drain authorized intents under the
existing local coordinator, even when no ordinary source is selected. Pausing queues local plans
but makes no new Google calls. A plan that has elapsed before its first successful insertion is
not automatically uploaded; an uncertain send can still reconcile an already-existing copy.

The payload contains only a human-readable title (associated task name, otherwise **Scheduled
session**), typed time endpoints, existing plan notes, a client-selected event ID and an opaque
private publication marker. It does not include native task IDs, task descriptions, tags, ratings,
reviews or task links. A linked re-import is suppressed only for its exact account/calendar/event
identity; another source copy remains ordinary context. Import never creates a second native plan
or any work credit.

Migration `0024_google_publication` adds destination generations, setup previews and one unique
plan-publication identity with its immutable authorized payload. Event IDs are UUID hexadecimal
strings within Google's base32hex ID alphabet. Before POST, uncertainty is committed. Every
attempt first GETs that fixed event ID: a matching marker/content converges to saved; an absent
copy can retry the **same** ID; a different identity or changed event fails visibly without
update/delete/overwrite. HTTP 409 or a dropped acknowledgment remains uncertain and reconciles
before another insertion. Transient failures wait at least one minute. This is local-daemon,
idempotent identity/outcome recovery, not an exactly-once transport guarantee. Google-normalized
offsets/timeZone metadata are compared by instant, not raw JSON spelling.

Linked plan endpoint edits/extensions, removal, standalone Fit and Stop fit/split are explicitly
blocked until sync-aware review is available; disabling a destination does not discard its link
or bypass those guards. Reviewed **Save actual time** and explicit native recording/association
remain available, preserving original/current schedules and recording only actual approved work.
Task metadata edits are not Google event edits: the published title is a consent-time snapshot.
Provider moves/edits/deletions, recorded-work publication and cancellation/removal of sent or
uncertain writes are not accepted as supported actions here.

Verification adds `tests/test_google_calendar_publication.py` at the approved HTTP/real migrated
SQLite/fake-Google seam, including a lost-acknowledgment restart across two daemon interpreters,
role/account/grant/ownership isolation, initial-vs-new publication, past exclusion, replacement,
pause/disconnect, normalized instants, stale previews and #67 Stop protections. The migration
suite upgrades a consistent SQLite backup of synthetic 0023 data and compares every old table,
including native plans/history, imports/cursors, FTS and JSON. Real account consent, provider calls,
OS notification delivery and frontend acceptance are not part of these tests.

Additional official references consulted for #100:

- [Owned event scope and its account-wide extent](https://developers.google.com/workspace/calendar/api/auth)
- [Events.insert client IDs, authorization and sendUpdates](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert)


## Ordinary two-way Plans (#101)

[#101](https://github.com/sinsenti/TimeTrace/issues/101) extends only the **Plans** role to
ordinary non-recurring timed events. Read-only import remains separate and creates no plans;
only explicit destination confirmation enables Google-origin plan creation. Recurrence sync,
Recorded Work publication/proposals, notifications and frontend work remain separate tickets.

An event created in the enabled Plans calendar becomes a taskless scheduled session with its own
plain-text `title` and existing plan `notes`. Neither title/time matching nor Google private
properties infer a task. Explicit native `PUT /scheduled-sessions/{id}` can assign `task_id` when
there is no linked work/unfinished timer. It does not rename the task or change the Google title.
Assignment alone is allowed on past plans too. Plan creation also accepts optional `title`;
recorded-work creation does not acquire that field.

`PUT /scheduled-sessions/{id}` retains required `start_time`, `end_time`, `expected_revision` and
adds optional `title`/`notes` for one persisted plan (`only_this`). Omitted metadata is preserved.
Ordinary future changes without linked timers/work queue as `update_pending`; uncertain initial
inserts or updates must reconcile first. Google-created plans keep Original fields equal to current
endpoints on both local and inbound moves, including before upload. Native-created plans retain
their immutable originals. Task metadata edits do not become Google event edits.

Sync now, startup/resume and five-minute destination polling discover new Google plans within the
configured bounded display window. Every existing link is also checked directly, including plans
moved out of that window. The dedicated destination has independent cached `last_success`,
`next_attempt` and safe `error_code` in `GET /roles`; failures back off at least one minute. New-plan
page sets must complete before native creation. Missing list entries are never deletion evidence:
a linked deletion is observed by its exact event identity, with current ownership verified.
Source copies and account/destination generations remain separate. Replacing or disabling a role
leaves old events and unsent edits/removals bound to the old disabled generation. Re-enabling needs
a fresh preview/confirmation and does not reactivate or redirect those old intents.

The last agreed provider field values are the three-way merge base. Title, plan note and the
start/end **pair** merge independently; concurrent competing changes to one field require review.
Unrelated changes survive either choice. Deletion also reviews provider version-only edits and
not-yet-reconciled local task assignment, even when the synced text/time fields match.
Conditional PATCH/DELETE use Google's observed ETag
(`If-Match`), never unconditional replacement. Uncertainty is saved before transport; retries and
restarts GET the same identity first. A dropped acknowledgment converges without a second plan,
second event or repeated native recording. HTTP 410 on an individual event means Gone, separately
from expired collection cursors. Status adds `origin`, `review_required`, `update_pending`,
`update_uncertain`, `delete_pending`, `delete_uncertain`, `review`, `removed` and `detached` states.

Additional production-daemon operations (under `/google-calendar`):

| Operation | Contract |
| --- | --- |
| `GET /plan-reviews` | Cached account-scoped reviews with both field versions, field names, native plan, linked work, unfinished timers, disclosure and `consent_token`. No Google calls or mutations. |
| `POST /plan-reviews/{id}` | `{consent_token,choice:"local"|"google",consent:true}` re-reads Google and native dependencies; stale changes return409 `google_review_stale`. Resolve competing fields while preserving unrelated ones. |
| `POST /plans/{id}/edit-preview` | A normal `ScheduledSessionUpdate` previews a sync-aware local edit without changing native records or Google. Returns proposed/current fields, linked-work/timer context, disclosure and bound consent. Use this for past plans or linked work rather than bypassing native guards. Task assignment is separate. |
| `POST /plans/{id}/edit` | `{edit:<same update>,consent_token,consent:true}` applies only the reviewed plan and its original Plans copy. Changed plan/provider/dependencies need a new preview; unfinished associated timers must finish first. Native work remains intact even if sending the approved edit becomes uncertain. |

Past plans, linked work/timers, deletion-versus-edit, timed-to-all-day or recurring conversion,
and moves to the enabled Recorded Work destination require review. Unfinished timers are never
stopped, detached or mutated by sync; applying schedule changes/removal waits for their resolution.
A role/kind conversion is not converted into native work or an all-day scheduled session: the
caller can explicitly keep the local plan and detach sync, or restore the supported Google shape
and refresh. For deletion-versus-edit, keeping the remaining copy explicitly detaches rather than
recreating a deleted copy. Selecting Google deletion removes only the native schedule and detaches
saved linked work, retaining its task/times/entry notes and credit. No task is renamed or created.

Native removal uses the existing #67 **Remove schedule** preview/commit and receipt protocol.
The preview adds `google_effect` with account, original calendar/event and explicit linked-copy
removal disclosure; that effect is part of the consent manifest. Confirmation saves plan-only
removal plus a destination-bound pending deletion. Native work is preserved and no Recorded Work
event is touched. A saved, error-free work publication permits only plan-association detachment:
work identity, task, interval, entry note, credit and its Google payload/link stay unchanged. Pending
or uncertain work sends, outstanding publication previews, overlapping pending Google proposals,
and accepted native operations block detachment. Actual work edits/corrections/deletions retain
the separate Work guards. Uncertain sends must reconcile before removal, and unfinished-timer, ratings,
AI restoration, recurrence and accepted-operation guards still apply. Linked Delete everything,
Fit/Squeeze and Stop Fit/Split remain blocked; reviewed Stop **Save actual time** is unchanged.
After explicit detachment, removal instead discloses preservation of the Google copy.

Migration `0027_google_plan_sync` adds nullable plan title, origin/review state and destination
polling metadata without changing prior columns, UUIDs, originals, work, FTS, receipts or audit
history. Provider identity uniqueness is destination + event (not globally event ID). Startup
requires the full new migration chain. Downgrade refuses any linked sync history or non-null plan
title; empty synthetic installations can downgrade safely for native recovery regression tests.

`tests/test_google_calendar_plan_sync.py` verifies the production-daemon API on migrated on-disk
SQLite with fake Google, including independent edits/conflicts, explicit task assignment,
Original distinctions, history/unfinished-timer protection, stale consent, role/kind changes,
removal, destination replacement, and real daemon-interpreter restart after lost PATCH and DELETE
acknowledgments. The migration suite checks fresh and copied synthetic 0026 upgrades, prior column
preservation and foreign-key integrity. A copied pre-title accepted Stop intent also recovers
without rewriting its approval hash or source evidence; only the new nullable title default is
normalized by snapshot guards. Detached provider copies can appear as ordinary selected context.
No live account/provider, native notification delivery or
frontend acceptance is claimed.

Official references for this slice:

- [ETags, If-Match and 412 preconditions](https://developers.google.com/workspace/calendar/api/guides/version-resources)
- [Events.patch](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch)
- [Events.delete](https://developers.google.com/workspace/calendar/api/v3/reference/events/delete)

## Explicit local recording and Recorded Work publication (#103)

[#103](https://github.com/sinsenti/TimeTrace/issues/103) adds publication of **existing explicit
recorded intervals**, including reviewed Timer v2 and manual entries. Merely ending a plan, stopping
a timer, saving manual work or enabling Recorded Work never publishes it. Google-only events remain
context, never automatically approved work. No frontend or proposal/approval implementation is added.

Local-only recording continues through the [#67 preview/receipt contract](stop-calendar-backend-67.md).
Use `/recorded-work/preview` with explicit actual endpoints, task and optional same-task plan/revision.
Its `existing_work` and `duplicate_warning` offer existing timer/linked/overlapping entries; publish
that entry instead of creating a second one. Recording again requires the existing explicit overlap
acknowledgement. All original/current schedules, provenance, native totals and goal bases remain intact.
Native recording requires no Google account or available transport.

Additional production-daemon operations, all under `/google-calendar`:

| Operation | Contract |
| --- | --- |
| `POST /plans/{plan_id}/skip` | `{expected_revision}` for a persisted past plan. Returns `{skipped:true,persisted:false,plan_id}`. No work, publication, schedule/history mutation or persisted dismissal. |
| `POST /recorded-work/{work_id}/preview` | `{title?:null}` previews native title, times, existing entry note, revision and the current Recorded Work account/destination generation. Task title takes precedence; taskless work defaults to editable **Recorded work**. Returns a ten-minute `preview_token`. No provider calls. |
| `POST /recorded-work/{work_id}/publish` | `{preview_token,consent:true}` queues the exact observed existing entry. Changed work/title/destination, expired preview or missing write grant requires fresh review. Exact confirmation replay returns the same publication. |
| `POST /record-and-publish` | Existing reviewed `/recorded-work` fields including required `operation_id` and native `consent_token`, plus `publication_destination_id`, `publication_consent:true`, optional `publication_title`. Save native work/receipt **first**, then queue its publication, never send during the request. Response `{work,publication,publication_error}` always identifies successful native saving even if disconnected/setup unavailable. Read `GET /operations/recorded-work:{operation_id}` after a lost response; publication list identifies any queued intent. Exact defensive replay reuses the same work; changed publication choice under that operation ID refuses. |
| `POST /publications/{publication_id}/cancel` | Cancels only a never-dispatched work insert (`pending`), idempotently retaining native work/credit. `uncertain`, sent or conflicting outcomes refuse with `google_outcome_reconciliation_required`; Sync reconciles first. Removing an existing Google copy belongs to the later removal slice. |

`GET /publications` now includes work entries with `work_id` rather than `plan_id`; the remaining
account/destination/event/state fields are unchanged and contain no title or note. Canceled entries
remain `canceled` and cannot be silently republished. Pause, disable/replace, read-only renewed grants,
ownership loss and disconnect retain the #100 safety boundaries. A new destination generation never
adopts an old pending write. A canceled unsent entry can again be edited/deleted locally.

Sync/startup/Resume use the existing fixed-ID/opaque-marker reconciliation path for authorized work
inserts. There is no past-plan first-send restriction on explicitly published actual work. After a
lost Google acknowledgement, the durable `uncertain` state must reconcile before another insert of
that **same event ID** or any cancellation promise. Native credit is available throughout outages.
Re-import suppresses only the exact linked account/calendar/event copy; it never records work again.
Removing a Google copy does not remove local credit or automatically republish the saved link.

Pending/saved/uncertain/conflicting work links temporarily refuse native note edits, corrections,
assignment, deletion and task/plan removal that would change linked work. These are explicit
`google_work_mutation_unsupported`/plan-removal guards pending sync-aware actions in #106, not silent
updates or partial history changes. Unrelated work and ordinary native recording remain usable.
Task-title metadata changes do not modify the consent-time event snapshot.

Migration `0025_google_work_publication` adds one unique work identity and immutable authorized
payload without changing existing tables or reclassifying historical work. Verification in
`tests/test_google_calendar_work_publication.py` covers standalone and reviewed timer publication,
local-first offline save, duplicate acknowledgement, explicit consent, generation/grant/account
isolation, cancellation, real-daemon lifecycle restart with fake Google accepting then losing an
acknowledgement, re-import and native total preservation. Migration tests boot fresh/full-chain and
copied synthetic 0024 data, comparing every old table and foreign keys. No real Google credentials,
account calls or native notification delivery are used; real-provider follow-up remains unverified.

## Review Google-origin work (#104)

[#104](https://github.com/sinsenti/TimeTrace/issues/104) enables **individual** approval/decline
of new entries on the designated Recorded Work calendar. Native work publication remains the
separate #103 operation. This slice does not add batch approval, overlap reconciliation, two-way
work edits, or a frontend.

Additional routes under `/google-calendar`:

| Operation | Contract |
| --- | --- |
| `GET /work-proposals` | Cached durable `batches` containing proposal UUID, Google event ID, title, entry note, endpoints, state and approved `recorded_work_id`; `status` identifies the destination generation and last success/error/retry deadline. Resolve account/calendar names with `/roles`. No Google calls or work credit. |
| `PUT /work-review/start` | Explicit `{start_time}` with timezone offset, no later than destination activation. Opt into earlier work by its start instant; next complete refresh includes that cohort. This never approves work. |
| `POST /work-proposals/{id}/preview` | Return `preview_token`, exact interval/duration, existing-work IDs, overlapping proposal IDs and explanatory `blocked` codes. No timer reconciliation or native writes. |
| `POST /work-proposals/{id}/approve` | `{preview_token}` explicitly approves one unchanged eligible entry. Reobserve Google, then recheck proposal/conflicts under timer-before-SQLite locks. Atomically stage one taskless, unassociated manual recorded interval through `SessionService` and its durable source link. Replay returns the same work UUID, even after restart; it never recreates deleted native work. |
| `POST /work-proposals/{id}/decline` | Same preview payload, but no native work and no Google write. A declined entry stays declined through metadata-only changes, deletion and unchanged restoration. A material title/note/interval/recurrence change requires new review. |

Discovery uses an **independent unbounded incremental query**, not ordinary display coverage:
`singleEvents=false`, `showDeleted=true`, paginated to a final sync token. This finds newly
added backdated events, including catch-up after pause/offline operation. A complete first
snapshot records old identities as hidden baseline entries rather than offering a backlog;
provider creation instants since destination activation admit entries added before that first
snapshot. Explicit earlier-start admits older entries. After the baseline, a new identity is
eligible regardless of its original creation timestamp. A copied/moved event with an old creation
timestamp arriving before the first snapshot cannot be distinguished from a preexisting entry;
use earlier-start to include it. Every replacement has a new baseline; old-generation proposals
and actions are not silently reauthorized. Existing #100 destinations initialize their baseline
at their first #104 refresh, without migration-time publication or recording.

Page failure preserves the prior complete proposal set/cursor. Expired cursors use a complete
reset; baseline identities and declined decisions survive. Sync now, startup, five-minute polling
and Resume share the existing coordinator; work discovery runs even when ordinary sources are
unselected. Failures use persisted bounded backoff (60 seconds up to one hour); Sync now retries
when due. No Google calls are made while paused, including approval with expired credentials.

Date-only entries and published echoes are excluded. Recurring timed candidates remain visible
but explicitly blocked, not expanded into manufactured historical work. Approval also refuses
future ends, overlapping native/legacy work, other pending proposals, overlapping running/paused
buffers or unresolved idle gaps, pending timer reconciliation, and stale/unavailable Google state.
Resolve or decline conflicting entries and preview again; individual reuse/correction/distinct-
activity reconciliation belongs to the next slice. No title/time matching assigns a task or plan.

A changed or deleted remote event invalidates approval even before the next poll. Deleted
unapproved proposals disappear. Accepted native history is never edited/deleted/re-recorded by
later Google changes or deletions; those changes need the later linked-work review capability.
The read response, stable proposal and shared saved work-publication link retain the approved
source identity and title, preventing a second upload of that already-existing Google copy.
Native #103 linked-work guards remain in force. Meanwhile,
the native entry note contains only the existing Google description. Titles are not copied into
private task metadata, and no task, scheduled session, timer or original plan is altered.

Migration `0026_google_work_review` adds only destination-bound discovery state and uniquely
source/event-bound proposals/decisions. Existing tables and history remain unchanged. Startup
requires this revision. Downgrade refuses when review history exists. Fresh-chain and copied
synthetic 0025 upgrades verify all old rows, foreign keys and ORM-backed HTTP reads.
`tests/test_google_work_review.py` exercises these contracts at the approved production HTTP /
real migrated SQLite / fake-Google seam, including pre/post-approval analytics and a three-
interpreter daemon restart/replay. No real Google account, native notification delivery or
personal database is used or certified.


## Explicit overlap decisions and selected approval (#105)

[#105](https://github.com/sinsenti/TimeTrace/issues/105) extends individual review, without
inferring activity identity from matching titles, times or tasks. Preview now includes saved
work endpoints/notes/revisions/associations, overlapping proposals with their observed content,
and overlapping unfinished timers with state and unsaved intervals. The timer remains untouched.

Individual `POST /work-proposals/{id}/preview` accepts an optional decision body. Send the **same**
decision with `preview_token` to `/approve` (or `/decline`):

- `{action:"new"}` (default, including omitted body) retains conflict-free-only approval.
- `{action:"distinct_activity"}` explicitly acknowledges overlapping saved work/proposals as
  separate activities and records one new taskless interval under existing accounting rules.
- `{action:"reuse",reuse_work_id:"…"}` keeps one explicitly selected native recorded interval
  unchanged and resolves the proposal against it. No task assignment, association, note or time
  changes are inferred. Legacy uncertain rows cannot be reused. If no Google copy exists, the
  existing event is linked, with no insert or duplicate native record.
- When that native interval already has a saved Google copy, reuse requires an explicit
  `link_choice:"keep_native_copy"` or `"use_proposal_copy"`. The first retains the native entry's
  active Google link; the second switches that link to the proposal's event. Both Google events
  remain untouched. The unselected identity stays durably reviewed as the same activity, including
  subsequent source edits/re-imports, and cannot manufacture another native record. Exactly one
  active publication identity remains. The preview exposes `existing_publication`.

Reuse across destination generations/accounts is refused rather than redirecting an old identity.
Pending/uncertain/failed publications must resolve first; no cancellation promise bypasses that
boundary. A canceled, never-dispatched publication can be replaced with the approved inbound link
only within its original destination generation. Unfinished overlapping timers, pending timer
reconciliation, future-ended or recurring proposals and unavailable Google state remain blockers
for **every** choice. Batch actions cannot acknowledge overlaps on behalf of individual entries.

To **correct** the native entry for the same activity, use the existing signed
`/recorded-work/{id}/correction-preview` and `/correction` receipt flow first, then obtain a fresh
Google proposal preview with explicit reuse. Preview supplies `correction_resource`; correction
alone never approves the proposal. Corrected times, notes, task and singular plan association are
preserved on reuse. Existing linked-work/history/pending-operation guards remain in force;
correction of an already published entry still requires the later sync-aware edit capability.

Additional routes (same `/google-calendar` prefix):

| Operation | Contract |
| --- | --- |
| `POST /work-proposals/preview` | `{proposal_ids:[…]}` selects 1–100 unique entries across batches. Returns ordered `items` with individual preview tokens/blockers, summed `duration_seconds` and conflict-free `eligible_duration_seconds`. Read-only, no Google calls. Overlapping durations are sums, not elapsed coverage. |
| `POST /work-proposals/approve` | `{items:[{proposal_id,preview_token},…]}` approves only still-valid conflict-free entries. Each success commits independently. Ordered outcomes are `approved` (with work UUID), `stale`, `conflicting`, `not_found` or `unavailable`, with safe codes where applicable. Overlaps need individual review; duplicate selections reject before any mutation. |

Each selected item is reobserved at Google and rechecked under the timer-before-SQLite locks.
The preview binds source revision/content, overlapping proposal revisions, saved work, selected
native link, decision and timer context. Changes require fresh review. Exact successful approval
replay returns its existing work UUID without provider calls, even while paused or after restart;
it neither repeats work nor approves an unseen source revision. Changed decisions cannot reuse
that success token. A batch retry recovers prior successes and separately reports remaining items.
A missing/changed/deleted entry never turns a valid partial batch into silent all-or-nothing replay.

No schema change, Google write/update/delete transport, frontend or hosted service is introduced.
`tests/test_google_work_overlap.py` verifies distinct activity, signed correction then reuse,
keep/switch choices, pending/canceled/generation guards, unfinished timer deferral/resolution,
mixed-result batches and retries, native analytics and goal totals, and a two-interpreter daemon
restart retaining a switched native-published source identity. It uses only the approved production
HTTP / migrated isolated SQLite / fake-Google seam. Real Google authorization/provider behavior and
frontend acceptance are not certified by these checks.


## Linked Recorded Work review and removal (#106)

[#106](https://github.com/sinsenti/TimeTrace/issues/106) completes the lifecycle of an already
published or individually approved Google-origin recorded interval. Google changes never mutate
native work or totals without a fresh explicit review. The generic linked-work note, correction,
assignment and deletion guards remain: use the sync-aware API below rather than bypassing them.
After a Google-only removal, ordinary native edits are allowed and never republish the entry.
There is no frontend, new task association policy, recurrence rewriting or hosted infrastructure.

Additional production-daemon routes (under `/google-calendar`):

| Operation | Contract |
| --- | --- |
| `POST /publications/{id}/review-preview` | `{action,changes?:{},origin?:"sync"}`. Actions: `edit`, `use_google`, `keep_local`, `remove_google`, `delete_work`. Changes accept only `title`, `notes`, `start_time`, `end_time`; time changes require offsets and a positive, ended interval. Returns ten-minute `preview_token`, `local`, `google`, `baseline`, `desired`, `conflicts`, `blocked`, `effects`, `native_deleted`, `cached_google`, and `default_action`. No native edit or outgoing mutation. |
| `POST /publications/{id}/review` | `{preview_token,consent:true}` confirms the exact observed work, destination generation, Google version, dependencies and action. A changed preview returns `409 google_work_preview_stale`; blocked shapes/conflicts return `409 google_work_blocked`. The consumed preview is a durable before/desired/result receipt: exact replay returns its original result, including after native deletion or restart. |

`edit` saves only explicitly reviewed native changes and queues PATCH fields for the **same** event.
Other Google fields, attendees and metadata are never replaced by a full event PUT. A same-field
conflict blocks Edit. Re-preview with `keep_local` or `use_google` (and the proposed `changes`, if
resolving an uncommitted edit): these choose competing fields while retaining unrelated local and
Google changes. Google-only title/note/time changes are accepted only through that explicit review;
titles are block-local link metadata, never task renames. The preview shows the exact merged desired
native values before consent. Task, plan association, provenance, timer identities, tags, ratings,
original/current schedules and existing operation/correction snapshots remain unchanged. Time
revisions stage through `SessionService` and append correction lineage; no second work row is made.
Overlapping unfinished timer buffers defer time revision without modifying the timer. Pending native
correction/assignment recovery and unsupported recurrence references remain guarded.

A missing/canceled Google copy becomes a durable `removed` tombstone: native work and credit remain,
and no background path inserts another copy. `remove_google` explicitly removes only the copy.
`delete_work` explicitly deletes exactly that native row (and its native ratings under the existing
deletion contract), then queues removal of its linked copy; immutable history/receipts remain.
`default_action` is `remove_google` for sync actions and `delete_work` **only** when the caller declares
`origin:"native_delete"`. The action is still required and neither default bypasses explicit consent.
A Google version change before DELETE stops removal for fresh review. If native deletion already
succeeded, the preview reports `native_deleted:true`; review `remove_google` for the remaining copy,
never recreate native work to retry its deletion.

Publication reads expose `review`, `pending_update`/`uncertain_update`,
`pending_remove`/`uncertain_remove`, `pending_delete`/`uncertain_delete`, `removed`, and `deleted`,
alongside earlier insert states and safe error codes. Writes are destination-generation/account/role
bound and recheck the actual grant and live calendar ownership. PATCH and DELETE use `If-Match`.
Uncertainty is durable **before** dispatch. Retry/restart GETs the fixed event first: a matching
accepted PATCH or an absent deleted event resolves without replaying the mutation. Concurrent
same-field changes need review; a remote deletion never triggers re-insertion. A sent/uncertain or
outstanding mutation must reconcile before another edit/removal can replace its intent.

Native reviewed edits/removal can queue from last-known Google state while paused or unavailable
(`cached_google:true`), with zero Google calls while paused. Accepting a Google version requires a
fresh online observation. Resume reconciles conflicts before sending the already-consented fields.
Startup, five-minute due polling and Sync now use the shared coordinator; failed links retain safe
errors and a one-minute retry deadline independently. Disabling/replacing a role or disconnecting
never redirects or reauthorizes an old intent, and another account cannot read its actions.

Migration `0028_google_work_lifecycle` follows `0027_google_plan_sync`, adds nullable review/intent
columns only, and lazily initializes old saved links without rewriting existing native work.
`tests/test_google_work_lifecycle.py` verifies both source directions, consent, three-way field
merges, history, removals, uncertainty, paused edits, role/account isolation and real-interpreter
restart recovery through the approved production HTTP / real SQLite / fake-Google seam.
The migration suite upgrades fresh databases and a consistent synthetic 0027 backup, comparing every
old column/row and foreign keys. No native desktop delivery, personal database, real Google account,
credentials or real provider calls are used. Real-provider follow-up remains unverified.

Narrow official protocol references for this slice:

- [Events.patch field-preserving semantics](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch)
- [Events.delete empty successful response](https://developers.google.com/workspace/calendar/api/v3/reference/events/delete)
- [Conditional modification and 412 preconditions](https://developers.google.com/workspace/calendar/api/guides/version-resources)
## Incomplete #102 checkpoint: single recurring occurrences

**Not a completed implementation of [#102](https://github.com/sinsenti/TimeTrace/issues/102),
not integrated, and not ready to merge.** This checkpoint preserves the tested single-occurrence
path while broad scopes and their recovery protocol remain outstanding. Existing sections above
continue to describe the integrated backend. No frontend or real-account verification is included.

The production daemon adds `/google-calendar/recurring-plans` cached range reads, defaulting to
the configured display window. Provider-expanded occurrences have account/destination/event/master
identity, a stable original anchor, current endpoints (or exclusive dates), title/plan note,
`native_plan_id`, `local_only` and `read_only_reason`. They are provider-backed projections, not
native rows or tasks, and have no work credit. Reads never contact Google or capture a plan.
Unsupported shapes remain visible read-only. Editable shapes are timed instances of one DAILY,
WEEKLY, MONTHLY or YEARLY RRULE with named, valid timezones and an immutable offset-aware anchor.
Additional RDATE/EXDATE rules, subdaily frequencies, date-only recurrence and unavailable masters
are not approximated. Google performs expansion; TimeTrace does not interpret a Google master
as a native task rule. Confirmed instance tombstones need no endpoints or recurrence metadata.

Additional routes use the cached occurrence UUID as `{id}`:

| Operation | Checkpoint contract |
| --- | --- |
| `POST /recurring-plans/{id}/capture-preview` | `{native_occurrence_id?:null,expected_projection_revision?:null}`. Preview one future occurrence without mutation. Optional native identity is an explicit choice, never inferred by text/time. |
| `POST /recurring-plans/{id}/capture` | Same fields plus `{consent_token,consent:true}`. Reobserve Google and native dependencies; capture exactly one taskless native schedule, or one explicitly selected native `virt:` occurrence through the existing capture funnel. Replay uses its retained native identity, never another plan. |
| `POST /recurring-plans/{id}/edit-preview` | `{edit:<ScheduledSessionUpdate>,scope:"only_this",propagation:"both"|"local_only"}`. Scope and propagation are independent fields; default is only-this/both. Preview local schedule/title/notes and linked timer/work context without a provider call. No task reassignment here. |
| `POST /recurring-plans/{id}/edit` | Same fields plus bound consent. Save the one native edit and either queue its original Plans copy or retain an explicit local-only exception. Unfinished timers and accepted-operation guards refuse before mutation. Native work is never changed. |
| `POST /recurring-plans/{id}/use-google-preview` | Freshly observe both versions before replacing a local-only exception. No native mutation. |
| `POST /recurring-plans/{id}/use-google` | `{consent_token,consent:true}`. Reobserve exact provider/native/dependency versions, explicitly replace only that exception and resume two-way sync. A cancellation removes only its schedule under #67 guards. |

Once captured, routine future moves and safe one-occurrence title/note edits use #101's existing
three-way merge, conditional ETags, history reviews and durable pending/uncertain states. A native
capture retains native Original endpoints and the existing native recurrence anchor. A Google-only
capture remains taskless and follows current endpoints as Original=current. Existing native skips
and overrides are not re-generated. A master material change or instance-anchor/kind change is
reviewed rather than silently applied to a captured plan.

A local-only edit can be saved while paused with zero provider calls. Polling never uploads or
silently overwrites it. Switching back to `both` is refused until explicit **Use Google version**
preview/confirmation. #67 Remove schedule discloses preservation of the Google copy for local-only
exceptions, stages no Google deletion, and retains native history/skip semantics. Disabling or
replacing Plans never reauthorizes an old occurrence in another role or destination generation.

### Remaining behavior matrix and continuation seams

| Scope / capability | Both | Local only |
| --- | --- | --- |
| One captured occurrence: title, note, endpoints | Implemented checkpoint | Implemented checkpoint |
| This and following | **Missing**; fail closed | **Missing**; fail closed |
| All events | **Missing**; fail closed | **Missing**; fail closed |
| Native recurring-series initial/new publication | **Missing** | Native non-sync behavior unchanged |
| Google taskless projections through native `/agenda`/typed range boundary | **Missing**; separate provider-backed range API only | Same limitation |
| Accept/reconcile a broad Google master change | **Missing**; review/read-only only | Explicit resumption refuses broad master changes |

`following`/`all` requests currently return409 `google_recurrence_scope_unsupported` without fan-out
or native/provider mutation. This is an unresolved acceptance gap, not an assertion that those
approved scopes are generally unsupported by Google. Continue with bounded anchor-keyed overlays,
not one override per projected occurrence. Keep existing exceptions and captured Originals intact.
The Google following operation needs a complete safe eligibility scan, conditional truncation and
fixed-identity insertion with durable intent for both legs; prove recovery after losing either
acknowledgment. Never truncate when affected exceptions/history/protection cannot be preserved.
Extend the existing native read/capture boundaries for provider-backed taskless projections without
manufacturing tasks, historical native rows or work. Also verify missing/master-only cancellation
snapshots, source-staleness behavior, DST, cross-account reconnect, and recurring-specific lost-ACK
recovery beyond the inherited ordinary #101 cases.

### Temporary schema ancestry and actual verification

`0029_google_plan_occurrences` adds only cached context/local-only policy. **Its current parent
`0027_google_plan_sync` is provisional development ancestry.** #106 owns reserved `0028` elsewhere.
Before any integration, merge verified #106, reparent 0029 onto its actual 0028 revision, update
`MINIMUM_SCHEMA_REVISION` and all final-head fixtures, and rerun fresh/copied synthetic migrations,
missing-installation guards and the final full suite. Do not combine parallel migration heads.
The checkpoint's new migration tests intentionally verify only the temporary 0027→0029 chain;
they do not establish the future 0028→0029 upgrade.

Actual checkpoint checks:

- TDD failures were observed before the new read/capture/edit/resume/tombstone/removal/date contracts;
  focused Google suites passed **88 tests** before the final date-only case was added.
- Fresh full-chain and SQLite-backup synthetic 0027 upgrades passed **2 new migration tests**,
  comparing every old table/column, FTS, links, originals, history/JSON and foreign-key integrity.
- Pre-#105-merge `python -P -m pytest -q -n 2 --dist=worksteal tests/` with normal idle defaults and native
  sends disabled: **1470 passed, 19 failed, 2043 warnings** (667.83s). Every failure stopped at an
  existing final-head assertion expecting 0027 instead of the provisional 0029. These are checkpoint-
  introduced failures, not pre-existing failures or a green full suite; final-head fixtures were
  deliberately not finalized before 0028. Later assertions in those failed tests remain unverified.
  The passing set includes all **19 recurrence API cases**, **2 new migration cases**, and native
  association/history/Stop/timer regression suites. The restart case uses three actual daemon
  interpreters on the same private SQLite and timer files, with fake Google only.
- Merged latest integration `b11ba9d8` (#105) into this writer branch, retaining both documentation
  sections and all upstream source. Post-merge recurrence, new migration, ordinary Plans and
  overlap-review suites passed **58 tests / 160 warnings** (93.80s). The full suite was not repeated
  after that merge; final full-suite acceptance remains blocked on the behavior/migration gaps above.
- Scoped Ruff check/format and whitespace checks passed. No frontend/native-browser, real Google,
  OS notification delivery, deployment or final integration acceptance is claimed.

Provider protocol reference: [Google recurring events](https://developers.google.com/workspace/calendar/api/guides/recurringevents)
(instance identity, original anchors and the two-request following split). No account API was used.


## #102 continuation checkpoint: verified ancestry and native cached reads

**Still blocked/incomplete for #102; not an acceptance or integration recommendation.**
The single-occurrence checkpoint above is retained as history. This continuation merged exact
checkpoint `6a9b8509b932ae6e12702c0d421190508a211cdd` into a fresh writer based on verified #106
integration `c66a8a27`. Both appended contracts were retained. The historical provisional-parent
and native-read limitations above are superseded by the following changes only:

- `0029_google_plan_occurrences` now follows verified `0028_google_work_lifecycle`, itself after
  #101's `0027_google_plan_sync`. The minimum startup revision and final-head fixtures now require
  0029. Fresh `upgrade head` proves a single head. A consistent synthetic 0028 SQLite backup upgrades
  to 0029 without altering any old table/column/row, including non-null #106 review/uncertain-intent
  fields; foreign keys and production-daemon boot/read checks pass. No integrated migration is
  renumbered, and no schema head is stamped away.
- `SessionService`'s shared bounded planning funnel (`/agenda`, typed planning/review consumers)
  now includes cached taskless timed Google occurrences without provider calls or native creation.
  `AgendaProviderPlanRead` identifies these as `provider_backed:true`, `is_virtual:true`,
  `kind:"scheduled_session"`, with `gplan:<cached-occurrence-uuid>` identity, stable occurrence anchor,
  current endpoints as Original=current, title/plan note, destination/account/calendar identity,
  enabled/stale status, read-only reason and `capture_occurrence_id`. Date-only ranges remain in
  the dedicated Google read API, never invented timed plans. Cancellations disappear from timed
  reads. Only the connected account's uncaptured cached occurrences are included.
- `GET /scheduled-sessions/{gplan:id}` reads the same cached projection. Explicit consent-bound
  `/google-calendar/recurring-plans/{capture_occurrence_id}/capture` remains the mutation boundary.
  Once captured, the shared read emits only its existing native plan, not a second Google projection.
  Native Extension rejects an uncaptured provider projection with409
  `google_occurrence_capture_required`; a provider projection cannot masquerade as a native `virt:`
  anchor during capture. No task, work, original-history row or recurrence exception is created by
  these reads. Generic native removal/update does not acquire authority over the provider event.

No all/following overlay, native recurring-series publication, broad master-change resolution or
following-to-Google split was delivered in this continuation. Current blanket scope rejection is
an **unresolved gap**, not a supported-scope policy. The supervisor authorized preserving a blocked
checkpoint rather than sending an unsafe split based on a bounded occurrence cache.

### Concrete remaining sequence (same approved scope, not a new design approval)

1. **Local all/following overlays — independently implementable before Google split I/O.**
   Start at `GooglePlanRecurrenceService.edit_snapshot/edit_preview/edit` and the independent
   `scope`/`propagation` fields in `routers/google_calendar.py`. Add bounded, anchor-keyed durable
   series edit context to the #102 representation, not one exception/native plan per projected
   slot. Compose it in `planning_occurrences`, `SessionService._planning_plans` and the explicit
   capture funnel. For native-backed series use `RecurrenceService` original anchors/skips/overrides;
   do not edit `Task` metadata/RRULE, clone tasks or manufacture native history. Select following by
   immutable original anchor, not moved display time. Revalidate captured native revisions,
   correction/Stop/unfinished-timer dependencies and existing exceptions in consent previews.
   Keep local-only overlays out of #101's send/overwrite path; replacing one needs a fresh explicit
   Use Google preview with the precise scope/effects. Define overlay composition and original
   comparison through these approved boundaries before wiring broad writes.
   Required public-seam tests: all/following × local-only; selected/moved anchor cutoffs; overlapping
   overlays; skips and overrides; later uncached-window reads/captures; no read-time native writes;
   unchanged tasks, native originals, recorded work, totals and other timers; paused zero-call edits;
   stale consent and pending #67 operations; real-interpreter persistence and explicit resumption.
   This can land without authorizing either provider split leg.
2. **Native series publication and reviewed master operations — independent of following split.**
   `GooglePublicationService.plans`, `stage_plan`, `send_pending` and
   `stage_new_plan_publication` currently exclude recurring tasks/occurrences. Preserve existing
   ordinary-plan payloads while adding explicit series identity/consent and fixed master-event
   publication state, without materializing native slots. Hook normal new-series creation at
   `TaskService.stage_create_task` only after native recurrence fields are validated. Preserve
   timezone wall-clock recurrence and exact supported rule semantics; reject specific unsafe
   translations rather than inventing a rule. Existing native skips/overrides must be represented
   or specifically reported before publication, never silently discarded. `GooglePlanSyncService`
   `observe/reviews/resolve` currently exposes a broad master change as `event_kind` review;
   `GooglePlanRecurrenceService.google_version_snapshot` still refuses it. Extend explicit review
   of supported master versions/scoped effects while retaining protected native rows, local-only
   exceptions and the distinct native versus Google Original-plan rules. Do not accept a broad
   master change by merely updating one link's baseline and leaving other captured plans unreviewed.
   Required tests: initial preview/selection versus subsequent new-series publication; full rule,
   timezone/DST and COUNT/UNTIL fidelity; restart/lost-insert-ACK single identity; no auto-past
   publication; skip/override preservation; supported broad title/note/time/rule changes with exact
   preview/consent; stale master and dependency versions; local-only retention; unsupported rule
   reasons; account, role and replacement-generation isolation; unchanged native work/history.
3. **Authoritative preflight, then durable two-leg following-to-Google split.**
   The current Plans `event_changes` call is bounded `singleEvents=true`; cached occurrences cannot
   prove the absence of affected exceptions outside that window. The provider's existing
   `work_event_changes`/`event_changes(work=True)` already supports paginated unbounded
   `singleEvents=false` reads for Work. Factor/reuse the transport semantics explicitly for Plans
   eligibility instead of treating the bounded cache or a Work proposal cursor as authoritative.
   Include canceled/moved exceptions and complete page-set validation, fixed account/calendar,
   master version and supported rule/anchor checks, native captured/override/history/Stop/correction
   dependencies, local-only/overlapping scoped operations, and destination-generation authority.
   No truncation may be sent on a partial/error/stale scan or an unsupported affected exception.
   Then persist the complete consented split intent and a fixed successor identity **before** I/O;
   conditionally truncate the observed master and insert the exact successor with durable per-leg
   states/outcomes. Re-observe uncertain outcomes before advancing or retrying. Preserve count and
   timezone semantics, original occurrence lineage and both pre/post-cutoff native protections.
   Reuse `GoogleCalendarProvider.patch_event/insert_event/get_event` and the conditional version,
   marker, uncertainty and original-destination guards in #101/#106, not a best-effort two-call
   helper. This sequence depends on (1)'s scoped representation and (2)'s master identity/version
   machinery. The safe eligibility scan can be implemented/tested independently before writes.
   Required fake-Google/API tests: pagination, partial failure and out-of-window moved/canceled
   exceptions; specific unsupported-rule/overlap refusal with zero writes; preview/preflight version
   races and412; explicit consent and both propagation choices; lost truncation ACK, restart/read
   reconciliation and no second truncation; lost successor insertion ACK, restart/fixed-ID read and
   exactly one successor; failure between legs with truthful durable pending state; disable/replace,
   disconnect/reconnect and account/role isolation; preserved skips, overrides, originals, work,
   task metadata and totals. The existing fake expands only a narrow daily fixture; extend it to
   model the authoritative master/exception and successor effects, not assertions over cached slots.

### Actual combined-tree validation for this continuation

The primary seam remains production-daemon HTTP / migrated isolated SQLite / fake Google. Two
new red-first API regressions cover native cached read/move/capture dedup and explicit-capture
extension/native-anchor guards. Migration tests now cover the real 0028→0029 chain; the fresh-head
case failed with the observed parallel-head error before reparenting. Earlier checkpoint tests
were not rerun merely to reconstruct evidence; they ran as part of combined-tree verification.

- Focused recurrence, recurrence migration, ordinary Plans sync, #106 lifecycle, native migration
  and Google migration suites: **85 passed / 173 warnings** (193.10s).
- Final combined `python -P -m pytest -q -n 2 --dist=worksteal tests/`, normal idle defaults and
  native notification delivery disabled: **1519 passed / 2125 warnings** (450.08s). This includes
  the native association/history/Stop/timer suites and retained real-interpreter recurrence cases.
  The old19 head-fixture failures do not recur. No remaining functional matrix cell is inferred
  green from this full-suite pass; missing behavior still has no acceptance tests.
- All12 continuation Python files pass scoped Ruff check/format and whitespace checks. No frontend
  changed; no browser/real-provider certification, personal records, paid calls, push, deployment or
  ticket closure. Independent review remains required before any acceptance recommendation.


## #102 local-only scopes — current continuation phase

This phase adds **TimeTrace only** for `following` and `all`; it does not complete #102. Existing
single-occurrence routes remain in place. `both` for broad scopes still refuses before any provider
write; native series publication, broad Google master-change resolution and provider splitting are
not implemented or authorized by this phase.

### Local edits and composition

`POST /recurring-plans/{id}/edit-preview` and `/edit` accept the existing independent `scope` and
`propagation` fields. Select a captured future occurrence, use `propagation: "local_only"`, and echo
its native `expected_revision` and the opaque preview `consent_token`. Preview exposes affected
cached rows/dependencies, preserved exceptions, and `scope_overlay` (provider/native anchor cutoffs
and changed fields). All means eligible future anchors at preview time, not rewriting past plans.
Following uses the original provider anchor and, for a linked native series, its original native
anchor. The token binds preview time without becoming stale solely because the clock advanced.

One durable overlay describes a scope; it does not allocate a plan or exception per slot. Later
applicable values win per field. A time change stores a UTC offset from the **original anchor** and
a duration, never an offset from a moved Google display time. Title/note-only edits retain other
fields and earlier time overlays. A later provider move cannot displace a local time override.
Explicit this-only local exceptions and existing native skips/overrides outrank broader overlays,
except for the explicitly selected captured plan. Existing captured Originals are never rewritten.
Native RRULE/task descriptions, tags, estimates and metadata are not changed or cloned.

The shared bounded native planning funnel composes transient current endpoints and retains native
Originals/identities. Inverse bounded reads find slots moved into a window from an anchor outside it;
point reads and explicit capture use the same revision and effective liveness. Overlay changes
invalidate prior native projection tokens. Capture saves only the explicitly chosen occurrence,
retaining local-only policy so routine sync cannot upload or replace it. Later cached Google pages
inherit existing policy. Reads do not obtain credentials, call Google, materialize rows or create work.

The existing 400-day/500-anchor planning limits remain; scope previews refuse over 500 cached
members or native exceptions. The policy log permits 100 entries before refusing further edits,
with replacement capacity up to 500 entries. Limits refuse explicitly (`google_recurrence_limit`),
never return a silently partial schedule. Ambiguous native anchor mappings or a native series linked
to multiple provider series refuse specifically rather than guessing a correspondence.

### Deliberate resumption and protections

`POST /recurring-plans/{id}/use-google-preview?scope=only_this|following|all` previews fresh Google
versions for that scope. Confirm at `/use-google` with the same `scope`, opaque token and `consent:true`.
A reset overlay masks only the confirmed anchor range, including a single-anchor reset inside a broad
overlay; earlier/unselected local ranges remain private. Captured plans resume inbound propagation
only after this confirmation. Current supported Google schedules/text replace the scoped local
versions, cancellations remove only eligible schedules through the existing removal/receipt funnel,
and native skips, Originals, work and timers remain intact. Broad master or role/kind changes still
require the later series-review phase. Provider versions and native dependencies are re-read; stale
consent cannot partially apply a scope. Scoped cancellation staging commits atomically with the reset.

Paused local edits and cached reads make zero provider calls. Use Google while paused refuses before
transport. Stale Plans sources, pending/uncertain copies, accepted timer capture/Stop/correction
operations, affected unfinished timers, work and past plans refuse before a scoped mutation. Polling
never uploads local-only captured plans; no broad provider write or split is attempted.

### Verification seam and remaining scope

`tests/test_google_calendar_local_scopes.py` exercises production daemon HTTP over migrated real
synthetic SQLite and fake Google, including moved cutoffs, overlapping edits, newly cached windows,
native skip/override/Original precedence, inverse reads/liveness, explicit capture, stale consent,
protected Stop/work, cancellation and three fresh interpreters with deliberate scoped resumption.
`test_google_calendar_recurrence_migration.py` upgrades fresh head and consistent synthetic backups
of both 0028 and the already staged 0029, preserving all old columns/rows including local-only links
and #106 state. Additive `0030_google_plan_scope_overlays` follows 0029 in one chain; neither 0028 nor
0029 was rewritten. Startup minimum/head fixtures now require 0030.

The retained earlier receipts are historical. Broad TimeTrace-and-Google propagation, native series
publication, supported master review/resolution and durable provider following splits remain missing;
there is no completion, UI, real-account/protocol, push, issue-closure or integration-acceptance claim.

Current phase checks: 22 local-scope HTTP/lifecycle regressions plus three migration cases pass
(25 passed, 64 warnings). The final full Python revision passes **1540 tests**, 2183 warnings,
with `-n 2 --dist=worksteal` and no process-wide idle override. An earlier combined focused run
passed 102 tests before the final added cases. All 20 changed/new Python files pass scoped Ruff
and format checks; full Ruff still reports 17 findings in three byte-unchanged baseline files
(`0002_add_task_statuses_and_subtasks.py`, CLI `commands.py`, `analytics_service.py`). Whitespace
and the single 0030 migration head checks pass. Independent review remains required. No browser,
real Google account/credentials, desktop delivery, push or issue closure was exercised.

## #102 native masters — reviewed whole-master phase

This supersedes only the missing-native-publication/master-operation statements in the retained
checkpoints above. **#102 remains incomplete.** There is no following-to-Google split, UI, live-account
certification, push, or issue closure in this phase.

### Publication and identity

`POST /google-calendar/roles/plans/preview` now returns `series` and `unsupported_series` alongside
ordinary `plans`. Select existing series explicitly with `publish_series_ids` at the existing role
confirmation route; omitted existing series are not picked up later. New eligible native recurring
tasks are staged under the enabled Plans opt-in in their ordinary task-creation transaction.
No projected occurrence is materialized for publication, reads, or master edits. One persisted
`GooglePlanSeries` owns the fixed provider master ID, original destination generation, original
native anchor, agreed provider payload, and pending/uncertain intent. Insertion is GET-reconciled
before retry after a lost ACK/restart. Linked native master expansions are excluded from provider
planning/import duplicates, including after destination replacement.

Translation preserves native local wall time, duration and RRULE semantics. Supported frequencies
are daily/weekly/monthly/yearly with ordinary RFC rule fields. Native local UNTIL is translated to
UTC UNTIL; COUNT is retained. Finite named-zone series are checked through all ticks (up to 500),
refusing ambiguous/nonexistent wall times and duration-crossing DST transitions rather than guessing.
Unbounded non-UTC translation is specifically refused. An existing started simple daily/weekly
series publishes only its upcoming tail, retaining the exact remaining COUNT or UNTIL; native task
rules, anchors and history are unchanged. Elapsed/empty series, unsafe historical rule reanchoring,
native skips/overrides and private overlays have specific refusal reasons in the publication preview.
They are not silently dropped or approximated. A changed native snapshot before first send prevents
publication. Sending after the consented first slot elapses never first-publishes that past slot.

### Supported reviewed operations

- Native master: `POST /google-calendar/series/{publication_id}/edit-preview` then `/edit`, with
  `scope: "all"`, `propagation: "both"`, `changes` (title, notes, or both start/end timestamps), and
  the returned `consent_token` plus `consent:true`. Text edits and safe UTC timing/duration edits
  retain the rule and native anchor identity. Timing edits with BY constraints or non-UTC masters
  specifically refuse instead of changing recurrence semantics. Pending updates are durable before
  conditional provider PATCH. Only named consented fields are patched; unrelated provider fields
  survive. Local future projections change only after a verified ACK or GET reconciliation.
- Native inbound broad review: `/series/{publication_id}/review-preview` then `/review` supports
  exact consent to supported title/note and safe UTC timing effects. Routine polling marks broad
  master changes for review, never silently applies them. This review can also explicitly reconcile
  a stale/uncertain pending edit with the freshly observed Google version; it does not replay/rebase
  the old intent. Changed rules/zones cannot yet preserve native anchor lineage and specifically
  refuse. A pending initial insertion must first reconcile its fixed identity.
- Google-origin master: the existing `/recurring-plans/{occurrence_id}/edit[-preview]` supports
  `all + both` for reviewed master title/note changes on a captured, non-private future member.
  `/recurring-plans/{occurrence_id}/master-review-preview` then `/master-review` explicitly accepts
  a supported broad inbound text change across all eligible cached/captured members, not just one
  link baseline. Google-origin timing/rule remapping remains a named unsupported implementation
  boundary (`google_recurrence_anchor_mapping_unsupported`), not a claim of general impossibility.
  Both paths preserve native overrides, individual/private scope exceptions and unrelated fields.
  Existing one-occurrence and local-only scope routes remain available unchanged.

Previews bind provider versions, the exact fields/effects, original account/calendar/generation,
captured revisions, private policy, native recurrence/exceptions and relevant timer/work/correction
manifests. Confirmation re-reads these; stale consent makes no native/provider mutation. A durable
send repeats the effect checks and conditional-version guard, retaining uncertainty instead of
silently rebasing after a race. Supported inbound review is another explicit, fresh choice.
Whole-master writes require complete paginated **unexpanded** Plans enumeration, independent of the
bounded display window and all Work cursors. Partial/invalid page sets, out-of-window provider
exceptions, unidentified canceled members, stale access/ownership or changed master versions prevent
writes. Native master writes whose first published slot is now past refuse to rewrite Google history.

Native task title/description/tags/rule/estimates and original slots are not rewritten. Existing
native skips/materialized overrides and their linked recorded work are preserved, while future
unmaterialized eligible native projections compose accepted master fields over their original slots.
Accepted master fields form the shared baseline; private overlays outrank that baseline regardless
of creation order. Provider reads do not let an old accepted master overlay mask a later isolated
Google occurrence change. Scope policy/exception limits and 366-day time-offset/duration bounds
refuse explicitly, never truncate effects. Paused/disabled/replaced/account-mismatched generations
never send, redirect, or resume an old intent into another role/calendar. Active associated timers,
accepted capture/Stop/correction state and affected provider-origin linked work/history guard changes.
No timer, work record, credit or unrelated plan is manufactured or rewritten.

### Storage and evidence

Additive `0031_google_plan_series` follows 0030; it creates master identities/intents and adds a
`local_only` discriminator to scope policies, defaulting existing policies to private. Startup and
head fixtures require 0031. Fresh-head and consistent synthetic backups of 0028, 0029 and 0030
verify every old column/row and foreign keys, including private policy and #106 lifecycle state.

`tests/test_google_calendar_series.py` uses the production daemon HTTP API, migrated isolated
SQLite and fake Google transport, including authoritative enumeration versus expanded instances,
explicit publication/new-series behavior, exact rule/timezone translation, whole-master text/time
edits, broad review acceptance, private/native exception preservation, linked work/other timers,
provider version races, stale confirmation, partial pages, role replacement and real interpreter
restarts after lost insert and patch acknowledgments. Native and Google-origin master recovery
converge without repeating a provider write or native revision. The retained tests are combined
regression evidence, not a replacement for independent review or proof of unimplemented scopes.

Phase verification on the final code: **120 focused tests passed** (332 warnings, two workers),
including the new native/Google master cases, existing occurrence/local scopes, publication/Plans
sync and #106 lifecycle; the final full suite passed **1560 tests** (2236 warnings, 504.66s) with
`-n 2 --dist=worksteal`, normal process-wide idle settings and actual desktop notification delivery
disabled. All 22 changed/new Python files pass scoped Ruff and format checks; whitespace checks pass.
Full Ruff still reports 17 findings in three byte-unchanged baseline files (0002 migration, CLI
commands and analytics service), not a clean-tree lint pass. An earlier full run had one obsolete
all-scope refusal expectation (1558 passed/1 failed); its fake omits the authoritative master, so it
now expects a stale-preflight refusal rather than the historical blanket scope error. A restart
probe also initially read while startup sync was still in flight; the final probe follows the
public coalescing outcome before checking recovery. These failures are retained in the run receipt,
not waived or relabeled as pre-existing functional failures. Independent review remains required.

Remaining implementation/verification boundaries are explicit: no following provider split;
Google-origin timing/rule remapping and native rule/zone remapping remain unsupported; existing
native exceptions and unsafe/unbounded timezone translations refuse initial publication with
specific reasons rather than discarding fidelity. Real Google behavior/authorization, UI/browser,
desktop delivery and wider account/role/timezone cross-products are not certified by fake HTTP
regressions. Nothing here closes or labels #102 complete.

## #102 following split — provider capability blocker

**Historical safety checkpoint, now covered by the owner-approved v1 exception below.**
Commit `a9e8e47e56523c05f46dcf87562e0710d8b66647` preserved the native master, local-scope and
single-occurrence phases above. It did not implement the then-requested minimum supported
`following + both` case. The retained refusal is specific:
`409 google_recurrence_split_atomicity_unsupported` from both preview and confirmation on
`/series/{id}/edit[-preview]` and `/recurring-plans/{id}/edit[-preview]`. It occurs before provider
calls, local changes, intent allocation, truncation or successor insertion. Broad consent cannot
be reused to authorize the refused split. Local-only scopes and existing whole-master operations
are unchanged. No fixed successor/two-leg intent is staged because there is no verified safe first
leg to execute under the approved contract.

### Verified protocol limitation

The following public Google documentation was retrieved for this continuation; no live account,
credentialed Calendar request or personal data was used:

- [Resource versions](https://developers.google.com/workspace/calendar/api/guides/version-resources):
  `If-Match` conditions a modification on **that resource's** ETag; a mismatch returns 412. Insert
  has no conditional modification, but a supplied resource ID prevents inserting a second resource
  with the same ID.
- [Recurring events](https://developers.google.com/workspace/calendar/api/guides/recurringevents):
  unexpanded listing returns masters and exceptions; instances have separate edit URLs and may be
  modified/canceled independently. `originalStartTime` identifies the original anchor even after a
  move. No documented guarantee says editing an instance increments its master's ETag.
- [Events list](https://developers.google.com/workspace/calendar/api/v3/reference/events/list) and
  [incremental sync](https://developers.google.com/workspace/calendar/api/guides/sync): full pagination
  and the terminal sync token support complete enumeration/catch-up. They are not a write precondition
  on a subsequent master change.
- [Events PATCH](https://developers.google.com/workspace/calendar/api/v3/reference/events/patch):
  the operation addresses one `eventId`; no collection ETag, sync token, exception-set version or
  atomic master-plus-successor transaction precondition is exposed.

Thus a complete exception-free scan plus an exact current master version is necessary but not a
verified transaction fence. A Google-side instance edit can occur after the final scan and before
conditional truncation, without a documented change to the master version. Truncation/replacement
could then discard an unseen moved/canceled exception. A second scan only moves the race; detecting
the exception after truncation is too late. A fixed successor ID, durable leg states and GET recovery
would address duplicate/lost-response ambiguity, not this destructive race. A private marker is not
a Google-side lock. Calendar ownership does not exclude the owner, another client or another daemon.
No exclusive-writer restriction or best-effort data-loss allowance was approved.

This is a lack of a **verified capability**, not an experimental claim about every Google backend
implementation. The fake regression deliberately permits independent instance versions, as the public
contract does; it does not pretend to establish real-provider behavior. Even the simple finite UTC
COUNT=3, no-initial-exceptions case cannot meet the requested trustworthy exception-absence proof
under normal concurrent editing. No supported destructive split is claimed.

### Final behavior matrix for this continuation

| Recurrence scope | TimeTrace only | TimeTrace and Google |
| --- | --- | --- |
| This event | Existing captured occurrence edit/private exception; explicit Use Google preview | Existing safe captured future occurrence update, exact version/dependency guards |
| This and following | Existing durable anchor-cutoff overlays; native skips/overrides/Originals preserved | **Unavailable in v1 by owner approval; deferred to #108:** specific zero-write refusal, including a clean eligible-looking series |
| All | Existing durable future overlays and explicit scoped Use Google | Existing reviewed whole-master text and supported native UTC timing edits; no split; specific rule/timezone/exception/history refusals remain |

Local broad scopes use the existing captured-provider/native-bound occurrence interface, not the
native master publication endpoint (which remains All + both). Initial/new native master publication,
review of supported inbound master changes, local overlay precedence, and all their documented
translation limits are unchanged. Unsupported timing/rule remapping is not relabeled as supported.
This matrix reflects the amended #96/#102 v1 exception. It does not claim a supported destructive provider split.

`tests/test_google_calendar_following.py` exercises native and Google-origin finite UTC masters after
an actually complete, two-page unexpanded clean scan. At the last moment before the following
request, fake Google independently moves an uncached instance outside the display window or cancels
it, leaving the master ETag unchanged. Both preview and direct confirmation (even with a valid All
consent token) refuse without **any** further provider traffic. Public native tasks, session history,
saved recorded work, publication state and planning items remain unchanged. The no-exception variant
also refuses explicitly; these are safety regressions, not successful-split acceptance tests.

The combined existing suites continue to cover authoritative partial-page failures, out-of-window
exceptions, conditional conflicts, paused/replaced/disconnected destinations, unchanged native
history, and restart/lost-ACK recovery for **existing single-leg/master operations**. The two split
lost-ACK points, split inter-leg recovery, split COUNT/UNTIL/DST lineage and accepted successor/native
convergence are **unrun/unimplemented**, not inferred from those earlier tests.

### Owner-approved scope amendment

Amended #96/#102 retain This + both, all local-only scopes and supported reviewed All + both.
**This and following from TimeTrace is local-only in v1.** A request to also change Google returns
`google_recurrence_split_atomicity_unsupported` before any provider or local write. Direct provider
splits are deferred to #108 and do not block v1. No silent fan-out, best-effort truncation, exclusive-writer
assumption or changed concurrency/data-loss contract is authorized. For a split made in Google,
review supported observed changes without inferring successor lineage, transferring a task link or
rewriting native recorded work. See the current bounded implementation below.

Continuation verification: **127 combined focused tests passed** (353 warnings, 198.84s), followed
by **1566 full Python tests passed** (2254 warnings, 509.86s), both with
`-n 2 --dist=worksteal`, normal idle settings, private absolute DB/timer/TMPDIR and native desktop
sends disabled. All five changed/new Python files pass scoped Ruff and format checks. Full Ruff
still reports 17 findings in three unchanged baseline files; no global lint-clean claim. The first
focused combined run had 126 passes and one failure from an old expected generic following-refusal
code; the test now expects the specific capability refusal. Initial new-test runs also exposed a
volatile Agenda measurement timestamp and a fake race placed before remaining instance validation;
the final regression compares planning items and introduces the independent exception after the
completed consent snapshot. These were test-fixture corrections, not waived functional failures.
Independent review remained pending at that checkpoint; those passing regressions did not establish
successful splitting. The owner subsequently deferred that behavior to #108; the source evidence and
original unrun split recovery cases above remain unchanged.

## #102 owner-approved v1 exception and inbound split review

This continuation starts from the clean recurrence assembly `59e90794` and merges exact safety
checkpoint `a9e8e47e56523c05f46dcf87562e0710d8b66647`, without rebuilding earlier slices.
The amended #96/#102 scope and #108 follow-up supersede only the former requirement to implement
TimeTrace-initiated provider splits. The protocol citations and original red/failed/unrun evidence
above remain source evidence, not a claim of live-provider certification.

The existing `/google-calendar/recurring-plans/{id}/master-review-preview` and `/master-review`
now admit a narrow anchor-preserving Google-origin predecessor change: a finite UTC
`FREQ=DAILY;COUNT=N` master may reduce its positive count (old count at most 500), while master
endpoints/timezones/status stay unchanged. Consent reviews the observed master and supported
text changes for eligible retained future members. Each affected member must still exist at its
original provider anchor with unchanged timing. Native/private exceptions remain preserved;
uncaptured cancellation tombstones do not block review of retained members. A removed captured
member is not silently deleted or adopted into a successor by this review.

This does **not** trim/rewrite a native task's rule, map changed anchors, or treat a successor as a
continuation. Other rule/timing remaps retain specific capability refusals; truly unsupported
rules (for example HOURLY) remain visible read-only with `google_recurrence_rule_unsupported`.
Outbound master edits cannot use the inbound count-reduction allowance to bypass prior review.
There are no new routes, schema changes, provider writes or UI.

A successor delivered by Google follows ordinary inbound discovery under its own provider identity.
It is a distinct taskless `provider_backed` Agenda plan (`gplan:` cached identity), not a newly linked
native task/series. Explicit capture remains separate. Similar titles, adjacent dates and recurrence
shapes never transfer a predecessor's task link. No successor lineage is inferred.

`tests/test_google_calendar_following.py` adds a red-first daemon HTTP acceptance: Google reduces a
COUNT=3 predecessor to COUNT=2 and supplies a distinct successor. Refresh exposes predecessor review
without applying it; preview/consent accepts its supported text and observed reduced count baseline.
The successor is visible both through recurring reads and Agenda, taskless and uncaptured. A native
linked override, populated legacy history, explicit recorded work, task metadata and task accounting
remain unchanged; the native override's separate review is not silently resolved. Three negative
rule cases preserve refusal/read-only reasons. The six retained late-exception safety cases continue
to require zero provider calls and zero native changes for following + both.

Continuation verification: **131 combined focused tests passed** (365 warnings, 234.69s), then
**1570 full Python tests passed** (2266 warnings, 792.51s), using `-n 2 --dist=worksteal`.
The final full run includes retained migration, single/master lost-ACK and real-interpreter restart,
local overlay/resumption, native recurrence, timer and recorded-work regressions. It does not certify
provider-split write/recovery cells deferred to #108. The new acceptance was initially red at the
predecessor's broad-review refusal; after the fix, one intermediate expectation incorrectly required
clearing the preserved native override's separate review. That expectation was corrected to require
its retention, not waived. All ten following tests pass. Both changed Python files pass scoped Ruff
and format checks; full Ruff retains 17 findings in the same three unchanged baseline files (plus
the existing model-noqa warning). No global lint-clean claim. Absolute private DB/timer/TMPDIR were
exported before imports, idle environment defaults retained (individual daemon fixtures control their
own background loops), native desktop sends disabled and Google transport faked. No personal state,
real credentials/account, live provider write, frontend/browser, deployment, push or ticket closure.
Independent review and parent integration remain separate gates.


## #107 assembled backend acceptance and action receipts

The amended #96/#102 v1 boundary is unchanged: following edits are local-only;
following + Google refuses before any local/provider write. #108, real Google, frontend work,
Notifications placement and desktop delivery remain outside this acceptance.
See [the assembled acceptance map](google-calendar-acceptance.md) for source-named tests,
actual combined checks, preserved failures and unrun boundaries.

The assembled check found and repaired missing presentation state for #94. New routes:

- `GET /google-calendar/actions` returns state buckets (`review`, `pending`, `failure`, `stale`,
  `resolved`), generic summaries, stable action IDs, opaque revisions, typed target IDs, destination
  generations, item counts, dismissal state and resolution timestamps. `unresolved_count` counts
  action groups, not unread messages or individual proposals: one pending work batch with ten
  proposals counts once. Details stay in the existing proposal/publication/plan-review interfaces.
  Task titles, entry notes, calendar text, provider messages and credentials are absent from this
  preview. Healthy polls create no action. Last sync stays in existing per-source/role status.
- `POST /google-calendar/actions/{id}/dismiss` takes `{expected_revision}`. It changes only
  presentation state, never approves/declines a proposal, cancels a write, changes native credit or
  contacts Google. Changed revisions refuse with `409 google_action_stale`; another account's or
  expired resolved IDs are not accessible. Dismissed unresolved items remain in the read model so
  callers can still reach the underlying action; dismissal does not reduce `unresolved_count`.

One item targets each pending proposal **batch**, source access problem, destination failure or
unsettled publication. Partial approval keeps the same batch action with its remaining count;
materially changed proposals enter their actual new review batch, not an inferred lineage.
Changing a group resets dismissal. Disabled/replaced generations retain stale unresolved actions
without redirecting writes. Existing domain previews and consent remain mandatory.

Additive `0032_google_calendar_actions` follows 0031 and stores presentation receipts only.
Successful Google HTTP operations and completed automatic/manual sync runs snapshot transitions,
so the 30-day resolved display starts at the observed resolution operation, not the next inbox
opening. The nonblocking HTTP finalizer does not wait for an in-flight sync; that shared run
snapshots its result. The coordinator coalesces only actual sync runs, not discovery or presentation
operations sharing its mutation lock; Sync now waits for those operations before performing its read. Unresolved receipts survive restart without a retention cutoff; resolved
receipts disappear from display after 30 days (not from native history). Reads/dismissal use
cached state only, including while paused. Disconnect hides the Google action response but keeps
receipts for the original account. No timer notices or general notification system are changed.

## Independent final-review repairs (#96)

Published native masters still suppress ordinary expanded-instance duplicates. Independently changed
Google instances now use the published master-to-native anchor mapping, including after an accepted
master time move. A safe isolated future move updates only its linked native occurrence; cancellation
removes only that schedule through the existing removal receipt funnel. Unchanged slots remain virtual.
Native Originals, task metadata, skips, private overrides and recorded history are not overwritten.
Linked work, unfinished timers and competing edits use the existing version-bound plan reviews.
Elapsed unmaterialized native occurrences remain read-only cached context with
`google_recurrence_native_history`, never newly captured historical plans. Private canceled instances
remain reachable in recurring reads for explicit Use Google preview/confirmation. Native-backed cached
context never adds a second provider-backed Agenda item, including disabled destination generations.

Manual recording against a native virtual occurrence now captures its effective overlay endpoints,
title and plan note, while retaining raw Original endpoints and the native exception anchor. Only the
selected plan and one work row are captured; a receipted retry returns that same work. Recording remains
local even while Google is paused. The associated block title takes precedence over the task name in
work publication; the exact chosen value is revalidated at confirmation. Only the entry note is sent,
not plan notes or private task descriptions.

Accepted occurrence field changes are staged through transaction-aware `SessionService` validation,
with revision, correction, unfinished-timer and history guards; scope orchestration still owns its
transaction and private policy. Work-review status uses the existing explicit-UTC serializer. Master
consent parsing is shared without changing operation-specific stale-preview errors. No schema change
is needed; the migration head remains `0032_google_calendar_actions`.

The owner-approved #108 distinction is unchanged: TimeTrace-initiated following + Google remains a
specific zero-write refusal, not a missing part of this single-instance repair. See the appended
[final-review verification receipt](google-calendar-acceptance.md#independent-final-review-repair-verification)
for measured checks and retained failures. Independent acceptance remains parent-owned.

### Final-review completion: exception discovery and unchanged native anchors

Native Plans observation also reads the dedicated destination's **complete, paginated, unexpanded**
event collection using its own authorized credentials. Only exceptions belonging to that
destination's published native masters (or already-known native occurrence identities) enter the
native occurrence path. This finds independently moved exceptions even when their current display
times fall outside the bounded expansion. Ordinary expansions remain suppressed. One authoritative
scan serves the destination, not one request per projected occurrence. More than 500 relevant
exceptions refuses the refresh visibly before capture. Omitted events, failed pages and incomplete
progress never imply deletion or restore a canceled native slot. No ordinary/unrelated calendar is
scanned for this purpose, and unchanged expansions are never materialized.

Unchanged published native slots can be edited without first capturing an individual link:

| Route (`/google-calendar` prefix) | Contract |
| --- | --- |
| `POST /native-occurrences/{native_virt_id}/edit-preview` | `{edit:{start_time,end_time,expected_projection_revision,title?,notes?},scope,propagation}`. Use the original `virt:` anchor and revision from the typed native planning read. Preview never persists an occurrence, link or native schedule. |
| `POST /native-occurrences/{native_virt_id}/edit` | The same payload plus `{consent_token,consent:true}`. Revalidates the exact native/provider versions, publication authority and protected dependencies before confirmation. |

This on-demand path supports exactly **This event + TimeTrace and Google** (`only_this/both`) and
**This and following + TimeTrace only** (`following/local_only`). The former resolves the actual
Google instance ID with `events.instances(originalStart=...)`, consuming all pages and requiring
one unchanged, timed, versioned instance at the mapped original anchor. Confirmation captures only
that native slot through SessionService and queues the existing conditional single-event update;
it neither invents a Google instance ID nor rewrites the master. Pending/uncertain updates and their
privacy-safe action receipts use the existing publication/sync funnel.

Local following uses the agreed master/native anchor mapping and existing durable scope overlay,
including while paused, with **no Google calls, upload, instance cache or native materialization**.
The future view composes over original anchors; native overrides/skips, Originals and recorded work
remain intact. Preview binds the native exception/policy/dependency set, so intervening local edits
require a fresh preview. Stale, ambiguous, independently changed, protected, already-captured and
unsupported cases fail closed; use the existing captured-occurrence/review path when applicable.
Ordinary local single-slot capture remains available through the native scheduled-session API;
All + both remains on the reviewed native master endpoint. Following + both still returns the
specific zero-write #108 refusal, before provider traffic or local mutation.

Reviewed provider-master acceptance now stages each captured occurrence's changed fields through
`SessionService.stage_synced_plan` in the caller transaction. Unrelated local fields, original
endpoints, linked/pending guards and master/publication transaction ownership are preserved.
