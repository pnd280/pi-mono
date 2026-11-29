# Pi compatibility for maintainers

[pi-prompt-manager](../README.md)

> Last verified against Pi 1.7.0 with package checks, offline API and installed-CLI tests, a source review of the Pi 1.6.1 to 1.7.0 changes, and an offline tmux run in regular mode with the terminal launcher of opening and closing `/prompts`, `/prompts drafts add`, a draft search, **Ctrl+C** copy to the fixture clipboard file, **Enter** restore, deletion, and **Alt+Enter** on the idle `/prompts` argument completion. Not covered: the randomised comparison of search scores with the installed `fuzzyMatch` and the interaction measurement, which both last ran on Pi 1.5.0; a physical terminal; fullscreen mode; **Ctrl+Shift+S**; the other manual terminal checks, including the fullscreen remount between the 19-row inline and 18-row overlay layouts, literal-plus launch shortcuts, and the search cursor with `showHardwareCursor`; another extension's dialog over the inline browser; closure of an open inline or overlay browser at session replacement or `/reload`; delivery to the native clipboard, and Ctrl+Z with a clipboard owner; and platform checks.

## Checklist

Each item is a Pi contract that the extension relies on, with its expected result. Besides the checklist, run the [package, API, CLI, terminal, and platform checks](validation.md).

### Lifecycle and capture

The extension starts in [`index.ts`](../src/index.ts).

- [ ] Pi emits `session_start` with `ctx.mode` set to `"tui"` only in the interactive TUI, after TUI startup.
- [ ] Print, JSON, and RPC modes emit `session_start` with a different `ctx.mode`, so the extension reads neither settings nor storage.
- [ ] Pi's `input` event marks typed submissions with `source: "interactive"`, and extension-generated input with another source.
- [ ] An [input-chain](../../../libs/src/input-chain/README.md) observer receives the typed text before any chain transform.
- [ ] Pi runs a slash command that an extension handles before it emits `input`, so the command text never reaches capture.
- [ ] On `/reload`, Pi emits `session_shutdown` with reason `reload` before the new `session_start`.

The shutdown revoke then discards queued captures before the new session starts.

### Shortcuts and shutdown

Shortcuts are [lifecycle claims](../../../libs/src/lifecycle/phases.md#shortcut-claims) made in the startup handler. The [shutdown phase](../../../libs/src/lifecycle/phases.md#shutdown-phase) revoke stops new writes and notifications synchronously, and the cleanup awaits started changes until they commit or release their locks after cancellation. Every workspace extension whose shutdown handler awaits is a participant; the [version-mismatch rules](../../../libs/src/lifecycle/phases.md#version-mismatch) say when another participant can await before this revoke. The user-visible effect is in [cancellation](storage.md#cancellation).

- [ ] Pi emits `resources_discover` before it sets up extension shortcuts, so claims that the first participant's handler registers work at once.
- [ ] Pi runs `session_shutdown` handlers one after another in load order.

### Editor

The [editor host mapping](../src/index.ts) and the [source refusal](../src/manager.ts) protect the exact source and the user's concurrent edits.

- [ ] `ctx.ui.getEditorText()` returns the editor text with pastes expanded.
- [ ] `ctx.ui.setEditorText()` replaces the editor text and requests a render without submitting the text or adding it to Pi's editor history.

### Browser

- [ ] [Search ranking](../src/ranking.ts) `fuzzyScore` gives the same scores as `fuzzyMatch` in the installed `@earendil-works/pi-tui` (`dist/fuzzy.js`), including Unicode positions and the letter/digit transposition fallback.
- [ ] The [browser](../src/browser.ts) actions resolve through Pi's keybinding IDs listed in [action precedence](controls.md#action-precedence).
- [ ] When the terminal shrinks from 19 to 18 rows, the inline browser remounts as an overlay, and back again when it grows, without losing its search or selection.
- [ ] The cancel action closes the browser and returns to the editor, also while a collection loads.
- [ ] Pi restores its inline editor snapshot before the browser host's `afterClose` runs, so restoring happens only after the final close.
- [ ] That snapshot holds the editor text with large pastes expanded, so closing the browser never turns a paste into a literal paste marker.
- [ ] With [fullscreen input routing](../../../libs/src/tui/responsive-custom-ui/README.md#fullscreen-input-ownership), resolved browser actions, including remapped ones, take priority over transcript controls while the inline browser has focus.
- [ ] Search overlays and other focused dialogs receive input instead of the inline browser.
- [ ] When the routing adapter finds missing capabilities, the browser shows the warning described in [fullscreen paging](controls.md#fullscreen-paging) and stays open.
- [ ] Closing an overlay with `done()` hides only that overlay.

## Limitations

[Native-only clipboard transport](../src/clipboard.ts), private storage, and capture exclusions are deliberate policies. Keep them when considering new host APIs or clipboard helpers.

Like the clipboard commands of Pi 1.5.2 to 1.7.0 (`utils/clipboard-command.js`), the native clipboard transport starts its helpers from `/`, because WSL cannot start `powershell.exe` when the path of the current directory is longer than the Windows `MAX_PATH` limit. If Pi changes that rule, compare the transport with it.

In Pi 1.6.1 and 1.7.0, Pi passes `-t text/plain` to `wl-copy` to prevent MIME guessing. This extension already specifies `--type text/plain;charset=utf-8`.

### Search ranking

In Pi 1.5.2 to 1.7.0, `fuzzyMatch` also scores each contiguous occurrence of a term and keeps the best score. Search ranking follows it, so the order of fuzzy results differs from Pi 1.4.0.

### Restoring

[Restoring may normalise tabs and line endings](../README.md#restore-text). A lossless editor API can replace it only if terminal safety and the exact stored and copied source are kept.

In Pi 1.6.1 and 1.7.0, `ctx.ui.setEditorText()` requests a render, including after an asynchronous command. Pi also moves repeated prompts to the most recent position in its native editor history. That history is separate from this extension's stored history.
