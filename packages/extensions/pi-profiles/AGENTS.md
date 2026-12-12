# [pi-profiles](README.md) development

- Claim the shortcut through the lifecycle, not `pi.registerShortcut()`.
- Restore only what Pi doesn't: Pi restores the model and thinking level on resume and `/fork`; the extension restores the selection, prompts, servers, and presets.
- Never save MCP server entries in the session; they can hold secrets in `env` or `headers`.
- Write a `pi-profiles.mcp-presets` entry only when a toggle, the profile's `mcpPresets`, or an applicable `--mcp-presets` supplies a preset choice, never when a switch keeps the active presets.
- Pass an applicable `--mcp-presets` into the startup switch, so the startup profile's own presets never connect first. Save the flag's presets also when the startup profile does not apply, and show restoration warnings only when the restored presets stay active.
- `presets.ts` repeats Pi's MCP namespace rule (`-` becomes `_`), because pi-mcp is not a dependency; recheck it on Pi updates.
- The editor label rewrites the first line of `render()`, which it assumes is Pi's `─` top border; recheck it on Pi updates.
- Order switches against runs and server registrations as [ADR 0001](docs/adr/0001-order-switches-against-runs-and-server-registrations.md) decides.
