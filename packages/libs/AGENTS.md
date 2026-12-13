# [@pi-mono/libs](README.md) development

## Constraints

- Validation workspaces share only compiled code: the jiti cache through a link in each workspace's `tmp` (Pi reads `JITI_FS_CACHE` only as a switch) and `NODE_COMPILE_CACHE`.
- `styledOutput` keeps only the SGR dialect that Pi reconstructs on wrapped rows and slices.
- Coordinators meet on the event-bus channel `pi-mono:coordinator:<name>`, the only object shared across extensions: Pi loads each extension through its own jiti instance with the module cache off, so each gets its own copy of this library.
- `checkLayout` in `responsive-custom-ui` runs inside `render`, so it defers a remount with `queueMicrotask`; never change the component tree during Pi's render traversal.
- `keysOverlap` errs towards overlap, so a hint never advertises a key that can also dispatch another action: **Escape** and **Ctrl+[** send the same legacy byte, and a symbol key overlaps a Shift binding of a digit or symbol with the same other modifiers, because Pi matches a Kitty event that reports `=` with the shifted alternate `+` against both `ctrl++` and `ctrl+shift+=`.
- `canonicalKeySchema` rejects modified **Escape**, which Pi cannot dispatch, and accepts modified **F1** to **F12** and `ctrl++`, which Pi dispatches.

### Pi host reliance

No fingerprint, test, or type check covers these; recheck them on a Pi upgrade.

- The coordinators rely on `pi.events` listeners running synchronously during `emit` and on Pi building a new event object per handler for `input` and `before_agent_start`.
- A coordinator never outlives its runtime because Pi gives `/new`, `/resume`, and `/fork` a new event bus and removes the old bus listeners at `/reload`.
- Pi snapshots handler lists when an emission starts, so unsubscribing does not stop the current dispatch. The lifecycle `registration` helper guards each handler with an `active` flag, and the `session_shutdown` handler rechecks `active()` after `revoke`, because another participant's revoke can dispose it mid-emission.
- `input-chain` and `prompt-parts` copy Pi's chain and error semantics; `prompt-parts` relies on fresh `systemPromptOptions` per run and on a `systemPrompt` result making Pi ignore `appendSystemPrompt`.
- `settingsPaths` copies the paths that Pi's `SettingsManager.create` reads, `<agentDir>/settings.json` and `<cwd>/.pi/settings.json`, and `resolveSettingsPath` copies Pi's private `normalizeWindowsShellPath` in `dist/utils/paths.js`; Pi exposes neither.
- Lifecycle shortcut claims and the `/working-message` command, registered during `session_start`, work because interactive mode sets up extension shortcuts and commands after `resources_discover` and `session_start`.
- Pi's UI reset at `/reload` disposes custom components without settling `ctx.ui.custom()`, so responsive views call `done()` from `dispose()`.
- The shared TUI renders only through the public component contract: never read the regular renderer's render state or override its protected line-preparation methods.
- Delete `codemode-notice` once codemode scripts can call `model-only` tools or the `codemode` description excludes them.
