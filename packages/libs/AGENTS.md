# [@pi-mono/libs](README.md) development

## Constraints

- Validation workspaces share only compiled code: the jiti cache through a link in each workspace's `tmp` (Pi reads `JITI_FS_CACHE` only as a switch) and `NODE_COMPILE_CACHE`.
- `styledOutput` keeps only the SGR dialect that Pi reconstructs on wrapped rows and slices.

### Pi host reliance

No fingerprint, test, or type check covers these; recheck them on a Pi upgrade.

- The coordinators rely on `pi.events` listeners running synchronously during `emit` and on Pi building a new event object per handler for `input` and `before_agent_start`.
- `input-chain` and `prompt-parts` copy Pi's chain and error semantics; `prompt-parts` relies on fresh `systemPromptOptions` per run and on a `systemPrompt` result making Pi ignore `appendSystemPrompt`.
- `settingsPaths` copies the paths that Pi's `SettingsManager.create` reads, `<agentDir>/settings.json` and `<cwd>/.pi/settings.json`, and `resolveSettingsPath` copies Pi's private `normalizeWindowsShellPath` in `dist/utils/paths.js`; Pi exposes neither.
- Lifecycle shortcut claims and the `/working-message` command, registered during `session_start`, work because interactive mode sets up extension shortcuts and commands after `resources_discover` and `session_start`.
- Pi's UI reset at `/reload` disposes custom components without settling `ctx.ui.custom()`, so responsive views call `done()` from `dispose()`.
- The shared TUI renders only through the public component contract: never read the regular renderer's render state or override its protected line-preparation methods.
- Delete `codemode-notice` once codemode scripts can call `model-only` tools or the `codemode` description excludes them.

## References

- [ADR 0001](docs/adr/0001-version-coordinators-and-guard-disposal-during-dispatch.md): coordinator protocol versions and disposal during dispatch.
- [ADR 0002](docs/adr/0002-change-pi-renderer-state-outside-traversals.md): responsive remounts wait until Pi's render traversal ends.
- [ADR 0003](docs/adr/0003-skip-keys-that-pi-can-dispatch-together.md): which keys `resolveKeybindings` skips or rejects.
