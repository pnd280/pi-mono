# Pi compatibility for maintainers

[pi-editor-widgets](../README.md) · [Testing](testing.md)

> Last verified against Pi 1.10.0 with a source review of the Pi 1.9.1 to 1.10.0 changes, which also backs the hook parity in the [fingerprint boundary](#fingerprint-boundary) table and the version ranges under [Limitations](#limitations); the fingerprint check of this package's hooks, offline package checks, and host tests; and offline tmux runs of the installed CLI through the pi-todo fixture launcher, one started in regular mode and one in fullscreen mode. In both modes, widget and footer rows updated after turns that changed the todo widget, after a resize to 50×20 and back, and after `/reload`; `/widgets` opened after `/reload`; and a live row reorder preview was discarded without a settings write. The regular-mode run switched to fullscreen and back through `/settings`, with a turn and `/widgets` in each mode, and grew the todo widget to 12 rows and shrank it to 2 in regular mode. In fullscreen mode, **PageUp** and **PageDown** paged the transcript with live widgets, and an SGR mouse click injected by tmux toggled the context widget while typing stayed in the editor. Not covered: physical-terminal checks, including physical mouse clicks; image widgets; `/reload` and a `SIGTERM` shutdown with `/widgets` open; output outside the TUI; and the remapping, save-failure, git-changes, and other manual checks.

Pi's public footer data exposes other extensions' status text, but no public API exposes native widget instances, status changes, or row placement, so this extension uses narrowly scoped runtime hooks. The _coordinator_ ([`WidgetCoordinator`](../src/coordinator.ts)) installs the region, footer, mode, and renderer hooks and takes over the widget regions and the footer for a session.

## Upgrade checklist

Besides the host checks below, do the [terminal checks](validation.md).

### Fingerprint boundary

The [host boundary](../src/host.ts) exports `inspectedPiVersion` and applies the [shared provenance and version policy](../../../../.agents/skills/pi-update/references/compatibility-checks.md#host-fingerprints) before the discovery probe. It checks the discovered receiver again before acquiring the coordinator.

Each gate unwraps recorded hook predecessors. A source review of Pi 1.10.0, its documentation, and its extension examples found no complete public replacement for these hooks; the last two columns give the parity of Pi's public API and the public API that Pi would need.

| Method                   | Why it needs a gate                                                                                      | Parity                              | Public API that Pi would need                                                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `setExtensionStatus`     | Discovery temporarily replaces it and intercepts the receiver before native status effects.              | None                                | A read and subscribe registry for native widget instances and status changes that works without replacing the footer                        |
| `renderWidgets`          | The coordinator replaces native region mounting.                                                         | None                                | An editor-region layout or placement provider that borrows existing instances and reports their registration and removal                    |
| `setExtensionFooter`     | The coordinator replaces it to detect ownership changes and calls it to acquire and release the footer.  | Partial, through `ctx.ui.setFooter` | A footer-ownership query and change event, with registration only when the footer is unowned and release only when the caller still owns it |
| `switchTuiMode`          | The coordinator rebinds renderer hooks and restores regular-mode usage displays after mode changes.      | None                                | A mode-change event that supplies the new renderer, or a frame subscription on the stable `ui` facade that survives renderer replacement    |
| `TuiMainScreen.doRender` | The coordinator replaces the regular renderer's frame boundary to invalidate layout measurements.        | None                                | A before-frame layout invalidation subscription that also runs for frames Pi schedules internally                                           |
| `TuiAltScreen.doRender`  | The coordinator replaces the fullscreen renderer's frame boundary, which also runs for view-only frames. | None                                | A before-frame layout hook that also covers view-only frames and tells them apart from layout rebuilds                                      |

The hook on the public `requestRender` invalidates measurements before Pi schedules a frame. Pi offers no listener for render requests, and such a listener would still miss the frames that bypass `requestRender`, which [renderer and mode switching](#renderer-and-mode-switching) describes, so the coordinator also hooks `doRender`.

The inline `/widgets` menu also depends, through the shared responsive host, on the private fullscreen input routing that [libs owns](../../../libs/docs/pi-compatibility.md#tui). This package adds no hook for it.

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
- In Pi 1.10.0, the regular renderer's `prepareFrame` calls `render()` on every frame and reuses a prepared row only under the [regular-mode row reuse](../../../libs/docs/pi-compatibility.md#limitations) conditions. `commitFrame` keeps the rows for the next frame. Changed widget rows therefore reach the terminal without a separate signal to Pi's row cache.
- In Pi 1.4.0 to 1.10.0, the renderer expands visible tabs to the three columns `visibleWidth()` uses.
- In Pi 1.5.2 to 1.10.0, fullscreen mode turns off iTerm2 images, so native `Image` widgets show their text fallback there.
- In Pi 1.5.0 to 1.10.0, an inline extension dialog keeps the editor slot until the last inline dialog closes. Pi creates a replacement editor immediately. While `/widgets` is open inline, `editorContainer` keeps the menu, so the region budget keeps measuring the menu.
- The shared responsive host does not pass the [`blocked` option](../../../libs/docs/pi-compatibility.md#limitations) of `ctx.ui.custom()`, so `/widgets` does not report Pi as blocked on input.
- In Pi 1.5.0 to 1.10.0, `tui.select.pageUp` and `tui.select.pageDown` move Pi lists that support paging. The `/widgets` menu has no paging controls and does not set `capturesViewportInput`, so with the default bindings **PageUp** and **PageDown** still scroll the fullscreen transcript while the menu is open inline.
- Automated fixtures use real Pi renderers and the native fullscreen dock, without startup downloads, process signal handlers, or a physical terminal. They don't establish visual quality for every component or terminal emulator.
