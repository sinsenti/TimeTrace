# React Browser Preferences preview (#120)

Open `/settings-preview` from the navigation. The old `/settings`, `/settings/ai`, and
`/settings?category=providers` URLs resolve to their React categories. Browser preferences save
in the browser; AI behavior and Providers save separately on the daemon.

## AI settings and Assistant

- AI behavior uses the existing scheduling, privacy, Calendar preview, and custom-instruction
  settings. Cancel restores the acknowledged values. Save sends only edited settings.
- Providers uses the existing configurations and masked key metadata. A blank key keeps the
  saved value; **Clear saved key on Save** explicitly removes it. Test and refresh-model
  actions are explicit and use the selected saved configuration or an unsaved form.
- Open **Assistant** or press **Ctrl+Shift+A**. Open state and the conversation ID carry across
  React pages in the same tab; no message text is stored in browser storage. The drawer uses
  saved chat history, streaming, and the local weekly insights read. **History** opens a list of
  conversations; rename, archive, and delete sit in the current conversation’s actions menu.
  The transcript scrolls independently of the single composer. Proposal cards can be reviewed and
  acted on without leaving the conversation; the newest proposal opens in place. An
  `assistant_chat=<conversation-id>` link parameter opens that saved conversation in the drawer.
- **Review** opens recent task, session, and day-review proposal batches. Inspect changes and
  explicitly approve, reject, undo, or reapply an item or the eligible items in a batch.
  The server owns staleness and mutation eligibility. Recheck an unconfirmed decision with a read;
  it is never replayed automatically. Completion-policy prompts remain separate from approval.
- A standing-instruction proposal can be edited, saved to custom instructions, or dismissed
  in its conversation. A stale base cannot overwrite newer settings. A dirty settings form is
  left untouched and will check for a conflict when next saved.
- **Show proposal previews on Calendar** displays pending session proposals as separate, dashed,
  non-draggable entries on the grid and list. Click a draft to review its exact item. Drafts are
  not counted in totals or mixed into saved work. Standalone AI Quick Add remains out.
- Verify with `tests/browser_react_ai_preferences.js` and `tests/browser_react_ai_review.js` on a
  disposable daemon with a fake provider and chat agent. Exercise real approval, undo with a lost
  acknowledgment, reapply, rejection, instruction save, and Calendar readback.

## Workflow parity inventory

| Current workflow | Preview behavior and owner |
| --- | --- |
| Default appearance, legacy theme-only storage, invalid individual fields | The shared `settings.js` reader owns defaults and normalization, including manual light/dark, three light treatments, five dark palettes and older sidebar defaults. |
| Navbar appearance and light treatment | Shared immediate browser-local controls remain separate from staged appearance edits. Appearance events, same-origin storage events and restored pages update clean Appearance/Light treatment controls, not dirty fields. Dark palette colors on this page use the current Settings tokens. |
| Tasks, Calendar and Revision preferences | All current controls are editable: Tasks view; starting Calendar view, week start, slot/default duration, density, Tasks and Range Totals sidebar, remembered Totals and auto-scroll; Vim shortcuts and Session Review visibility. The sidebar and Totals controls remain coupled. These are saved preferences; consumer-specific layout/behavior belongs to each destination page. |
| Browser Save | Writes only edited settings onto the latest normalized `timetrace_user_settings` record. Remembered view/slot/sidebar and unknown settings survive; separate sidebar-size keys are not touched. An edited field that changed elsewhere blocks a conflicting save. The form can be canceled and reloaded before retry. Storage failure keeps the draft and sends no daemon request. |
| Inactivity detection | Only explicit Save with changed idle intent (or a page-local pending retry) calls existing `POST /idle/toggle` with an explicit `enabled` value. The browser write and daemon acknowledgement are separate; a late response cannot acknowledge newer edits. Failure remains visible and dirty; Save retries explicitly, without replay from appearance/reshuffle/load/navigation. No timer controller is mounted. |
| Reshuffle now | Shared reshuffle advances only the automatic color seed, independent of the form, without touching explicit colors or making a daemon write. |
| Cancel and departure | Cancel/Escape from the form restores saved values; Ctrl+Enter in the form saves. Dirty same-tab departure offers a shared Cancel/Confirm decision; Cancel retains edits and focus. Reload/Back/unload use the browser's native guard subject to browser policy. AI and Providers are same-tab destinations and use the same draft guard. |

The Browser category keeps the unboxed workspace and two-column field/checkbox layout,
stacked into one column at narrow widths. Reshuffle and form actions stay visually separate
because they have different save scopes.

## Phone category directory (#134)

