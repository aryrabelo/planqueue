# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `/queue-*` command family (renamed from `/note`, `/planqueue`, `/make-note`, `/clear-note`, `/rebuild-note` — no aliases): `/queue-note` (editor + append), `/queue-sessions` (cross-session browser), `/queue-make` (goal → queue plan), `/queue-clear`, `/queue-rebuild`, plus new `/queue-copy` (copies the current note to the clipboard via OSC 52 without opening the editor).

### Changed

- **Requires OMP 19.8.15 or later.** Ported to the OMP 19 extension API; OMP 16 is no longer supported.
- The notes panel now sits above the prompt instead of below the status line.

### Removed

- The Beads queue source and `/queue-refresh`, which were on `main` but never in a numbered release. The queue always runs from the note.
- The empty-note bootstrap: PlanQueue no longer sends a prompt after the first turn asking the agent to fill an empty note. Run `/queue-rebuild` when you want that.

### Fixed

- The notes panel no longer pushes the agent's question off the screen: it shrinks to its title while an `ask` question is open, and otherwise takes at most a third of the terminal's height (19 rows at most, never under 6), counted after long lines wrap. A cut note starts at the current task and says `… more in the note`.
- Wrapped lines in the panel keep their indent instead of restarting at the left edge.
- Interrupting a turn with `Esc` halts auto-run again; on OMP 19 the queue would have resumed after your next message.
- Copying the note reaches the clipboard on OMP 19, which keeps extensions' direct terminal writes off the screen.
- The "All tasks done — rebuild note?" question waits for your answer instead of being dismissed with an error after 30 seconds, and no longer appears while the last task is still running.

## [0.2.1] - 2026-08-09

### Added

- Version footer: the notes widget now shows a dimmed `v<version>` line (read from `package.json`) below the shortcut hint, so you can tell at a glance which build is loaded.
- Hide-key discoverability: the shortcut hint now lists the hide toggle — `(Ctrl+N · Ctrl+↓ queue · Ctrl+Shift+↓ auto) · Ctrl+H hide` — instead of leaving `Ctrl+H` undocumented.

## [0.2.0] - 2026-07-27

### Added

- Auto session-summary heading: on your first message in a session the note gains a `# <summary>` heading derived from that message (idempotent; skips slash-commands). Bootstrap now fires for empty *or* heading-only notes, and `make_note` never double-heads.
- Spent-note prompt: after the queue has run and drained, PlanQueue acts once — when all tasks are done (`- [x]`) it asks (confirm) whether to rebuild the note from the session (the `/rebuild-note` flow); otherwise (e.g. only a heading left) it just notifies you to run `/rebuild-note` or `/clear-note`. It never auto-runs the agent without your confirmation.
- Copy discoverability: the first time you open the notes editor each session, PlanQueue surfaces the `Alt+Shift+C` whole-buffer copy shortcut.
- Hide toggle: `Ctrl+H` collapses the widget to a single bare `PlanQueue` line and toggles back, for when you want the panel out of the way. The state sticks across session switches.
- Draft capture: pressing `Ctrl+N` while a prompt is typed but unsent asks whether to queue that draft at the top of the note instead of opening the editor. Accepting turns it into the first `- [ ]` task (extra lines become indented continuations sent with it) and clears the input; declining opens the notes editor as before.

### Changed

- Auto-run no longer clobbers in-progress typing: while auto-run is on it pauses instead of dispatching the next queue line whenever you have unsent text in the input, resuming once you send it.
- The below-editor notes widget is now hidden while the notes editor is open, removing the decorated duplicate ("sidebar") that made the note hard to copy.
- Taller panel: the notes widget now shows up to 20 lines instead of 10. OMP truncates a widget at 10 lines per key, so PlanQueue publishes the panel as consecutive keyed widgets that render back-to-back.

### Dependencies

- Requires `@aryrabelo/planqueue-core` `^0.3.0` (the 20-line `renderWidgetLines` budget, plus `deriveHeading`, `ensureHeadingFromMessage`, `hasHeading`, `hasDoneTask`, `isEmptyOrHeadingOnly`, `isQueueSpent`).

## [0.1.1] - 2026-07-03

### Added

- `/clear-note` command: empties the current note (appending the previous content to `.history.md` first) behind a confirmation prompt; a no-op on an already-empty note.
- `/rebuild-note` command: behind a confirmation prompt, clears the note and asks the agent to rebuild the plan from the whole session via `make_note`, keeping only the remaining work (skipping anything already done or marked `- [x]`); the old note is passed verbatim and saved to history. On an empty note it bootstraps a fresh plan (no confirmation).

### Changed

- Widget title changed from `PlanQueue` to `PlanQueue · Notes`.
- Extension display label (`pi.setLabel`) changed from `PlanQueue` to `PlanQueue · Notes` to match the widget branding.

## [0.1.0] - 2026-07-02

PlanQueue first public release: an OMP (Oh My Pi) extension that renders a
session-notes panel below the status line and turns that note into a
FIFO prompt queue for coding agents.

### Added

- Notes panel below the status line, editable with `Ctrl+N` or `/note`, persisted per repo/branch/session under `~/.planqueue/{repo}/{branch}/{session-id}.md`.
- Prompt queue over Markdown checkboxes — `- [ ]` pending, `- [>]` in-flight, `- [x]` done — rendered as panel glyphs `☐`/`▸`/`✓`. Plain lines and `-` bullets auto-normalize to `- [ ]` on save; `#` headings and `>` quotes stay prose.
- `Ctrl+↓` dispatches the head pending task via `pi.sendUserMessage`; indented continuation lines are sent with their task as one multi-line prompt.
- `---` human-in-the-loop barriers that pause the queue until you pass them.
- `Ctrl+Shift+↓` auto-run, which feeds one queued line per agent settle, pauses at barriers, and halts on a failed or aborted turn. Inside Herdr (`HERDR_ENV=1`) it pings `herdr notification show` at each barrier.
- `/planqueue` cross-session browser: a keyboard picker of notes from other sessions in the same repo/branch, opened in a read-only viewer.
- `note_add` LLM tool: the agent appends a `- [ ]` task to the current note on request. `/make-note <goal>` plus the `make_note` LLM tool decompose a goal into a full prompt queue in one shot. `/note <text>` appends a single `- [ ]` task.
- `Alt+Shift+C` copies the whole note buffer to the system clipboard via an OSC 52 escape (works locally and over SSH).
- Append-only `{session-id}.history.md` sibling recording every changed save (including discarded drafts).
- Configurable shortcuts via a global `~/.planqueue/config.json`; a missing or malformed entry falls back to its default and logs a warning.
- Read-only fallback for existing users: notes and config under the legacy `~/.free-text/` and `~/.omp-free-text/` roots are still read; all new writes go to `~/.planqueue/`.

### Prior history

- Internal iterations preceding the public PlanQueue identity are not tracked here; `0.1.0` is the first release under this name.

[0.2.1]: https://github.com/aryrabelo/planqueue/releases/tag/v0.2.1
[0.2.0]: https://github.com/aryrabelo/planqueue/releases/tag/v0.2.0
[0.1.1]: https://github.com/aryrabelo/planqueue/releases/tag/v0.1.1
[0.1.0]: https://github.com/aryrabelo/planqueue/releases/tag/v0.1.0
