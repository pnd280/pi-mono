# [pi-profiles](README.md) development

- Claim the shortcut through the lifecycle, not `pi.registerShortcut()`.
- Restore only what Pi doesn't: Pi restores the model and thinking level on resume and `/fork`; the extension restores the selection, prompts, servers, and presets.
- Never save MCP server entries in the session; they can hold secrets in `env` or `headers`.
- Write a `pi-profiles.mcp-presets` entry only when a toggle, the profile's `mcpPresets`, or an applicable `--mcp-presets` supplies a preset choice, never when a switch keeps the active presets.
- Pass an applicable `--mcp-presets` into the startup switch, so the startup profile's own presets never connect first. Save the flag's presets also when the startup profile does not apply, and show restoration warnings only when the restored presets stay active.
- `presets.ts` repeats Pi's MCP namespace rule (`-` becomes `_`), because pi-mcp is not a dependency; recheck it on Pi updates.
- The editor label rewrites the first line of `render()`, which it assumes is Pi's `─` top border; recheck it on Pi updates.
- A switch awaits Pi between its steps, so order it against runs and shutdown:
  - Shutdown aborts the session controller synchronously in its lifecycle revoke callback, so no switch starts and menus close; cleanup then awaits the running switch, so it still saves its selection.
  - A switch passes its promise to `prompt.hold`, and tree navigation, session switches, and `before_agent_start` await it, so a run builds its prompt from the finished switch.
  - Startup flags win over a branch's saved state until the first run, user switch, or preset change: a tree navigation before then reapplies them through a startup switch instead of restoring the branch, because callers such as pi-subagents resume with flags and navigate before the first run. Set `flagsPending` before the startup switch is awaited, and clear it for a user switch inside `apply`, not after `switchTo` resolves.
- Keep a server registered only when its entry serialises identically under `JSON.stringify`, as Pi compares it; key order matters, because Pi matches `toolExposure` patterns in key order. Unregister every removed or changed server before any registers, so a failed registration never leaves a replaced server connected.
