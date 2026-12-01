# React Focus & goals preview

[Issue #119](https://github.com/sinsenti/TimeTrace/issues/119) adds `/timer-settings-preview` to the
optional React build. `/timer-settings` remains the default and receives the same `tab`, `scope`
and exact `timer` when following the fallback. No backend semantics, timer/goal storage, channel
policy, or browser preferences outside this page change. The Goals tab and future defaults remain
the starting views without explicit context. Preview links use ordinary tabs; the selected-timer
link from Agenda retains the Agenda date and any entry ID for the return link.

## Workflow parity inventory

| Current workflow | React preview |
| --- | --- |
| Open Goals / Focus & breaks; deep link from the timer workspace | Same tabs and current fallback. The Focus editor resolves the exact unfinished timer; a missing/ended identity remains unavailable until the user explicitly picks another. |
| Configure future defaults | Enable/disable Focus, work/break lengths, notify-only/automatic break and global sound; defaults apply to future timers, not existing instances. |
| Configure a selected timer | Same routine fields without a writable sound setting, exact timer revision, and a read of the current period. Explicit picks in the settings picker or timer workspace select that identity; an automatic selection fallback does not redirect the form. |
| Edit, close/reopen, reset and switch Focus drafts | Per-identity drafts retained while the page is open, including defaults; unavailable timer drafts can be discarded explicitly. Reset/refresh are reads. |
| Initialize retained Focus state, respond to a due period, dismiss a notice, request browser permission | Shared initialization and Focus actions (Take break / Keep working / Resume work when offered by existing state), Agenda's notice presenter/delivery controller and capability diagnostics. Browser permission is an explicit gesture. |
| Timer strip, independent timer actions and recovery | Reuse Agenda's launcher, active workspace, idle-gap review and existing receipt journal. Read-only operation lookup is distinct from explicit fixed-request retry. Starting, resuming and settling pending gaps are never navigation effects. |
| Extend the selected timer's linked plan | Uses Agenda's separate plan hold and read-only recovery. The extension is blocked while the outcome is pending or unconfirmed, including after same-tab reload. A confirmed receipt refreshes the exact linked plan; the original interval and both timers remain unchanged. |
| Read and edit personal goals | All activities or exact task (including descendants when specified); supported day/week/total cadence, optional total start date, saved/paused states, last-read warnings and server-calculated progress. Existing owner and cadence are fixed on edit, not silently recreated. |
| Goal draft, cancel, stale context, uncertain save | Existing goal controller and session journal: cancel, read refresh, explicit revision rebase and confirmation of the original request. New typing remains separate from earlier submitted intent. |
| Reporting preferences | Report week start, timezone display, historical context and explicit revision-safe save/cancel/rebase. The Weekly Review link carries the incoming day context and opens in the current tab; reporting context ownership is unchanged. |

There is one timer controller per page and it uses the same daemon and `sessionStorage` operation
journal as current timer surfaces. The settings page binds only the additional Focus operations to
that shared transport. Goal and reporting mutations use their existing separate DB-only receipt
controllers. The activity picker intentionally reads the same task catalog as current goal settings
so it can select an exact eligible activity including completed tasks; there are no per-row reads.

The preview follows the current page’s quiet tab strip, separate goal cards and Work/Break
figures, with stacked cards on narrow screens. The current period and saved On/Off state are
distinct. Reporting, active timers and recovery remain page-local and keep their explicit controls.

## Narrow Focus & goals widgets

On phone-width screens, Goal cards lead with the amount of recorded work and the minimum target.
Minimums use the existing progress bar; caps show the daemon's remaining or over-cap text instead
of a completion meter. Enabled, paused, and unavailable states stay visible. The cards use existing
summed recorded-work progress and do not count live timers.

**Focus & breaks** shows the selected timer's current period before its saved routine. The visual
progress uses the current period snapshot, not edits for a future period. A stale read does not
show a remaining time. **Future timers** shows defaults only, without a live widget. Existing
editors, timer controls, alerts and independent save/recovery behavior do not change.

`tests/browser_react_mobile_focus_widgets.cjs` uses a built app on an isolated loopback daemon at
port 18402 with a fresh `/tmp/timetrace-mobile-focus.XXXXXX/test.db`. Pass its database path as
`TIMETRACE_DB_FILE`; use `PW` and `CHROME` if Playwright and Chromium are installed externally.
It checks 320px, 390px and desktop, both goal directions and both Focus scopes with no browser writes.

## Verification boundaries

Build using `docs/react-web-preview.md` and use an isolated daemon with synthetic data. Exercise
both defaults and an identity explicitly selected among two active timers; read both timers and
settings back from the daemon. Confirm a lost settings acknowledgement by operation lookup without
a second write. Check goal create/edit/cancel, exact retry after a lost response and reporting
context readback, then reload and compare with the current page. Repeat key controls at 390 px.
`tests/browser_react_focus_plan_recovery_119.js` drops one real extension response after commit,
closes the editor, and checks the original receipt after same-tab reload. Run on desktop and at
390 px with a selected running timer linked to a synthetic saved plan and a second running timer.

Orca viewport emulation does not prove native Linux `gdbus` delivery with a closed browser,
OS sound or DND, suspend/clock-discontinuity behavior on actual hardware, native mobile notification
permissions/delivery, physical iPhone Safari or Android Chrome, or screen-reader behavior. Those are
not cutover evidence from this optional preview.
