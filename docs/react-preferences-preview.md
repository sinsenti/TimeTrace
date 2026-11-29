# React Browser Preferences preview (#120)

Open `/settings-preview` from the preview navigation. `/settings` remains the current Browser
Preferences page; the header's current-page link uses the same origin and forwards the query
string. The shared unbuilt preview page also links to the same current page. AI behavior and
Providers open their existing `/settings/ai` and `/settings?category=providers` routes in new tabs,
leaving the Browser draft in its original tab. No Assistant or provider workflow was ported.

## Workflow parity inventory

| Current workflow | Preview behavior and owner |
| --- | --- |
| Default appearance, legacy theme-only storage, invalid individual fields | The shared `settings.js` reader owns defaults and normalization, including manual light/dark, three light treatments, five dark palettes and older sidebar defaults. |
| Navbar appearance and light treatment | Shared immediate browser-local controls remain separate from staged appearance edits. Appearance events, same-origin storage events and restored pages update clean Appearance/Light treatment controls, not dirty fields. Dark palette colors on this page use the current Settings tokens. |
| Tasks, Calendar and Revision preferences | All current controls are editable: Tasks view; starting Calendar view, week start, slot/default duration, density, Tasks and Range Totals sidebar, remembered Totals and auto-scroll; Vim shortcuts and Session Review visibility. The sidebar and Totals controls remain coupled. These are saved preferences; consumer-specific layout/behavior belongs to each destination page. |
| Browser Save | Writes only edited settings onto the latest normalized `timetrace_user_settings` record. Remembered view/slot/sidebar and unknown settings survive; separate sidebar-size keys are not touched. An edited field that changed elsewhere blocks a conflicting save. The form can be canceled and reloaded before retry. Storage failure keeps the draft and sends no daemon request. |
| Inactivity detection | Only explicit Save with changed idle intent (or a page-local pending retry) calls existing `POST /idle/toggle` with an explicit `enabled` value. The browser write and daemon acknowledgement are separate; a late response cannot acknowledge newer edits. Failure remains visible and dirty; Save retries explicitly, without replay from appearance/reshuffle/load/navigation. No timer controller is mounted. |
| Reshuffle now | Shared reshuffle advances only the automatic color seed, independent of the form, without touching explicit colors or making a daemon write. |
| Cancel and departure | Cancel/Escape from the form restores saved values; Ctrl+Enter in the form saves. Dirty same-tab departure offers a shared Cancel/Confirm decision; Cancel retains edits and focus. Reload/Back/unload use the browser's native guard subject to browser policy. Other preview destinations and the legacy AI/Providers links open new tabs without losing the original draft. |

The Browser category keeps the current unboxed workspace and two-column field/checkbox layout,
stacked into one column at narrow widths. AI and Providers remain explicitly marked new-tab
links. Reshuffle and form actions stay visually separate because they have different save scopes.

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
