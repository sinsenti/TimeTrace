# Google Calendar in the React app

Google Calendar sync is off by default. The daemon requires an installed-app Google OAuth client; see [local configuration](google-calendar-backend.md). In **Preferences → Google Calendar**, connect, refresh the calendar list, choose the calendars to display, and save the selection. **Sync now** fetches immediately when active. Each calendar shows its last successful sync and recovery state. Pausing keeps cached events visible without contacting Google; disconnecting hides the sync UI and preserves the data on both sides.

## Read-only calendars

Calendar shows imported timed events in the grid and list, and date-only events in the all-day row. Agenda shows imports alongside the day's native views, separate from the work ledger. Open an event to see its full interval, source calendar, notes, and any stale or recurring designation. Date-only ends are exclusive and do not shift with the viewer's time zone. These events do not contribute to recorded work, task totals, or availability. TimeTrace task and tag filters do not hide them.

## Optional Plans and Recorded Work destinations

Either role can be enabled on its own, and the two roles require different owned calendars. Preview the selected destination before enabling it. Google grants write access to owned calendars at the account level; TimeTrace uses that grant only for explicitly enabled destinations. After first granting write access, return to setup and request a fresh preview before enabling a role. Existing plans and series are uploaded only if selected in that preview. Changes to title, time and notes are shown explicitly; task descriptions, tags and ratings are never shared as event notes.

- **Plans:** Inspect a linked plan to preview sync-aware edits. For a Google recurring projection, capture the exact occurrence before editing it as a saved plan. Supported single-occurrence and whole-series edits can go to Google; **This and following** stays in TimeTrace. **Use Google version** previews the scope before replacing local overlays. Where removal queues deletion of a linked Plans copy, the confirmation names that effect. Removing a schedule is not recording work.
- **Recorded Work:** In a manual recording preview, **Record and publish** saves actual work locally first, then queues a copy to the displayed destination. The plain save button never publishes. Saved work can also be published from its Agenda inspector. Edits or removal of a linked copy require a fresh reviewed action; removing just the Google copy preserves local work and its credit. A lost record-and-publish response uses the same read-only native recording receipt recovery; it does not retry the upload.

## Notifications

While connected, open **Notifications → Google Calendar** from the main navigation. The badge counts undismissed actionable groups, not unread messages. Notice summaries omit event titles and notes; select a notification to open the reviewed details. Approve selected eligible work as a batch or inspect overlaps individually before deciding whether to record a separate interval or link one already saved. Dismissing a notice does not decline the change or cancel its upload. Dismissed notices and recent resolutions are available from the same panel. Resuming sync is required before decisions that contact Google.

## Verification boundaries

The daemon's fake-Google tests validate OAuth callbacks, sync boundaries, role consent, and write reconciliation with isolated SQLite. React transport tests exercise the recording safety journal and timezone-aware import windows. No real-account validation or deployment is implied; use disposable Google calendars for a separately authorized live check before enabling writes to calendars you rely on.
