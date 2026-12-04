# Existing Agenda layout on PostgreSQL (#163)

Under #138. Local synthetic qualification only; no Preview publication, cloud change,
personal-data import or owner acceptance is established here.

Agenda now renders the regular React App rather than the separate hosted planning composition.
The existing responsive panel ordering, timer selection, Task to time, Activity/date/create tools,
priority search, device-local pins, History & Plans, desktop inspector and phone week strip/timer
dock are shared. Calendar's hosted composition and shared navigation are unchanged on this branch.
The completed integration `f13975c9` was fast-forwarded before implementation.

## Data and capability seams

- Hosted range rows remain discovery. The inspector reads the exact native plan/occurrence,
  uncertain legacy or saved-work identity through the existing `readHostedEntry` boundary before
  enabling an editor. Exact recorded endpoints (including fractional seconds), revision and
  explicit association remain available, including entries outside the displayed day.
- Native plan create/edit/occurrence/remove-schedule reuse the existing editors and safety holds.
  Remove-schedule uses `onlySchedule`; it cannot delete linked work or fit the schedule.
- Reviewed Stop, manual recording, saved-time correction, explicit association and recovery keep
  their existing controllers, signed previews, operation IDs and per-tab journals. No receipt,
  saved-work or PostgreSQL storage contract changes. Activity Start and selection remain independent;
  selecting a paused timer never resumes it. Imported timer gaps retain their existing decisions.
- The shared device-local pin helper is allowed as a static asset. It does not activate a backend
  feature or write tasks. Assistant and Google providers remain unmounted on hosted.

Unsupported actions are gated individually rather than sending requests to unmounted routes:
Start from plan, plan extension, fit/delete-linked-work, saved entry-note editing/deletion,
active-time adjustments/discard/notes, OS activity/idle preferences, optional batch work assignment,
day-progress endpoint and saved-history export. The latter remains visible but disabled with an
explanation; supported reporting remains in Statistics and Weekly Review/Calendar Markdown exports.
Interactive Focus and in-app notices remain supported. Google, Assistant, raw SQL and unattended/OS
behavior remain excluded. These are existing capability limits, not new release approval or fake
success endpoints.

## Verification

The TDD checkpoint `1fd2acce` captured a built restricted-PG desktop failure: the actual regular
`.agenda-preview-body` hierarchy was absent. Its paired SQLite/PostgreSQL test runs real built React
at 1440 and 390, comparing the shared structure and geometry, date navigation, activity search/pins,
independent paused-timer selection, native plan save/edit with immutable originals, manual recording
and read-only lost-ack recovery across real server replacement. The only simulated boundary is a
committed recording response dropped before reaching the browser; saves and receipts remain real.

Focused correction, Stop, recurrence, uncertain-history, imported-gap and exclusion probes accompany
that layout test. Existing assertions are adapted only where the actual shared hierarchy differs
from the former hosted-only composition (desktop grouped history and Entry details heading).

Final run counts and exact product SHA will be recorded after the scoped checks. Full suites are
reserved for the final integration candidate, not a blocking ticket handoff. Physical touch,
screen readers, non-Chromium engines and owner visual acceptance remain unverified. Local synthetic
latency is not hosted/cold-start qualification.
