# React web UI and compatibility URLs

React is the only web UI when the daemon starts. Calendar opens at `/calendar-preview`;
old page URLs redirect to the matching React page, including date/filter context and exact task
IDs. The `-preview` suffix is retained for existing links; it does not indicate opt-in. HTTP APIs, CLI commands, database schema, and timer/receipt persistence are not changed.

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

Build before restarting the daemon and reload any already-open old UI tabs.
The built files are served by FastAPI;
no Node server is needed. A source/packaging install without the bundle returns a 503 build
instruction page. The CLI and API still work. The build output is
not checked into Git; anyone packaging the web app must supply the built static files.

## Retired legacy pages

The old HTML pages and `TIMETRACE_LEGACY_UI_ENABLED` switch were removed for
[#123](https://github.com/sinsenti/TimeTrace/issues/123). Old page URLs still redirect to React.
Shared browser code for settings, timer writes, reviewed Stop and receipt recovery is retained.

An older unconfirmed manual recording without a tracking ID can still be inspected in React.
Read the saved-work candidates and explicitly clear the warning after review; no recording is
retried. An empty candidate list is not proof of failure.

For an unconfirmed action from the old timer controls, select **Review old timer hold** in
the React timer controls. Check the current timer and the captured time range in Calendar.
The old action might already have saved work. After checking, explicitly clear the hold in
this tab. This only removes that browser safety warning; it does not retry the action or
change a timer or any saved work. Timer controls wait for a fresh status read before enabling
writes again. This is separate from tracked timer save recovery and manual recording review.

Server-saved dashboards are unaffected; the old importer for widgets stored only in a browser
was retired with Statistics. Session edits and ratings are available through Agenda and Revision,
not inline in Task details. The Assistant and AI settings are in React; standalone AI Quick Add
and the old preset prompt buttons were not retained.

The owner accepted the React workflows and authorized retiring the old UI without waiting for
the outstanding physical iPhone Safari, Android Chrome and assistive-technology checks in
[#93](https://github.com/sinsenti/TimeTrace/issues/93). Those checks were not run as part of this
retirement. This is not production hosting, cross-device release or offline-sync verification.
Old browser probes and side-by-side receipts in the repository are historical; their assertions
about rendering the retired pages no longer apply.