At widths up to 640px, `/settings` (or `/settings-preview`) starts with four readable rows:
**Browser preferences**, **Google Calendar**, **AI behavior**, and **Providers**. Each opens only
its own visible editor, with **Back to Preferences** returning to the directory and focusing the
corresponding row. Browser's phone link uses `?category=browser`; Google keeps the existing
`#google-calendar` anchor. Existing AI/provider category links, `/settings/ai`, and Google consent
return links still open their editor directly. Unrelated query parameters, including `provider`
and repeated `search` parameters, survive directory/editor links and Back.

Back is not Save or Cancel: Browser's existing confirmation and AI/provider native unload guards
still protect dirty departures. Canceling departure retains the draft and launcher focus; confirmed
page departure discards unsaved edits without saving. Same-document Google/directory anchors retain
mounted drafts, including Browser edits made before resizing from wide to phone. Browser Save, AI behavior Save, provider
Save/Cancel and each Google action retain their independent scopes. Keys stay masked, and Google
connection/destination consent and Assistant data-access choices remain explicit. There is no global
Save, automatic probe, connection or model request. Resizing does not remount existing editors or
clear drafts. When a breakpoint actually hides the focused control, focus moves to its visible
directory row or matching wide-screen category (or the scoped editor's Back link). Still-visible
controls and open modals keep focus. Wide screens retain the existing category navigation and
combined Browser/Google workspace.

A callback-only `?google=failed` link also stays in Google with its feedback visible after the Google
component removes the consumed callback parameter and clean browser preferences synchronize. The
resolved scope is retained locally until real navigation; no category/hash parameter or hidden dirty
form is manufactured to keep it open.

**Unchanged connected-Google limitation:** calendar-selection, import-window and destination forms
have no dirty-departure guards in the existing Google implementation. Same-document Back retains
mounted drafts, but subsequent full-page category navigation can discard them without warning. This
slice does not redesign those forms or extend their approval/save boundaries; browser checks below
use disconnected Google only.

The dedicated `frontend/agenda/tests/preferences-directory.test.ts` tests route resolution and query
retention. `frontend/agenda/tests/preferences-directory.browser.mjs` exports
`checkPreferencesDirectory(browser, "http://127.0.0.1:18409")` for an externally supplied Playwright
browser against an isolated synthetic daemon (temporary absolute DB, idle/native notifications off,
no configured providers or Google account). It checks 390px/1440px category links, scoped editors,
Back/Forward, dirty departure cancellation, focus, local Save, retained resize drafts and masked-key
Cancel boundaries. Only provider-list/catalog GET responses use synthetic fakes; provider actions are
not exercised. The probe requires zero daemon writes and zero page errors. Physical phones,
screen readers, other engines and connected Google/real-provider flows remain separate verification.

`frontend/agenda/tests/preferences-resize.browser.mjs` exports
`checkPreferencesResize(browser, "http://127.0.0.1:18409")` for the same built app and isolated daemon.
It checks hidden-focus handoff in both resize directions, no handoff for visible controls or native
confirmations, mounted Browser draft retention with no storage changes, and callback-only Google
feedback after cleanup plus a clean parent rerender. Browser drafts are explicitly canceled before
testing the callback; the callback test changes neither route parameters nor form data. This probe
requires zero daemon writes and page errors and uses no provider or connected-Google fixtures.

## Verification

With a built preview and isolated loopback daemon, use an isolated Orca browser profile with two
same-origin tabs. Compare default and legacy settings, stage a change, use the immediate appearance
controls in the other tab, then check dirty-field retention and same-field conflict on Save. Cancel
and re-edit; save using the form shortcut, reload, and compare `/settings` on the same origin. Check
that untouched and remembered keys survive and no daemon write happens by visiting, editing local
fields or changing appearance. Change the idle checkbox on a separate Save and read back
`GET /timer/status`; exercise rejection and explicit retry using a bounded failure at the browser
fetch boundary. Cancel a dirty current-page link using the keyboard, then confirm; check the draft
was not saved. Repeat relevant controls in 390px mobile emulation using touch-equivalent actions.
The HTTP tests also cover an unbuilt fallback, unchanged current routes, and explicit idle retries.
Physical phones, other browser engines, screen readers and release/cutover checks are separate.

## Opt-in hosted qualification (#151)

The local PostgreSQL qualification shell has a **separate supported workspace Preferences editor**,
not the local Browser/Google/AI workspace above. It saves appearance, Calendar options, reporting
IANA zone and week start through FastAPI/PostgreSQL and reads them before mounting supported pages.
Google, Assistant, raw SQL and daemon-only settings stay unavailable even through deep links or
stale browser storage. The ordinary local daemon behavior above is unchanged. See the
[hosted Preferences contract and bounded evidence](research/hosted-preferences-151.md) for defaults,
revision conflicts, migration order, exact checks and remaining Calendar/report page/release gates.
The Calendar browser preferences subsection is separate: its Totals visibility controls and Vim
checkbox save immediately in the current browser, not to the PostgreSQL workspace Preferences.
The Totals controls share the Calendar disclosure's visibility rules; they do not change totals
accounting or make filters affect its range.
