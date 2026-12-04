# Pi compatibility for maintainers

[pi-editor-widgets](../README.md) · [Testing](testing.md)

> Last verified against Pi 1.8.0 with a source review of the Pi 1.7.0 to 1.8.0 changes, the fingerprint check of this package's hooks, and the offline package checks and host tests including reload. Not covered: the offline tmux run with the pi-todo fixture in regular and fullscreen mode, in which widgets and the footer render at startup, after a turn, after a resize to 50×20 and back, and after `/reload`, and `/widgets` opens and closes in fullscreen before Pi exits, which last ran on Pi 1.7.0; physical-terminal checks, including fullscreen scrolling with live widgets; image widgets; `/reload` and a `SIGTERM` shutdown with `/widgets` open in a terminal; mouse clicks; and the remapping, save-failure, and other manual checks.

Pi's public footer data exposes other extensions' status text, but no public API exposes native widget instances, status changes, or row placement, so this extension uses narrowly scoped runtime hooks. The _coordinator_ ([`WidgetCoordinator`](../src/coordinator.ts)) installs the region, footer, mode, and renderer hooks and takes over the widget regions and the footer for a session.

## Upgrade checklist

Besides the host checks below, do the [terminal checks](validation.md).

### Fingerprint boundary

The [host boundary](../src/host.ts) exports `inspectedPiVersion` and applies the [shared provenance and version policy](../../../../.agents/skills/pi-update/references/compatibility-checks.md#host-fingerprints) before the discovery probe. It checks the discovered receiver again before acquiring the coordinator.

Each gate unwraps recorded hook predecessors.

| Method                                               | Why it needs a gate                                                                                     |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `setExtensionStatus`                                 | Discovery temporarily replaces it and intercepts the receiver before native status effects.             |
| `renderWidgets`                                      | The coordinator replaces native region mounting.                                                        |
| `setExtensionFooter`                                 | The coordinator replaces it to detect ownership changes and calls it to acquire and release the footer. |
| `switchTuiMode`                                      | The coordinator rebinds renderer hooks and restores regular-mode usage displays after mode changes.     |
| `TuiMainScreen.doRender` and `TuiAltScreen.doRender` | The coordinator replaces each renderer's frame boundary to invalidate layout measurements.              |

A failed gate leaves the coordinator inactive and reports the existing unsupported-host warning. The coordinator reads the theme from the public `ctx.ui.theme`, which Pi keeps as a live proxy over the current theme, so it needs no private call or gate. Public `requestRender`, container methods, footer-provider methods, and session metrics retain capability checks; they are not private implementation hooks.

### Status discovery

During `session_start`, discovery briefly replaces `InteractiveMode.prototype.setExtensionStatus` and sets one random key that is never registered. It gets the real receiver before any native side effects, then restores the method synchronously.

- [ ] `ctx.ui.setStatus()` still dispatches through `InteractiveMode.prototype.setExtensionStatus`, with the interactive mode as the receiver.
- [ ] The UI closures that Pi copies into the extension context still dispatch through that method, also when the extension is first enabled on `/reload`.

### Regions and footer

If a host property below is missing, the capability check fails with a diagnostic instead of silently losing contributors. The coordinator reproduces native widget spacing. On release, it restores registered native widgets and above-editor spacing only where its region component is still present, and it leaves later owners' region components and sibling components in place.

- [ ] `InteractiveMode` still has `extensionWidgetsAbove`, `extensionWidgetsBelow`, `footerDataProvider`, the region, editor, status, and pending containers, `renderWidgets`, and `setExtensionFooter`.
- [ ] Pi's native widget maps still own factory calls, replacement of the same key, disposal, and unregistration.
- [ ] Native widget spacing is still one blank line above the editor, also when that region is empty, and none below it.

### Renderer and mode switching

The coordinator hooks the real renderer's `requestRender` and protected `doRender` methods, restores owned hooks when Pi replaces the renderer, and rebinds after mode switches. The `switchTuiMode` gate follows recorded predecessors, including tool-display's wrapper, so both extensions can compose across reload and restoration. Keyboard input can bypass `requestRender`, so the `doRender` hook clears cached measurements once per frame, and dynamic widget content stays current across all regions. Scrolling and selection request a frame through `requestViewRender`, which bypasses the `requestRender` hook; the fullscreen renderer then reuses the previous frame's component output without calling `render()`. The `doRender` hook still runs on those frames, and the mouse geometry of the reused output stays valid.

The compositor detects Kitty and iTerm2 image markers anywhere in a line before text measurement and preserves complete output under the [image placement policy](settings.md#how-rows-render). Image geometry, identifiers, and terminal placement remain Pi-owned.

- [ ] `ctx.ui.theme` still forwards to the current theme after a theme change.
- [ ] The stable `ui` reference is still a forwarding proxy, and `renderer` still returns the real renderer behind it.
- [ ] The real renderer still renders each frame through its protected `doRender` method, also when keyboard input bypasses `requestRender`.
- [ ] `switchTuiMode` still performs every switch between regular and fullscreen modes.
- [ ] The public `mode` property still reports the current mode, so the extension can gate fullscreen toggling of the usage widgets and restore the regular-mode displays.
- [ ] Region invalidation still reaches borrowed native components.
- [ ] Native `Image` output still contains Kitty (`\x1b_G`) or iTerm2 (`\x1b]1337;File=`) markers, also after the blank rows and cursor movement of a multirow image.

### Custom footer

An existing custom footer prevents acquisition. A later replacement releases the coordinator, and cleanup doesn't overwrite it.

- [ ] `setExtensionFooter` still disposes the previous custom footer before it creates the next one.
- [ ] `setExtensionFooter` still stores the new footer in `customFooter`, and a call without a factory restores the built-in footer.
- [ ] `footerDataProvider.onBranchChange()` still returns a function that ends the subscription.

### Mouse dispatch

Translating coordinates must not focus otherwise passive components. Forward each copy's render width, not the width of its hit area.

- [ ] Native containers still propagate the `target` geometry and the optional `focusTarget` of a mouse result for capture and focus.
- [ ] Native containers still validate cached child layout against the mouse event width.
- [ ] When a handled primary press keeps the usage widget's target across redraws until release, Pi still synthesises one click.

### Session lifecycle

Shutdown releases adapters but doesn't dispose borrowed widgets. A new start loads preferences and keeps no stale session components. Pi's reset leaves a custom-UI promise pending; the shared responsive host settles the menu promise when it is disposed.

- [ ] On `/reload`, Pi still emits `session_shutdown` for the old extension instance before `session_start` for the new one.
- [ ] Pi's native UI reset still disposes extension widgets on shutdown, new sessions, and reload.
- [ ] Pi's native UI reset still disposes every stacked extension dialog, including an open inline `/widgets` menu.

### Git changes

[`GitChanges`](../src/git-changes.ts) keeps to the [limits on when Git runs](settings.md#git-changes), runs `git` through `pi.exec()`, and learns that a `!` command finished from the session entry count, because Pi has no event for it. It runs at most one `git` process at a time, so quick refreshes can't stack processes, and it checks for cancellation after `git rev-parse` and before it watches the Git directory, because hiding the item or ending the session while `git` runs must not leave a watch behind.

- [ ] Aborting the signal passed to `pi.exec()` still terminates the command and sets `killed`.
- [ ] A finished `!` command still appends a `bashExecution` entry, at once when Pi is idle or when the agent finishes if it is streaming, so `sessionManager.getEntryCount()` changes.
- [ ] `tool_execution_end` still fires once for each finished tool call.
- [ ] `agent_settled` still fires when a run ends.

### Metrics

The label shows the selected model, and, under a virtual selection, the routed model as `→ id:level`. The [built-in footer fields](../src/builtins.ts) copy the sources of Pi's native footer.

- [ ] `getSessionStats()` includes usage, tool-result, compaction, and branch-summary entries.
- [ ] The latest assistant message's prompt usage sets the cache-hit percentage.
- [ ] `getContextUsage()` keeps unknown counts after compaction.
- [ ] `getContextUsage()` returns no usage when the effective model's window is unknown.
- [ ] `autoCompactionEnabled` is runtime state.
- [ ] `settingsManager.getCompactionReserveTokens(session.model)` returns the selected model's reserve for the verbose threshold, and can reject invalid settings.
- [ ] Pi's `_exceedsCompactionThreshold` and `_checkCompaction(assistantMessage, skipAbortedCheck)` combine the selected model's reserve with the physical window, even when the physical model has a different reserve configured.
- [ ] `session.routedModel` gives the physical model and thinking level of the latest successful response under a virtual selection.
- [ ] Pi's native footer still shows "(sub)" when the provider is `kimi-coding` or `session.modelRuntime.isUsingSubscription(provider)` returns true, as `builtin:tokens` does.
- [ ] Pi's native footer still shows the thinking level only when `model.reasoning` is true, and reads it from `session.thinkingLevel`, as `builtin:model` does.
- [ ] Pi's native footer still reads the session name from `sessionManager.getSessionName()`, as `builtin:session-title` does.
- [ ] Pi's native footer still abbreviates a working directory inside `HOME`, or `USERPROFILE` when `HOME` is unset, to `~`, as `builtin:cwd` does.
- [ ] Pi's native footer still reads the git branch from `footerDataProvider.getGitBranch()`, as `builtin:git-branch` does.

## Limitations

- [Mouse input](../README.md#side-effects) works only in fullscreen mode. The usage widgets use `MouseRegion` to claim primary presses, and toggle on Pi's synthesised click without taking focus. Regular mode keeps the original non-interactive displays.
- A custom footer is exclusive, not composable.
- Both installed renderer implementations and the current renderer are checked at acquisition, and each replacement renderer before its frame hook is rebound. Unrelated later host-method replacements are outside these checks.
- Components expose `render(width)`, not a preferred size. Each placement renders once at terminal width, and the output it occupies sets its row width. Whole widgets wrap in order without shrinking, and a full-width component takes its own row. Widgets control wrapping inside their own output.
- While `/widgets` is open, the menu sizes itself from the unclipped region height, so tall regions still clip on short terminals.
- Shared rows trim only literal trailing spaces known not to paint or carry metadata. Backgrounds, decorated spaces, and unknown escape sequences keep their width. Leading indentation and singleton padding are kept.
- In Pi 1.4.0 to 1.8.0, the renderer expands visible tabs to the three columns `visibleWidth()` uses.
- In Pi 1.5.0 to 1.8.0, `TuiMainScreen.doRender` removes OSC 133 prompt markers only at the start of each rendered line, as the fullscreen renderer already did. The frame hook does not depend on this.
- In Pi 1.5.1 to 1.8.0, on every terminal that uses the Kitty image protocol, `TuiAltScreen.doRender` also redraws images when a row under an image changes, and a frame that redraws images writes the image rows after all text rows. In Pi 1.5.0, it did both only in WezTerm. The frame hook does not depend on this.
- Pi 1.5.2 leaves pi-tui and the hooked interactive-mode methods of 1.5.1 unchanged; interactive mode changes only in opening a session whose stored working directory is missing.
- In Pi 1.6.0, `switchTuiMode` also sets the new renderer's `SIGTSTP` handler, and `TuiAltScreen.doRender` reuses the previous frame's component output unless a render request may have changed it. A full redraw with uploaded Kitty images deletes only the image placements and skips the screen clear. `Container.render()` returns the same array while its children and their lines are unchanged, comparing children by identity on every call. The coordinator's hooks do not depend on any of these changes.
- In Pi 1.6.1, `TuiMainScreen.doRender` changes only how it fails on a rendered line wider than the terminal: a crash log that cannot be written no longer hides the width error, which Pi still throws after it stops the terminal. The frame hook does not depend on this.
- In Pi 1.7.0, `TuiMainScreen.doRender` redraws the whole screen for an appended Kitty image only when the image is taller than the terminal; clearing the rows of a shorter image can scroll the screen, like any appended line. The frame hook does not depend on this.
- In Pi 1.6.1, fullscreen Pi also skips its own right-click paste on Windows when `TERM_PROGRAM` is `tabby`, as it already did for `vscode`, because those terminals paste on right-click. Component mouse dispatch still runs before this check.
- In Pi 1.5.2, fullscreen mode turns off iTerm2 images, so native `Image` widgets show their text fallback there.
- In Pi 1.5.0 to 1.8.0, an inline extension dialog keeps the editor slot until the last inline dialog closes. Pi creates a replacement editor immediately. While `/widgets` is open inline, `editorContainer` keeps the menu, so the region budget keeps measuring the menu. In Pi 1.4.0, the replacement editor took the slot.
- The shared responsive host does not pass the [`blocked` option](../../../libs/docs/pi-compatibility.md#limitations) of `ctx.ui.custom()`, so `/widgets` does not report Pi as blocked on input.
- In Pi 1.5.0 to 1.8.0, `tui.select.pageUp` and `tui.select.pageDown` move Pi lists that support paging. The `/widgets` menu has no paging controls and does not set `capturesViewportInput`, so with the default bindings **PageUp** and **PageDown** still scroll the fullscreen transcript while the menu is open inline.
- Automated fixtures use real Pi renderers and the native fullscreen dock, without startup downloads, process signal handlers, or a physical terminal. They don't establish visual quality for every component or terminal emulator.

Pi 1.8.0 has no complete public replacement for these hooks:

| Private hook                   | Parity                              | Public API that Pi would need                             |
| ------------------------------ | ----------------------------------- | --------------------------------------------------------- |
| `setExtensionStatus` probe     | None                                | A read API for native widget instances and status changes |
| `renderWidgets`                | None                                | A widget layout or placement provider                     |
| `setExtensionFooter`           | Partial, through `ctx.ui.setFooter` | A footer-ownership change event                           |
| `switchTuiMode`                | None                                | A TUI mode-change event                                   |
| `doRender` and `requestRender` | None                                | A renderer frame or lifecycle hook                        |
