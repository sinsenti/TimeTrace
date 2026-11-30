# React default and legacy UI rollback

React is the default web UI when the daemon starts. Calendar opens at `/calendar-preview`;
old page URLs redirect to the matching React page, including date/filter context and exact task
IDs. The `-preview` suffix is retained for existing links; it does not indicate opt-in in this
mode. HTTP APIs, CLI commands, database schema, and timer/receipt persistence are not changed.

## Build the web assets

Use an editable source checkout, `uv`, and Node 22.18+ with npm:

```bash
./scripts/start-local.sh
```

This installs the locked dependencies, builds the React UI, and starts the daemon in the foreground.
It loads the checkout's gitignored `.env` automatically. An explicit `UV_ENV_FILE` selects a different
file, and existing shell variables still take precedence. If the bundle is already built,
`uv run timetrace daemon` skips rebuilding it; pass `--env-file .env` to `uv run` to load credentials
when bypassing the launcher.

Build before restarting a normal web daemon during cutover, and reload any already-open legacy tabs.
The built files are served by FastAPI;
no Node server is needed. A source/packaging install without the bundle returns a 503 build
instruction page without redirecting into legacy. The CLI and API still work. The build output is
not checked into Git; anyone packaging the web app must supply the built static files.

## Temporary rollback

Start the same daemon with `TIMETRACE_LEGACY_UI_ENABLED=true` to explicitly re-enable the old
pages and opt-in comparison links. Set it to `false` or unset it on the next restart to return
to React-only mode. This switch does not copy or migrate the data or clear any pending operation.
An unconfirmed legacy recording without a receipt still requires the old review UI: do not start
another save or clear its protection simply because the new display is available. Resolve pending
legacy-only work before cutover, or use the rollback switch to review it safely afterward.

React Preferences opens the existing AI behavior and provider settings at the old settings URLs.
The React Assistant restores chat and insights, but proposal and instruction review, undo/reapply,
and the Calendar draft overlay still require legacy rollback. Standalone AI Quick Add was not ported.
This is not deletion of the old frontend. React still uses shared browser assets for settings,
timer operations, and recovery.
[Permanent cleanup](https://github.com/sinsenti/TimeTrace/issues/123) requires a separate explicit
owner request, independent of disabling the pages.

The owner chose to switch the default before the remaining physical iPhone Safari, Android Chrome
and assistive-technology validation. [Those checks](https://github.com/sinsenti/TimeTrace/issues/93)
are still outstanding and do not count as passed. This is not production hosting, cross-device
release or offline-sync verification.
