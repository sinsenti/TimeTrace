# TimeTrace

**TimeTrace** is an open-source, local-first time management and productivity engine built for developers. It unifies **CLI terminal workflows**, a **visual calendar dashboard**, **revision retrospectives**, **habit tracking**, **custom evaluation ratings**, and **plain-text Markdown syncing** through a single local background daemon running at `http://127.0.0.1:8002`.

---

## Features

- **Local-First Daemon**: Single FastAPI background service (port **8002**) powering CLI, Web UI, and Tmux integration.
- **Terminal-First Workflow**: Fast CLI subcommands (`timetrace start`, `split`, `retro`, `summary`); running `timetrace` without a subcommand shows timer status.
- **Dynamic Calendar Dashboard**: Drag-and-drop schedule management with view-switching (**Day**, **3-Day**, **Week**, **Month**), auto-scrolling, and range totals.
- **Revision & Retrospective Engine**: Review past days with structured **Highlights** and **Daily Friction** reflections, task post-mortems, and session timeline inspections.
- **Per-Item & Per-Rating Dismissal**: Option to dismiss entire day/session reviews or individually dismiss custom rating metrics.
- **Habit Tracker**: Compact cards with independent day strips, explicit Save/Cancel, Done/Failed/Skipped choices or numeric amounts, and history/charts.
- **Custom Rating Scales**: Define custom evaluation metrics (1–5 or 1–10 ranges, essential/optional) for sessions, tasks, and days.
- **AFK / Idle Detection**: Automatically freezes running timers during 10 minutes of inactivity and provides an AFK resolution modal (Discard, Log as Break, Claim Work, or Re-tag).
- **Vim Navigation & Clean UI**: Navigation shortcuts (`h`/`j`/`k`/`l`, `v`, `i`, `o`, `x`), compact single-line modal controls with micro shortcut badges (`Ctrl+↵`, `Esc`), and toggleable UI sidebars.
- **Markdown Sync Engine**: Bidirectional import and export of structured `.md` log files with YAML frontmatter.
- **Recurring Schedules**: RRULE-based virtual calendar occurrences with per-occurrence edits and skips, without bulk pre-generation.
- **Custom Statistics**: Persisted named dashboards and editable widgets, structured-query comparisons, and optional read-only SQL; legacy browser widget specs have a guarded import handoff.
- **AI Assistant**: Chat-first global drawer with explicit scheduling-draft and remembered-instruction approvals, conflict-aware undo/reapply, and configurable providers at `/settings/ai`.

---

## Tech Stack

| Component | Technology |
| :--- | :--- |
| **Language** | Python 3.14+ |
| **Daemon Engine** | FastAPI + Uvicorn (Port 8002) |
| **Database** | SQLite (`~/.timetrace/timetrace.db`) + SQLModel |
| **CLI Framework** | Typer + HTTPX |
| **Web UI** | React + TypeScript, Vite build, served by FastAPI |
| **Frontend API Layer** | Generated TypeScript client and shared browser controllers |

---

## Quick Start

### Start locally

Install `uv` and Node 22.18+ with npm, then run:

```bash
git clone https://github.com/sinsenti/TimeTrace.git
cd TimeTrace
./scripts/start-local.sh
```

The launcher installs locked dependencies, builds the React UI, and starts the daemon in the
foreground at `http://127.0.0.1:8002/`. Startup applies pending database migrations; for experiments,
use the [isolated development setup](docs/development.md#isolated-development) instead of your personal DB.
The launcher automatically loads a gitignored `.env` from the checkout root if one exists. If you
need optional settings such as Google OAuth credentials and don't already have an `.env`, copy
[`.env.example`](.env.example) to `.env` and fill it in. Set `UV_ENV_FILE` to use a different file.
If the React bundle is already built, or you only need the CLI/API, use `uv run timetrace daemon`.

### Start from any directory

From the checkout you want to run, create a local command once:

```bash
mkdir -p "$HOME/.local/bin"
ln -s "$(pwd -P)/scripts/start-local.sh" "$HOME/.local/bin/timetrace-local"
```

With `$HOME/.local/bin` on `PATH`, run `timetrace-local` from anywhere. It finds the checkout and
its `.env` through the symlink, not through the directory you ran it from.

### Usage Modes

* **Web Dashboard**: Open `http://127.0.0.1:8002/` in your browser. React is the default; see [rollback and setup](docs/react-ui-cutover.md).
* **Timer Status**: Run `uv run timetrace` in a new terminal tab.
* **CLI Commands**: Use subcommands like `uv run timetrace start -t "#programming"` or `uv run timetrace summary`.

---

## CLI Command Reference

| Command | Usage | Description |
| --- | --- | --- |
| `timetrace daemon` | `timetrace daemon` | Start the local background service on port 8002 |
| `timetrace` | `timetrace` | Show timer status |
| `timetrace start` | `timetrace start -t "#tags" -n "notes"` | Start active timer |
| `timetrace split` | `timetrace split -t "#newtag" -n "notes"` | Save active session and start new one immediately |
| `timetrace stop` | `timetrace stop` | Stop active timer and save session |
| `timetrace retro` | `timetrace retro -s 120 -d 45 -t "#tags"` | Retroactively log a past session |
| `timetrace summary` | `timetrace summary` | View time totals grouped by `#tags` |
| `timetrace status` | `timetrace status [--tmux]` | Check timer state or output Tmux bar string |
| `timetrace task` | `timetrace task "Title" -p 1 -e 60` | Create a new task slot |

---

## Markdown Log Format

TimeTrace exports and imports daily markdown logs structured as follows:

```markdown
---
date: 2026-08-10
generated_by: TimeTrace
total_sessions: 2
---

# Logged Sessions
- [08:00 - 09:30] | #programming | Core FastAPI Daemon Refactoring
  - Highlights: Modular router architecture, sub-second API responses
  - Friction: Intermittent SQLite constraint issues
- [10:00 - 11:15] | #tui | Configured Vim Navigation Bindings
  - Highlights: Smooth h/j/k/l grid navigation

```

---

## Development documentation

- [Delivery status and evidence](specs/README.md#delivery-status-and-evidence): completed UI/modules/AI hardening, current checks, and separate verification gaps.
- [AGENTS.md](AGENTS.md): shared instructions for coding assistants.
- [Development reference](docs/development.md): code map, safe scratch setup, tests, and migrations.
- [CLAUDE.md](CLAUDE.md): detailed project decisions and history.
- [AI assistant spec](docs/ai-assistant-spec.md) and [recurrence engine plan](docs/recurrence-engine-plan.md): design records; distinguish historical proposals from shipped behavior.

## License

Distributed under the [MIT License](LICENSE).
